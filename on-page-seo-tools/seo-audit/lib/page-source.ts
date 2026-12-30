/**
 * lib/page-source.ts — 取页层（SPEC §3）
 *
 * 优先级：本地构建产物（站点配置了 distDir 且文件存在）→ 白名单域名轻量 HTTP。
 * distDir 缺失 → 优雅降级到 HTTP，不抛异常、不报错退出。
 *
 * HTTP 硬约束（SPEC §3.3）：10s 超时 / 2MB 上限 / ≤5 次重定向（每跳重校验主机与 IP）/
 * 固定 UA / 仅 http(s) / 仅 GET / 不带 cookie / SSRF 拦截（localhost + 内网 + 链路本地）。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { lookup } from 'node:dns/promises';
import {
  hostOf,
  isHostAllowed,
  isHostWhitelisted,
  normalizeSitePath,
  type SiteConfig,
} from '../config/sites.ts';

export type PageSource =
  | { type: 'local'; site: string; path: string }
  | { type: 'http'; site: string; url: string };

export type PageErrorCode =
  | 'SITE_NOT_ALLOWED'
  | 'PATH_NOT_ALLOWED'
  | 'LOCAL_NOT_FOUND'
  | 'HTTP_TIMEOUT'
  | 'HTTP_TOO_LARGE'
  | 'HTTP_TOO_MANY_REDIRECTS'
  | 'HTTP_BLOCKED'
  | 'HTTP_STATUS'
  | 'HTML_EMPTY';

export type PageFetchResult =
  | { ok: true; html: string; source: PageSource; finalUrl: string; bytes: number }
  | { ok: false; error: true; code: PageErrorCode; message: string };

export const PAGE_SOURCE_LIMITS = {
  timeoutMs: 10_000,
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 5,
  /** 中性 UA（复刻到其它项目时可自行改名；固定非浏览器伪装） */
  userAgent: 'Internal-SEO-Audit/2.0 (+internal)',
};

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost']);

export function fail(code: PageErrorCode, message: string): PageFetchResult {
  return { ok: false, error: true, code, message };
}

/** 私有 / 内网 / 链路本地 IP 判定（含 IPv4-mapped IPv6） */
export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (ip === '' || ip === '::1' || ip === '::') return true;
  const mapped = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(mapped)) {
    const parts = mapped.split('.').map((n) => Number(n));
    const a = parts[0] ?? -1;
    const b = parts[1] ?? -1;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return a === 169 && b === 254;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7
  return ip.startsWith('fe80'); // 链路本地
}

/** 每跳都校验：协议 + 本机/内网 + 白名单 + DNS 解析结果 */
export async function assertHostSafe(url: URL, sites: readonly SiteConfig[]): Promise<PageFetchResult | null> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('PATH_NOT_ALLOWED', `仅允许 http/https 协议，收到 ${url.protocol}`);
  }
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || isBlockedIp(host)) {
    return fail('HTTP_BLOCKED', `主机 ${host} 属于本机/内网地址，已拦截（SSRF 防护）`);
  }
  if (!isHostWhitelisted(host, sites)) {
    return fail('SITE_NOT_ALLOWED', `主机 ${host} 不在站点白名单内`);
  }
  try {
    const records = await lookup(host, { all: true });
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return fail('HTTP_BLOCKED', `主机 ${host} 解析到内网地址 ${record.address}，已拦截（DNS 回环防护）`);
      }
    }
  } catch (error) {
    return fail('HTTP_BLOCKED', `主机解析失败：${host}（${error instanceof Error ? error.message : String(error)}）`);
  }
  return null;
}

/** 把「路径或 URL」解析为该站点的绝对 URL（非本站主机 → SITE_NOT_ALLOWED / PATH_NOT_ALLOWED） */
export function resolveTargetUrl(
  site: SiteConfig,
  input: string,
): { ok: true; url: string; path: string } | { ok: false; result: PageFetchResult } {
  const trimmed = input.trim();
  if (trimmed === '') return { ok: false, result: fail('PATH_NOT_ALLOWED', '路径不能为空') };
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, result: fail('PATH_NOT_ALLOWED', `URL 非法：${trimmed}`) };
    }
    if (!isHostAllowed(parsed.hostname, site)) {
      return {
        ok: false,
        result: fail('SITE_NOT_ALLOWED', `主机 ${parsed.hostname} 不属于所选站点 ${site.label}`),
      };
    }
    const path = normalizeSitePath(parsed.pathname);
    return { ok: true, url: `${site.baseUrl}${path}`, path };
  }
  const path = normalizeSitePath(trimmed);
  if (path.includes('..') || path.includes('\\')) {
    return { ok: false, result: fail('PATH_NOT_ALLOWED', `路径含越界片段：${path}`) };
  }
  return { ok: true, url: `${site.baseUrl}${path}`, path };
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function localCandidateFiles(base: string, sitePath: string): string[] {
  const clean = sitePath.replace(/^\/+/, '').replace(/\/+$/, '');
  const files =
    clean === ''
      ? [join(base, 'index.html')]
      : [join(base, clean, 'index.html'), join(base, `${clean}.html`)];
  return files.map((file) => normalize(file));
}

