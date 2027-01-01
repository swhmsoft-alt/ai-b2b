/**
 * /api/ingest/** · GEO System V2 自动抓取导入私有底座
 *
 * 复用（不重写）：
 *   - _fetch.ts 的 checkHost：SSRF / 主机合法性校验；
 *   - _lib.ts：D1 类型、validatePayload（Zod 校验）、recordTypeOf / statusOf / titleOf；
 *   - src/lib/schemas.ts：唯一 Zod 来源；src/lib/validate-rules.ts：ID 前缀（ent / evi / cnt / dem / int）。
 *
 * 新增（V1 无此能力）：
 *   - 非 HTML 文本抓取：_fetch.fetchTargetPage 只接受 html / text-plain（_fetch.ts:178），
 *     无法读取 sitemap.xml（application/xml）与 robots.txt，故此处只做「受限 GET + 体积上限 + 重定向上限」，
 *     SSRF 校验仍复用 _fetch.checkHost，不复制私有段判断逻辑；
 *   - URL 规范化去重 / sitemap 与 sitemapindex 解析 / 站内链接提取 / 站点画像；
 *   - 基于 URL 哈希的确定性业务 ID；幂等 upsert 语句（不删除重建，保留 created_at）。
 */
import { checkHost } from '../../on-page-seo-tools/_fetch.ts';
import type { AiEnv } from '../../on-page-seo-tools/_llm.ts';
import { RULES } from '../../../src/lib/validate-rules.ts';
import {
  recordTypeOf,
  statusOf,
  titleOf,
  validatePayload,
  type ApiContext,
  type D1Database,
  type D1PreparedStatement,
} from '../_lib.ts';
import type { ModuleKey } from '../../../src/lib/schemas.ts';

/** V2 ingest 环境变量 = V1 API 环境变量（DB / GEO_WRITE_TOKEN）+ LLM 环境变量（AI_*） */
export type IngestEnv = ApiContext['env'] & AiEnv & { AI_FANOUT_BUDGET_MS?: string };

/**
 * 入库模块白名单：V2 五模块 + V3 收录 / 引用检测两模块 + V4 商业转化动作模块。
 * ID 前缀取自 src/lib/validate-rules.ts 的 RULES（indexations=idx / citations=cit / actions=act）。
 */
export const INGEST_MODULES = [
  'entities', 'evidences', 'contents', 'demands', 'intents', 'indexations', 'citations', 'actions',
] as const;
export type IngestModule = (typeof INGEST_MODULES)[number];

export const INGEST_LIMITS = {
  pageDefault: 40,
  pageMax: 200,
  textTimeoutMs: 3_000,
  textMaxBytes: 1_024 * 1_024,
  textMaxRedirects: 3,
  sitemapChildrenMax: 5,
} as const;

const INGEST_UA = 'GEO-Ingest/2.0 (+internal)';

const decodeEntities = (value: string): string =>
  value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ');

// ───────────────────────── 受限文本抓取（sitemap / robots / HTML 兜底） ─────────────────────────

export interface TextOk {
  ok: true;
  text: string;
  finalUrl: string;
  bytes: number;
}
export interface TextErr {
  ok: false;
  code: string;
  message: string;
}
export type TextResult = TextOk | TextErr;

const textFail = (code: string, message: string): TextErr => ({ ok: false, code, message });

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string; bytes: number } | TextErr> {
  const body = response.body;
  if (body === null) return { ok: true, text: '', bytes: 0 };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value: Uint8Array | undefined = chunk.value;
    if (value !== undefined) {
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        return textFail('HTTP_TOO_LARGE', `响应体超过 ${Math.round(maxBytes / 1024)}KB 上限`);
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(merged), bytes: received };
}

