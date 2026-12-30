import { describe, expect, it } from 'vitest';
import { isHostWhitelisted, loadSites, parseCustomSite, resolveSite } from '../config/sites.ts';

/**
 * T19 自定义站点输入（对应 SPEC §3 站点契约 + 红线 R3 无持久化 / R6 不写死域名）
 * 页面「站点」由下拉改为可自定义输入：白名单命中走既有站点，未命中按域名/URL 构造一次性站点。
 */
describe('T19 自定义站点输入', () => {
  it('纯域名输入 → 构造一次性站点（origin 作 baseUrl、distDir 为 null、无路径）', () => {
    const custom = parseCustomSite('https://example.org');
    const byDomain = parseCustomSite('example.org');
    expect(byDomain).not.toBeNull();
    expect(byDomain?.site.domains).toEqual(['example.org']);
    expect(byDomain?.site.baseUrl).toBe('https://example.org');
    expect(byDomain?.site.distDir).toBeNull();
    expect(byDomain?.path).toBe('');
    expect(byDomain?.site.id).toBe(custom?.site.id);
  });

  it('完整 URL 输入 → 保留路径供单页模式回填', () => {
    const parsed = parseCustomSite('https://example.org/parts/');
    expect(parsed?.site.baseUrl).toBe('https://example.org');
    expect(parsed?.path).toBe('/parts/');
  });

  it('非法输入 → 返回 null（空串 / 无点号裸主机名 / 非 http(s) 协议）', () => {
    expect(parseCustomSite('')).toBeNull();
    expect(parseCustomSite('   ')).toBeNull();
    expect(parseCustomSite('localhost')).toBeNull();
    expect(parseCustomSite('ftp://example.org/')).toBeNull();
  });

  it('自定义站点仅放行自身主机（白名单边界不被扩大）', () => {
    const sites = loadSites({});
    const custom = parseCustomSite('example.org');
    expect(custom).not.toBeNull();
    const effective = [...sites, custom!.site];
    expect(isHostWhitelisted('example.org', effective)).toBe(true);
    expect(isHostWhitelisted('www.example.org', effective)).toBe(true);
    expect(isHostWhitelisted('evil.test', effective)).toBe(false);
  });

  it('白名单站点 id 仍然优先命中（label 与 id 都可解析）', () => {
    const sites = loadSites({});
    const first = sites[0];
    expect(first).toBeDefined();
    expect(resolveSite(sites, first!.id)?.id).toBe(first!.id);
    expect(resolveSite(sites, first!.label)?.id).toBe(first!.id);
  });
});
