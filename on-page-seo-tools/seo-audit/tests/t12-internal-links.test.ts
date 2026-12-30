import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { computeLinkStats } from '../lib/demand.ts';
import { buildDoc } from '../lib/doc-model.ts';

const URL = 'https://cnc.bozemetal.com/parts/';

const item = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

const HTML = `<html lang="en"><head><title>Parts</title></head><body>
  <header><nav>
    <a href="/">Home</a><a href="/products/">Products</a><a href="/services/">Services</a>
    <a href="/materials/">Materials</a><a href="/rfq/">RFQ</a>
  </nav></header>
  <main>
    <h1>Parts</h1>
    <p>We supply <a href="/products/grade-5-bolts/">grade 5 bolts</a> and
       <a href="/services/cnc-machining/">cnc machining</a>,
       and you can <a href="/rfq/">request a quote</a>.</p>
    <p>See also <a href="/products/grade-5-bolts/">the same link again</a>,
       <a href="#">empty anchor</a>, <a href="javascript:void(0)">js link</a>,
       <a href="https://fastener.bozemetal.com/bolts/">sister site</a>,
       <a href="/blog/x/">click here</a>.</p>
  </main>
  <footer><a href="/about/">About</a><a href="/privacy-policy/">Privacy</a></footer>
</body></html>`;

describe('T12 内链检测（V2 需求九-B）', () => {
  const doc = buildDoc(HTML, URL);
  const stats = computeLinkStats(doc);

  it('分类统计：导航 / 页脚 / 面包屑 / 正文 / 产品 / 服务 / 转化 / 跨子域', () => {
    expect(stats.nav).toBe(5);
    expect(stats.footer).toBe(2);
    expect(stats.breadcrumb).toBe(0);
    expect(stats.product).toBeGreaterThanOrEqual(2);
    expect(stats.service).toBeGreaterThanOrEqual(1);
    expect(stats.conversion).toBeGreaterThanOrEqual(1);
    expect(stats.crossSubdomain).toBe(1);
    expect(stats.total).toBe(5 + 2 + stats.product + stats.service + stats.conversion + stats.crossSubdomain + stats.body + stats.other);
  });

  it('跨子域名单独识别，不与普通站内路径混为一谈', () => {
    const cross = doc.links.filter((l) => l.category === 'cross-subdomain');
    expect(cross).toHaveLength(1);
    expect(cross[0]?.href).toContain('fastener.bozemetal.com');
    expect(cross[0]?.internal).toBe(false);
    expect(cross[0]?.invalid).toBe(false);
  });

  it('重复链接与无效链接被识别', () => {
    expect(stats.duplicates).toBeGreaterThanOrEqual(1); // /products/grade-5-bolts/ 重复
    expect(stats.invalid).toBe(2); // href="#" 与 javascript:
    const invalidReasons = doc.links.filter((l) => l.invalid).map((l) => l.invalidReason ?? '');
    expect(invalidReasons.some((r) => r.includes('空锚点'))).toBe(true);
    expect(invalidReasons.some((r) => r.includes('javascript'))).toBe(true);
  });

  it('无语义锚文本被识别（click here / 空锚文本）', () => {
    expect(stats.genericAnchors).toBeGreaterThanOrEqual(1);
  });

  it('导航/页脚不计入内链质量：bodyUnique 只算正文链接', () => {
    expect(stats.bodyUnique).toBeLessThan(stats.total);
    const report = auditPage({ html: HTML, url: URL, targetKeywords: ['parts'] });
    const relevance = item(report, 'link-body-relevance');
    expect(relevance?.result).toContain('正文内链');
    expect(relevance?.rationale).toContain('导航/页脚/面包屑数量不计入内链质量');
    expect(item(report, 'link-validity')?.status).not.toBe('passed');
  });
});
