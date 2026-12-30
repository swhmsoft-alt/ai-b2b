import { describe, expect, it } from 'vitest';
import { auditPage, buildDoc } from '../lib/audit-engine.ts';
import { detectDemand } from '../lib/demand.ts';

const B2B_FULL = `<html lang="en"><head><title>Grade 5 Titanium Bolts | RFQ</title></head><body><main>
  <h1>Grade 5 titanium bolts</h1>
  <p>Request a quote for ASTM A193 B7 fasteners. Lead time 15 days. ISO 9001 certified.</p>
  <table><tr><th>Specification</th><td>Tolerance ±0.01 mm</td></tr></table>
  <form action="/api/rfq"><input name="email" /><button>Request a quote</button></form>
  <a href="mailto:sales@example.com">Email us</a>
  <a href="tel:+860000000">Call us</a>
  <a href="/uploads/spec.pdf">Datasheet PDF</a>
</main></body></html>`;

const JUMP_ONLY = `<html lang="en"><head><title>Company overview</title></head><body><main>
  <h1>Company overview</h1>
  <p>We are a company located in a city with a factory building and several machines running daily.</p>
  <a href="/about/">Learn more</a>
</main></body></html>`;

describe('T6 B2B 需求承接（SPEC §8）', () => {
  it('含 RFQ 表单 + mailto + 参数表的页判高分且不触发红牌', () => {
    const doc = buildDoc(B2B_FULL, 'https://cnc.bozemetal.com/test/');
    const result = detectDemand(doc, 'b2b-product', 120);
    const hitIds = result.elements.filter((e) => e.hit).map((e) => e.id);
    expect(hitIds).toContain('demand-rfq');
    expect(hitIds).toContain('demand-contact');
    expect(hitIds).toContain('demand-spec-table');
    expect(result.redFlag).toBe(false);

    const report = auditPage({
      html: B2B_FULL,
      url: 'https://cnc.bozemetal.com/test/',
      profile: 'b2b-product',
      targetKeywords: ['grade 5 titanium'],
      siteId: 'cnc',
      brandTerms: [],
    });
    const demand = report.modules.find((m) => m.id === 'links-demand');
    expect(demand).toBeDefined();
    expect((demand?.score ?? 0) / (demand?.maxScore ?? 1)).toBeGreaterThan(0.5);
    const redFlagItem = demand?.items.find((i) => i.id === 'cta-red-flag');
    expect(redFlagItem?.status).toBe('passed');
  });

  it('纯跳转 CTA 页触发红牌（红牌项 failed）', () => {
    const doc = buildDoc(JUMP_ONLY, 'https://cnc.bozemetal.com/test/');
    const result = detectDemand(doc, 'b2b-product', 60);
    expect(result.redFlag).toBe(true);

    const report = auditPage({
      html: JUMP_ONLY,
      url: 'https://cnc.bozemetal.com/test/',
      profile: 'b2b-product',
      targetKeywords: ['company overview'],
      siteId: 'cnc',
      brandTerms: [],
    });
    const demand = report.modules.find((m) => m.id === 'links-demand');
    const redFlagItem = demand?.items.find((i) => i.id === 'cta-red-flag');
    expect(redFlagItem?.status).toBe('failed');
    expect(redFlagItem?.score).toBe(0);
  });

  it('guide / comparison 走深度 / 目录 / 内链 / FAQ / 作者路径', () => {
    const longParagraph = 'Titanium alloy selection depends on strength corrosion resistance and machinability. '.repeat(60);
    const html = `<html lang="en"><head><title>Titanium guide</title></head><body><main>
      <h1>Titanium guide</h1>
      <p>Table of contents</p>
      <ul><li><a href="#a">Part A</a></li><li><a href="#b">Part B</a></li><li><a href="#c">Part C</a></li></ul>
      <h2>Part A</h2><p>${longParagraph}</p>
      <h2>Part B</h2><p>${longParagraph}</p>
      <h2>Part C</h2><p>${longParagraph}</p>
      <h2>FAQ</h2><details><summary>Q?</summary><p>A.</p></details>
      <p>Last updated: 2026-01-01 · written by author</p>
      <a href="/products/grade-5/">grade 5</a><a href="/products/grade-2/">grade 2</a><a href="/rfq/">rfq</a>
    </main></body></html>`;
    const doc = buildDoc(html, 'https://cnc.bozemetal.com/guide/');
    const result = detectDemand(doc, 'guide', 700);
    const hitIds = result.elements.filter((e) => e.hit).map((e) => e.id);
    expect(hitIds).toContain('demand-depth');
    expect(hitIds).toContain('demand-toc');
    expect(hitIds).toContain('demand-internal-links');
    expect(hitIds).toContain('demand-faq');
    expect(hitIds).toContain('demand-author');

    // comparison 档位有自己的要素表（maxScore 不同）
    const comparison = detectDemand(buildDoc(html, 'https://cnc.bozemetal.com/guide/'), 'comparison', 700);
    expect(comparison.elements.map((e) => e.id)).toContain('demand-toc');
  });
});