/** 受限文本抓取：仅 GET / 3s 超时 / 1MB 上限 / ≤3 跳重定向；每跳复用 _fetch.checkHost */
export async function fetchText(
  input: string,
  opts?: { timeoutMs?: number; maxBytes?: number; accept?: string },
): Promise<TextResult> {
  const timeoutMs = opts?.timeoutMs ?? INGEST_LIMITS.textTimeoutMs;
  const maxBytes = opts?.maxBytes ?? INGEST_LIMITS.textMaxBytes;
  const accept = opts?.accept ?? 'text/html,application/xhtml+xml,application/xml,text/xml,text/plain';
  let current = input;
  for (let hop = 0; hop <= INGEST_LIMITS.textMaxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return textFail('URL_INVALID', `URL 非法：${current}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return textFail('URL_INVALID', `只允许 http(s)：${parsed.protocol}`);
    }
    const hostErr = checkHost(parsed.hostname);
    if (hostErr !== null) return textFail('HTTP_BLOCKED', hostErr);

    let response: Response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': INGEST_UA, accept },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return textFail('HTTP_TIMEOUT', `读取失败：${message}`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null || location === '') {
        return textFail('HTTP_STATUS', `重定向缺少 Location（HTTP ${response.status}）`);
      }
      if (hop === INGEST_LIMITS.textMaxRedirects) {
        return textFail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${INGEST_LIMITS.textMaxRedirects} 跳`);
      }
      try {
        current = new URL(location, current).toString();
      } catch {
        return textFail('URL_INVALID', `重定向地址非法：${location}`);
      }
      continue;
    }

    if (!response.ok) return textFail('HTTP_STATUS', `HTTP ${response.status}（${current}）`);
    const read = await readCapped(response, maxBytes);
    if (!read.ok) return read;
    if (read.text.trim() === '') return textFail('HTTP_EMPTY', `内容为空：${current}`);
    return { ok: true, text: read.text, finalUrl: current, bytes: read.bytes };
  }
  return textFail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${INGEST_LIMITS.textMaxRedirects} 跳`);
}

// ───────────────────────── URL 规范化 / 链接提取 / sitemap 扫描 ─────────────────────────

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'gclid', 'fbclid', 'msclkid', 'yclid', '_ga', 'spm',
]);
const SKIP_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|svg|ico|css|js|mjs|map|json|xml|txt|pdf|zip|rar|7z|gz|tar|mp4|mp3|avi|mov|docx?|xlsx?|pptx?|woff2?|ttf|eot)$/i;
const SKIP_PATH_RE =
  /\/(?:wp-json|wp-admin|wp-content|wp-includes|cdn-cgi|feed|tag|tags|author|search|cookie|privacy-policy|terms-of-service)(?:\/|$)/i;
const CORE_PATH_RE =
  /(?:^|\/)(?:products?|product-category|collections?|categories|solutions?|services?|capabilit(?:y|ies)|equipment|machining|manufacturing|process(?:es)?|industr(?:y|ies)|applications?|cases?|projects?|portfolio|quality|inspection|testing|certificat(?:e|ion|ions)|about|company|factory|contact|rfq|quote|faq)(?:\/|$)/i;

/** 只做同源 + 去 hash 的宽松归一（用于 sitemap 自身地址，不做静态资源过滤） */
function normalizeAssetUrl(raw: string, origin: string): string | null {
  try {
    const url = new URL(raw, origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin !== origin) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** 待抓取页面 URL 归一：仅同源 http(s)、去 hash 与追踪参数、剔除静态资源与无效路径；null 表示丢弃 */
export function normalizeUrl(raw: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== origin) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  // 仍带查询参数（分页 / 筛选 / 排序页）一律不入库，避免 URL 无限膨胀
  if ([...url.searchParams.keys()].length > 0) return null;
  const pathname = url.pathname.replace(/\/{2,}/g, '/');
  if (SKIP_EXT_RE.test(pathname) || SKIP_PATH_RE.test(pathname)) return null;
  return `${url.origin}${pathname === '' ? '/' : pathname}`;
}

/** 站点 origin 解析（复用 _fetch.checkHost 拦截内网 / 非法主机）；null 表示不可用 */
export function originOf(input: string): string | null {
  const raw = input.trim();
  if (raw === '') return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (checkHost(url.hostname) !== null) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function depthOf(url: string): number {
  try {
    return new URL(url).pathname.split('/').filter((part) => part !== '').length;
  } catch {
    return 99;
  }
}

/** 核心业务页判定（用于默认全选核心页与排序） */
export function isCorePath(url: string): boolean {
  try {
    const pathname = new URL(url).pathname;
    return pathname === '/' || CORE_PATH_RE.test(pathname);
  } catch {
    return false;
  }
}

const HREF_RE = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi;

/** 从 HTML 提取同源站内链接（sitemap 缺失时的发现兜底） */
export function extractLinks(html: string, origin: string, limit = 400): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  HREF_RE.lastIndex = 0;
  let match: RegExpExecArray | null = HREF_RE.exec(html);
  while (match !== null) {
    const normalized = normalizeUrl(decodeEntities(match[1]), origin);
    if (normalized !== null && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
      if (out.length >= limit) break;
    }
    match = HREF_RE.exec(html);
  }
  return out;
}

const LOC_RE = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;

export function parseSitemapLocs(xml: string): string[] {
  const out: string[] = [];
  LOC_RE.lastIndex = 0;
  let match: RegExpExecArray | null = LOC_RE.exec(xml);
  while (match !== null) {
    const value = decodeEntities(match[1]).trim();
    if (value !== '') out.push(value);
    match = LOC_RE.exec(xml);
  }
  return out;
}

export const isSitemapIndex = (xml: string): boolean => /<sitemapindex[\s>]/i.test(xml);

export interface SitemapScan {
  urls: string[];
  sitemaps: string[];
}

/** 探测 sitemap：robots.txt 声明 + 常见路径；兼容 sitemapindex（一层展开、子 sitemap ≤5、跳过 .gz） */
export async function scanSitemap(origin: string): Promise<SitemapScan> {
  const candidates: string[] = [];
  const robots = await fetchText(`${origin}/robots.txt`, { accept: 'text/plain' });
  if (robots.ok) {
    for (const line of robots.text.split(/\r?\n/)) {
      const match = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
      if (match !== null) candidates.push(match[1].trim());
    }
  }
  for (const path of ['/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml']) {
    candidates.push(`${origin}${path}`);
  }

  const visited = new Set<string>();
  const usedMaps: string[] = [];
  const urls: string[] = [];
  const pushUrl = (value: string): void => {
    if (!urls.includes(value)) urls.push(value);
  };

  for (const candidate of candidates) {
    const mapUrl = normalizeAssetUrl(candidate, origin);
    if (mapUrl === null || visited.has(mapUrl)) continue;
    visited.add(mapUrl);
    const res = await fetchText(mapUrl, { accept: 'application/xml,text/xml,text/plain' });
    if (!res.ok) continue;
    const locs = parseSitemapLocs(res.text);
    if (locs.length === 0) continue;
    usedMaps.push(mapUrl);

    if (!isSitemapIndex(res.text)) {
      for (const loc of locs) {
        const pageUrl = normalizeUrl(loc, origin);
        if (pageUrl !== null) pushUrl(pageUrl);
      }
      continue;
    }

    let children = 0;
    for (const loc of locs) {
      if (children >= INGEST_LIMITS.sitemapChildrenMax) break;
      const childUrl = normalizeAssetUrl(loc, origin);
      if (childUrl === null || visited.has(childUrl) || /\.gz$/i.test(childUrl)) continue;
      visited.add(childUrl);
      const sub = await fetchText(childUrl, { accept: 'application/xml,text/xml,text/plain' });
      if (!sub.ok) continue;
      children += 1;
      for (const childLoc of parseSitemapLocs(sub.text)) {
        const pageUrl = normalizeUrl(childLoc, origin);
        if (pageUrl !== null) pushUrl(pageUrl);
      }
    }
  }

  return { urls, sitemaps: usedMaps };
}

// ───────────────────────── 站点基础画像（自动填充 projects 字段） ─────────────────────────

export interface SiteProfile {
  name: string;
  websiteUrl: string;
  brandName: string;
  businessDescription: string;
  targetMarkets: string;
  targetCustomers: string;
  lang: string;
}

const metaContent = (html: string, key: string): string => {
  const tagRe = new RegExp(`<meta[^>]+(?:name|property)\\s*=\\s*["']${key}["'][^>]*>`, 'i');
  const tag = tagRe.exec(html);
  if (tag === null) return '';
  const contentRe = /content\s*=\s*["']([^"']*)["']/i.exec(tag[0]);
  if (contentRe === null) return '';
  return decodeEntities(contentRe[1]).replace(/\s+/g, ' ').trim();
};

