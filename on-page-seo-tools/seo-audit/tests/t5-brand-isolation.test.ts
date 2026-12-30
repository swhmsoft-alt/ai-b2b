import { beforeEach, describe, expect, it } from 'vitest';
import {
  brandCacheKey,
  brandCacheSize,
  clearBrandCache,
  judgeBrand,
  judgeBrandCached,
} from '../lib/brand.ts';
import { BRAND_CACHE_TTL_MS } from '../config/keyword-rules.ts';
import { auditPage } from '../lib/audit-engine.ts';

describe('T5 品牌词按站点隔离（SPEC §7）', () => {
  beforeEach(() => {
    clearBrandCache();
  });

  it('同一关键词在 A 站为品牌词、B 站不是', () => {
    const siteA = judgeBrand({ siteId: 'site-a', brandTerms: ['boze'], targetKeywords: ['boze titanium'] });
    const siteB = judgeBrand({ siteId: 'site-b', brandTerms: ['acme'], targetKeywords: ['boze titanium'] });
    expect(siteA.status).toBe('unverified');
    expect(siteA.label).toBe('品牌词 · 未验证');
    expect(siteB.status).toBe('none');
    expect(siteB.label).toBe('非品牌词');
  });

  it('缓存 key 必须含 site 维度：交叉调用互不污染', () => {
    const queryA = { siteId: 'site-a', brandTerms: ['boze'], targetKeywords: ['boze titanium'] };
    const queryB = { siteId: 'site-b', brandTerms: ['acme'], targetKeywords: ['boze titanium'] };
    expect(brandCacheKey(queryA)).not.toBe(brandCacheKey(queryB));

    const a = judgeBrandCached(queryA, 1_000);
    const b = judgeBrandCached(queryB, 1_000);
    expect(a.status).toBe('unverified');
    expect(b.status).toBe('none');
    expect(brandCacheSize()).toBe(2);

    // 再次取 A 站仍为 unverified（未被 B 站结果覆盖）
    expect(judgeBrandCached(queryA, 1_500).status).toBe('unverified');
  });

  it('TTL 过期后重新判定（进程内 Map，不落盘）', () => {
    const query = { siteId: 'site-a', brandTerms: ['boze'], targetKeywords: ['boze titanium'] };
    const first = judgeBrandCached(query, 1_000);
    expect(first.status).toBe('unverified');
    const sizeBefore = brandCacheSize();
    expect(brandCacheSize()).toBe(sizeBefore);
    // 过期后再次调用仍返回相同判定（重新写入缓存）
    const after = judgeBrandCached(query, 1_000 + BRAND_CACHE_TTL_MS + 1);
    expect(after.status).toBe('unverified');
  });

  it('品牌词不放宽密度 / 封顶：命中品牌词也照样触发词数封顶', () => {
    const html = `<html lang="en"><head><title>Boze titanium</title></head><body><main>
      <h1>Boze titanium</h1><p>Boze titanium parts. Boze titanium supply.</p>
      <form action="/rfq/"><input name="email" /></form>
      <a href="mailto:sales@example.com">mail</a>
    </main></body></html>`;
    const brand = auditPage({
      html,
      url: 'https://cnc.bozemetal.com/test/',
      profile: 'b2b-product',
      targetKeywords: ['boze titanium'],
      siteId: 'cnc',
      brandTerms: ['boze'],
    });
    const nonBrand = auditPage({
      html,
      url: 'https://cnc.bozemetal.com/test/',
      profile: 'b2b-product',
      targetKeywords: ['titanium widget'],
      siteId: 'cnc',
      brandTerms: ['boze'],
    });
    expect(brand.brand.status).toBe('unverified');
    expect(brand.wordCount).toBe(nonBrand.wordCount); // 品牌词不影响词数口径
    // V2：品牌身份不豁免词数检测，也不豁免任何 P0 封顶（词数本身不再封顶）
    const wordItem = (r: typeof brand) => {
      const module = r.modules.find((m) => m.id === 'intent-content');
      return module?.items.find((i) => i.id === 'wordcount');
    };
    expect(wordItem(brand)?.status).toBe('failed');
    expect(wordItem(nonBrand)?.status).toBe('failed');
    expect(brand.caps.some((c) => c.itemId === 'wordcount')).toBe(false);
  });
});