/** 读本地构建产物；distDir 不存在或文件缺失 → null（调用方回落 HTTP） */
export function readLocal(distDir: string, sitePath: string): { html: string; file: string } | null {
  const base = resolve(process.cwd(), distDir);
  if (!existsSync(base)) return null;
  for (const candidate of localCandidateFiles(base, sitePath)) {
    if (!isInside(base, candidate)) continue;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return { html: readFileSync(candidate, 'utf8'), file: candidate };
    }
  }
  return null;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpOptions {
  /** 测试注入：替换全局 fetch */
  fetchImpl?: FetchLike;
  /** 测试注入：跳过 DNS 解析校验（仅用于离线单测） */
  verifyDns?: boolean;
  /** 测试注入：缩短超时（毫秒） */
  timeoutMs?: number;
}

async function hostGuard(url: URL, sites: readonly SiteConfig[], verifyDns: boolean): Promise<PageFetchResult | null> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return fail('PATH_NOT_ALLOWED', `仅允许 http/https 协议，收到 ${url.protocol}`);
  }
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || isBlockedIp(host)) {
    return fail('HTTP_BLOCKED', `主机 ${host} 属于本机/内网地址，已拦截（SSRF 防护）`);
  }
  if (!isHostWhitelisted(host, sites)) {
    return fail('SITE_NOT_ALLOWED', `主机 ${host} 不在站点白名单内`);
  }
  if (!verifyDns) return null;
  return assertHostSafe(url, sites);
}

/** 白名单 HTTP 读取（10s / 2MB / ≤5 跳 / 每跳重校验主机与 IP / 固定 UA / 仅 GET） */
export async function fetchHttp(
  site: SiteConfig,
  url: string,
  sites: readonly SiteConfig[],
  options: HttpOptions = {},
): Promise<PageFetchResult> {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const verifyDns = options.verifyDns !== false;
  const timeoutMs = options.timeoutMs ?? PAGE_SOURCE_LIMITS.timeoutMs;
  let current = url;

  for (let hop = 0; hop <= PAGE_SOURCE_LIMITS.maxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return fail('PATH_NOT_ALLOWED', `URL 非法：${current}`);
    }
    const guard = await hostGuard(parsed, sites, verifyDns);
    if (guard !== null) return guard;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await doFetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': PAGE_SOURCE_LIMITS.userAgent, accept: 'text/html,application/xhtml+xml' },
      });
    } catch (error) {
      clearTimeout(timer);
      const aborted = error instanceof Error && (error.name === 'AbortError' || /abort/i.test(error.message));
      return fail(
        'HTTP_TIMEOUT',
        aborted ? `读取超时（>${timeoutMs / 1000}s）：${current}` : `网络读取失败：${current}`,
      );
    }
    try {
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location === null) return fail('HTTP_STATUS', `收到 ${response.status} 但缺少 Location`);
        if (hop === PAGE_SOURCE_LIMITS.maxRedirects) {
          return fail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${PAGE_SOURCE_LIMITS.maxRedirects} 次`);
        }
        const next = new URL(location, current).toString();
        if (!isHostWhitelisted(hostOf(next), sites)) {
          return fail('HTTP_BLOCKED', `重定向目标 ${hostOf(next)} 不在白名单内，已拦截`);
        }
        current = next;
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        return fail('HTTP_STATUS', `HTTP ${response.status}：${current}`);
      }
      const declaredLength = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(declaredLength) && declaredLength > PAGE_SOURCE_LIMITS.maxBytes) {
        return fail('HTTP_TOO_LARGE', `响应体 ${declaredLength} 字节超过 2MB 上限`);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > PAGE_SOURCE_LIMITS.maxBytes) {
        return fail('HTTP_TOO_LARGE', `响应体 ${buffer.byteLength} 字节超过 2MB 上限`);
      }
      const html = new TextDecoder('utf-8').decode(buffer);
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (html.trim() === '' || (contentType !== '' && !contentType.includes('html'))) {
        return fail('HTML_EMPTY', `响应体为空或非 HTML（content-type: ${contentType || 'unknown'}）`);
      }
      return {
        ok: true,
        html,
        source: { type: 'http', site: site.id, url: current },
        finalUrl: current,
        bytes: buffer.byteLength,
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return fail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${PAGE_SOURCE_LIMITS.maxRedirects} 次`);
}

export interface GetPageOptions {
  site: SiteConfig;
  /** 站内路径或本站 URL */
  target: string;
  /** 全部白名单站点（HTTP 校验用） */
  sites: readonly SiteConfig[];
  /** 测试注入：跳过本地读取（强制走 HTTP） */
  skipLocal?: boolean;
  /** 测试注入：替换 fetch / 跳过 DNS / 缩短超时 */
  http?: HttpOptions;
}

/**
 * 取页主入口：本地构建产物优先 → 白名单 HTTP。
 * 任何失败都返回 { ok:false, error:true, code, message }，绝不抛异常、绝不产出报告（SPEC §3.5）。
 */
export async function getPage(options: GetPageOptions): Promise<PageFetchResult> {
  const { site, target, sites } = options;
  const resolved = resolveTargetUrl(site, target);
  if (!resolved.ok) return resolved.result;

  if (site.distDir !== null && options.skipLocal !== true) {
    try {
      const local = readLocal(site.distDir, resolved.path);
      if (local !== null) {
        return {
          ok: true,
          html: local.html,
          source: { type: 'local', site: site.id, path: resolved.path },
          finalUrl: resolved.url,
          bytes: Buffer.byteLength(local.html, 'utf8'),
        };
      }
    } catch {
      // 读取本地产物异常 → 优雅降级到 HTTP（不报错退出）
    }
  }
  return fetchHttp(site, resolved.url, sites, options.http);
}