export function buildSiteProfile(html: string, origin: string): SiteProfile {
  const titleRaw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleRaw === null ? '' : decodeEntities(titleRaw[1]).replace(/\s+/g, ' ').trim();
  const siteName = metaContent(html, 'og:site_name');
  const description = metaContent(html, 'description') || metaContent(html, 'og:description');
  const langRaw = /<html[^>]*\blang\s*=\s*["']([^"']+)["']/i.exec(html);
  const lang = langRaw === null ? '' : langRaw[1].trim().toLowerCase();

  let host = '';
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const bareHost = host.replace(/^www\./, '');
  const brand = siteName || bareHost;
  const name = siteName || title || bareHost;
  const market = lang === '' ? '' : lang.startsWith('en') ? '英语市场（EN）' : `${lang} 市场`;

  return {
    name: name.slice(0, 80),
    websiteUrl: origin,
    brandName: brand.slice(0, 80),
    businessDescription: description.slice(0, 300),
    targetMarkets: market,
    targetCustomers: '',
    lang,
  };
}

// ───────────────────────── 确定性业务 ID 与幂等 upsert ─────────────────────────

const hashHex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
};

/** 业务键归一（用于哈希与页内去重） */
export const normalizeKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, '')
    .trim();

/**
 * 确定性业务 ID：`${prefix}-${sha256(finalUrl|module|key).slice(0,10)}`，重复抓取必然命中同一行。
 * V5：module 放宽为 ModuleKey（12 模块全量），前缀仍取自 validate-rules.ts 的 RULES（sce / cmp / cpl / msr 已存在）。
 */
