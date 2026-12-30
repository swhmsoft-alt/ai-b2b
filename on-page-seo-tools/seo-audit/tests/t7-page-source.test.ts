import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_SITES, type SiteConfig } from '../config/sites.ts';
import {
  PAGE_SOURCE_LIMITS,
  fetchHttp,
  getPage,
  isBlockedIp,
  readLocal,
  resolveTargetUrl,
} from '../lib/page-source.ts';

const sites = DEFAULT_SITES.map((site) => ({ ...site }));
const cnc = sites.find((site) => site.id === 'cnc') as SiteConfig;
const noLocal: SiteConfig = { ...cnc, distDir: null };

function htmlResponse(html: string): Response {
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

describe('T7 读取失败降级（SPEC §3）', () => {
  it('SSRF：localhost / 内网 / 链路本地 / IPv6 均命中拦截', () => {
    const blocked = [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.1.1',
      '::1',
      'fc00::1',
      'fd12::1',
      'fe80::1',
      '::ffff:127.0.0.1',
    ];
    for (const ip of blocked) expect(isBlockedIp(ip), `${ip} 应被拦截`).toBe(true);
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '192.169.0.1']) {
      expect(isBlockedIp(ip), `${ip} 不应被拦截`).toBe(false);
    }
  });

  it('非白名单主机 → SITE_NOT_ALLOWED；越界路径 → PATH_NOT_ALLOWED', () => {
    const evil = resolveTargetUrl(cnc, 'https://evil.example.com/x');
    expect(evil.ok).toBe(false);
    if (!evil.ok && evil.result.ok === false) expect(evil.result.code).toBe('SITE_NOT_ALLOWED');

    const traversal = resolveTargetUrl(cnc, '/../../etc/passwd');
    expect(traversal.ok).toBe(false);
    if (!traversal.ok && traversal.result.ok === false) expect(traversal.result.code).toBe('PATH_NOT_ALLOWED');

    const ok = resolveTargetUrl(cnc, 'materials/grade-5');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.url).toBe('https://cnc.bozemetal.com/materials/grade-5/');
  });

  it('本地优先：distDir 存在且文件存在 → 读本地构建产物', async () => {
    const distDir = resolve(process.cwd(), cnc.distDir ?? '');
    if (!existsSync(distDir)) return; // 复刻到没有主站 dist 的项目时跳过（降级行为由下一条覆盖）
    const local = readLocal(cnc.distDir ?? '', '/materials/grade-5/');
    if (local === null) return;
    const result = await getPage({ site: cnc, target: '/materials/grade-5/', sites });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source.type).toBe('local');
      expect(result.bytes).toBeGreaterThan(1000);
    }
  });

  it('distDir 缺失 → 优雅降级到 HTTP（不抛异常），stub fetch 返回 HTML 即成功', async () => {
    const result = await getPage({
      site: noLocal,
      target: '/materials/grade-5/',
      sites,
      http: {
        fetchImpl: async () => htmlResponse('<html><body><main><h1>ok</h1></main></body></html>'),
        verifyDns: false,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.source.type).toBe('http');
  });

  it('distDir 指向不存在的目录也不抛异常（readLocal 返回 null）', () => {
    expect(readLocal('../../no-such-dist-dir-xyz', '/anything/')).toBeNull();
  });
  it('HTTP 超时 → HTTP_TIMEOUT', async () => {
    const result = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/slow/', sites, {
      verifyDns: false,
      timeoutMs: 30,
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('HTTP_TIMEOUT');
  });

  it('响应体超过 2MB → HTTP_TOO_LARGE', async () => {
    const big = 'x'.repeat(PAGE_SOURCE_LIMITS.maxBytes + 1024);
    const result = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/big/', sites, {
      verifyDns: false,
      fetchImpl: async () => htmlResponse(big),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('HTTP_TOO_LARGE');
  });

  it('重定向超过 5 次 → HTTP_TOO_MANY_REDIRECTS', async () => {
    let hops = 0;
    const result = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/loop/', sites, {
      verifyDns: false,
      fetchImpl: async () => {
        hops += 1;
        return new Response(null, { status: 302, headers: { location: '/loop/' } });
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('HTTP_TOO_MANY_REDIRECTS');
    expect(hops).toBe(PAGE_SOURCE_LIMITS.maxRedirects + 1);
  });

  it('重定向到非白名单主机 → HTTP_BLOCKED（每跳重校验）', async () => {
    const result = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/out/', sites, {
      verifyDns: false,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://evil.example.com/' } }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('HTTP_BLOCKED');
  });

  it('localhost / 内网 IP 直接拦截 → HTTP_BLOCKED', async () => {
    for (const url of ['http://localhost/x/', 'http://127.0.0.1/x/', 'http://192.168.0.10/x/']) {
      const result = await fetchHttp(noLocal, url, sites, { verifyDns: false, fetchImpl: async () => htmlResponse('x') });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('HTTP_BLOCKED');
    }
  });

  it('非 2xx → HTTP_STATUS；空响应体 → HTML_EMPTY', async () => {
    const notFound = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/404/', sites, {
      verifyDns: false,
      fetchImpl: async () => new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }),
    });
    expect(notFound.ok).toBe(false);
    if (!notFound.ok) expect(notFound.code).toBe('HTTP_STATUS');

    const empty = await fetchHttp(noLocal, 'https://cnc.bozemetal.com/empty/', sites, {
      verifyDns: false,
      fetchImpl: async () => new Response('   ', { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe('HTML_EMPTY');
  });

  it('失败结果一律带 code 与可读中文 message（无堆栈）', async () => {
    const result = await getPage({ site: noLocal, target: 'https://evil.example.com/', sites });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(true);
      expect(result.code).toBe('SITE_NOT_ALLOWED');
      expect(result.message).toContain('evil.example.com');
      expect(result.message).not.toContain('    at ');
    }
  });
});