export async function stableId(module: ModuleKey, finalUrl: string, key: string): Promise<string> {
  const prefix = RULES[module]?.prefix ?? 'rec';
  const hex = await hashHex(`${finalUrl}|${module}|${normalizeKey(key)}`);
  return `${prefix}-${hex.slice(0, 10)}`;
}

export const nowIso = (): string => new Date().toISOString();

export interface UpsertInput {
  projectId: string;
  /** V5：放宽为 ModuleKey（12 模块全量）；upsertRecordStatement 内已按 ModuleKey 走 Zod 校验 */
  module: ModuleKey;
  id: string;
  payload: Record<string, unknown>;
  now: string;
}

/**
 * 幂等写入语句：主键 (project_id, module_id, id) 冲突时覆盖 payload 与冗余列，保留首次 created_at。
 * 不使用 INSERT OR REPLACE（会删行重插导致 created_at 丢失）。
 * payload 先过 src/lib/schemas.ts 的唯一 Zod 校验（与 V1 写接口同一份 schema）。
 */
export function upsertRecordStatement(db: D1Database, input: UpsertInput): D1PreparedStatement {
  const module = input.module as ModuleKey;
  const payload = validatePayload(module, input.payload);
  return db
    .prepare(
      `INSERT INTO module_records (id, project_id, module_id, record_type, title, payload, status, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (project_id, module_id, id) DO UPDATE SET
         record_type = excluded.record_type,
         title = excluded.title,
         payload = excluded.payload,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    )
    .bind(
      input.id,
      input.projectId,
      input.module,
      recordTypeOf(module, payload),
      titleOf(module, payload),
      JSON.stringify(payload),
      statusOf(module, payload),
      input.now,
      input.now,
    );
}

// ───────────────────────── V3 收录探测（状态码 / 响应头 / 结构化信号） ─────────────────────────

export interface ProbeOk {
  ok: true;
  /** 终态 HTTP 状态码（非 2xx 同样按成功返回，由调用方判定收录状态） */
  httpStatus: number;
  finalUrl: string;
  /** <meta name="robots" content> 原文 */
  metaRobots: string;
  /** 响应头 X-Robots-Tag 原文 */
  xRobotsTag: string;
  /** <link rel="canonical" href> 原文（可能为相对地址） */
  canonical: string;
  /** 页面 JSON-LD 声明的 @type 列表（去重，最多 12 条） */
  jsonLdTypes: string[];
  html: string;
  bytes: number;
}

export interface ProbeErr {
  ok: false;
  code: string;
  message: string;
  /** 已知的 HTTP 状态码（网络层失败为 0） */
  httpStatus: number;
}

export type ProbeResult = ProbeOk | ProbeErr;

const probeFail = (code: string, message: string, httpStatus = 0): ProbeErr => ({
  ok: false,
  code,
  message,
  httpStatus,
});

const LINK_CANONICAL_RE = /<link\b[^>]*\brel\s*=\s*["'][^"']*canonical[^"']*["'][^>]*>/i;
const HREF_IN_TAG_RE = /\bhref\s*=\s*["']([^"']+)["']/i;

function canonicalOf(html: string): string {
  const tag = LINK_CANONICAL_RE.exec(html);
  if (tag === null) return '';
  const href = HREF_IN_TAG_RE.exec(tag[0]);
  return href === null ? '' : decodeEntities(href[1]).trim();
}

const JSONLD_BLOCK_RE = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const JSONLD_TYPE_RE = /"@type"\s*:\s*(?:"([^"]+)"|\[([^\]]*)\])/gi;

/** 抽取页面 JSON-LD 的 @type 列表（只做存在性 / 类型识别，不做 schema.org 语义校验） */
function jsonLdTypesOf(html: string): string[] {
  const out: string[] = [];
  JSONLD_BLOCK_RE.lastIndex = 0;
  let block: RegExpExecArray | null = JSONLD_BLOCK_RE.exec(html);
  while (block !== null) {
    const body = block[1] ?? '';
    JSONLD_TYPE_RE.lastIndex = 0;
    let type: RegExpExecArray | null = JSONLD_TYPE_RE.exec(body);
    while (type !== null) {
      const raw = type[1] ?? type[2] ?? '';
      for (const part of raw.split(',')) {
        const name = part.replace(/["'\s]/g, '');
        if (name === '') continue;
        if (!out.includes(name)) out.push(name);
        if (out.length >= 12) return out;
      }
      type = JSONLD_TYPE_RE.exec(body);
    }
    block = JSONLD_BLOCK_RE.exec(html);
  }
  return out;
}

/**
 * V3 探测抓取：与 fetchText 同口径（逐跳 checkHost / ≤3 跳 / 超时与体积上限），
 * 但**不因非 2xx 判失败**，而是把终态状态码与响应头一并交回调用方判定收录状态。
 */
export async function fetchProbe(
  input: string,
  opts?: { timeoutMs?: number; maxBytes?: number },
): Promise<ProbeResult> {
  const timeoutMs = opts?.timeoutMs ?? INGEST_LIMITS.textTimeoutMs;
  const maxBytes = opts?.maxBytes ?? INGEST_LIMITS.textMaxBytes;
  const accept = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5';
  let current = input;
  for (let hop = 0; hop <= INGEST_LIMITS.textMaxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return probeFail('URL_INVALID', `URL 非法：${current}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return probeFail('URL_INVALID', `只允许 http(s)：${parsed.protocol}`);
    }
    const hostErr = checkHost(parsed.hostname);
    if (hostErr !== null) return probeFail('HTTP_BLOCKED', hostErr);

    let response: Response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': INGEST_UA, accept },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return probeFail('HTTP_TIMEOUT', `探测失败：${message}`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location === null || location === '') {
        return probeFail('HTTP_STATUS', `重定向缺少 Location（HTTP ${response.status}）`, response.status);
      }
      if (hop === INGEST_LIMITS.textMaxRedirects) {
        return probeFail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${INGEST_LIMITS.textMaxRedirects} 跳`, response.status);
      }
      try {
        current = new URL(location, current).toString();
      } catch {
        return probeFail('URL_INVALID', `重定向地址非法：${location}`, response.status);
      }
      continue;
    }

    const read = await readCapped(response, maxBytes);
    if (!read.ok) return probeFail(read.code, read.message, response.status);
    const html = read.text;
    return {
      ok: true,
      httpStatus: response.status,
      finalUrl: current,
      metaRobots: metaContent(html, 'robots'),
      xRobotsTag: response.headers.get('x-robots-tag') ?? '',
      canonical: canonicalOf(html),
      jsonLdTypes: jsonLdTypesOf(html),
      html,
      bytes: read.bytes,
    };
  }
  return probeFail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${INGEST_LIMITS.textMaxRedirects} 跳`);
}

// ───────────────────────── robots.txt 解析与 AI 爬虫放行判定 ─────────────────────────

/** 检测范围固定的主流 AI / 搜索爬虫（保持每次检测口径一致） */
export const AI_CRAWLER_BOTS = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Googlebot'] as const;

export interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

/** robots.txt 分组解析：连续的 user-agent 行合并为一组；仅保留 allow / disallow 规则 */
export function parseRobotsTxt(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let expectAgent = true;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line === '') continue;
    const sep = line.indexOf(':');
    if (sep <= 0) continue;
    const key = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();
    if (key === 'user-agent') {
      if (current === null || !expectAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
        expectAgent = true;
      }
      if (value !== '') current.agents.push(value.toLowerCase());
      continue;
    }
    if (key === 'allow' || key === 'disallow') {
      if (current === null) {
        current = { agents: ['*'], rules: [] };
        groups.push(current);
      }
      expectAgent = false;
      // Disallow 空值 = 不限制任何路径，忽略该条
      if (value === '') continue;
      current.rules.push({ allow: key === 'allow', path: value });
    }
  }
  return groups;
}

/** 规则路径 → 正则：保留 * 通配与结尾 $ 锚定，其余字符转义 */
const ruleToRegExp = (rulePath: string): RegExp => {
  const anchored = rulePath.endsWith('$');
  const body = anchored ? rulePath.slice(0, -1) : rulePath;
  const escaped = body
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`);
};

export interface CrawlerVerdict {
  bot: string;
  allowed: boolean;
  rule: string;
}

/**
 * robots.txt 放行判定（Google 口径简化版）：
 * 组选择 精确 user-agent 优先、无精确匹配则回退 `*` 组；组内取最长匹配规则，同长度 Allow 优先。
 * robotsTxt 传 null 表示不可读，按标准语义默认全放行。
 */
export function checkAiCrawlers(
  robotsTxt: string | null,
  path: string,
  bots: readonly string[] = AI_CRAWLER_BOTS,
): CrawlerVerdict[] {
  if (robotsTxt === null) {
    return bots.map((bot) => ({ bot, allowed: true, rule: 'robots.txt 不可读，按默认放行处理' }));
  }
  const groups = parseRobotsTxt(robotsTxt);
  const target = path === '' ? '/' : path;
  return bots.map((bot) => {
    const name = bot.toLowerCase();
    const exact = groups.filter((group) =>
      group.agents.some((agent) => agent.replace(/\/.*$/, '') === name),
    );
    const pool = exact.length > 0 ? exact : groups.filter((group) => group.agents.includes('*'));
    let best: RobotsRule | null = null;
    for (const group of pool) {
      for (const rule of group.rules) {
        if (!ruleToRegExp(rule.path).test(target)) continue;
        const better =
          best === null ||
          rule.path.length > best.path.length ||
          (rule.path.length === best.path.length && rule.allow && !best.allow);
        if (better) best = rule;
      }
    }
    if (best === null) return { bot, allowed: true, rule: '无匹配规则（默认放行）' };
    return { bot, allowed: best.allow, rule: `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` };
  });
}
