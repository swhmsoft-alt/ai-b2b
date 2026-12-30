import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';

const URL = 'https://cnc.bozemetal.com/parts/';

const html = (body: string): string =>
  `<html lang="en"><head><title>Custom Titanium Parts | Precision CNC</title></head><body><main><h1>Custom Titanium Parts</h1>${body}</main></body></html>`;

const itemOf = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const module of report.modules) {
    const found = module.items.find((item) => item.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

describe('T17 评分精度与校准回归（V2 校准轮）', () => {
  it('总分使用原始精度计算，只在展示时四舍五入（不允许先舍入达成率再乘权重）', () => {
    const report = auditPage({
      html: html(`<p>Custom titanium parts machined to drawing. Request a quote.</p><p>More content here.</p>`),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const exact = report.modules.reduce((sum, m) => sum + (m.maxScore === 0 ? 0 : (m.score / m.maxScore) * m.weight), 0);
    expect(report.rawScore).toBe(Math.round(exact * 10) / 10);
    // 至少有一个模块的达成率不是 2 位小数（若被 round2 过就会等于 0.93 / 0.97 这类值）
    const nonRound = report.modules.some((m) => {
      const r = m.ratio;
      return Math.abs(r * 100 - Math.round(r * 100)) > 1e-9;
    });
    if (nonRound) {
      for (const m of report.modules) {
        const recalculated = m.maxScore === 0 ? 0 : m.score / m.maxScore;
        expect(Math.abs(m.ratio - recalculated)).toBeLessThan(1e-12);
      }
    }
  });

  it('TOC 降级为可选 UX 项（不计分），缺目录不拉低 F 模块', () => {
    const withToc = auditPage({
      html: html(`<p>Table of contents</p><ul><li><a href="#a">A</a></li></ul><p>${'titanium guide text. '.repeat(60)}</p>`),
      url: URL,
      profile: 'guide',
      targetKeywords: ['custom titanium parts'],
    });
    const withoutToc = auditPage({
      html: html(`<p>${'titanium guide text. '.repeat(60)}</p>`),
      url: URL,
      profile: 'guide',
      targetKeywords: ['custom titanium parts'],
    });
    const tocItem = itemOf(withoutToc, 'demand-toc');
    expect(tocItem?.referenceOnly).toBe(true);
    expect(tocItem?.weight).toBe(0);
    const a = withToc.modules.find((m) => m.id === 'links-demand');
    const b = withoutToc.modules.find((m) => m.id === 'links-demand');
    expect(a?.maxScore).toBe(b?.maxScore); // TOC 不进分母
  });

  it('相似段落：包含关系不判重复；真正高度相似 → P2 + 需人工确认（不进必修复项）', () => {
    const shortPara = 'We machine titanium components to your drawing with full material traceability and inspection reports.';
    const longPara = `${shortPara} Every shipment includes packing lists and certificates reviewed by our quality team before dispatch.`;
    const containment = auditPage({ html: html(`<p>${shortPara}</p><p>${longPara}</p>`), url: URL, targetKeywords: ['parts'] });
    expect(containment.dup.similarPairs.every((p) => p.kind === 'containment')).toBe(true);
    expect(itemOf(containment, 'paragraph-similarity')?.status).toBe('passed');

    const a = 'We machine titanium components to your drawing with full material traceability, inspection reports and packing lists for each shipment leaving our factory.';
    const b = 'We machine titanium components to your drawing with full material traceability, inspection reports and packing lists for each delivery leaving our factory.';
    const near = auditPage({ html: html(`<p>${a}</p><p>${b}</p>`), url: URL, targetKeywords: ['parts'] });
    const item = itemOf(near, 'paragraph-similarity');
    expect(item?.status).toBe('warning');
    expect(item?.impact).toBe('P2');
    expect(item?.needsReview).toBe(true);
    expect(near.issues.mustFix.some((i) => i.id === 'paragraph-similarity')).toBe(false);
    expect(near.issues.review.some((i) => i.id === 'paragraph-similarity')).toBe(true);
    expect(near.dup.similarPairs[0]?.a.length).toBeGreaterThan(100); // 完整原文，不截断
  });

  it('内链重复：跨区块重复不判低质量；同区块重复才计', () => {
    const cross = auditPage({
      html: html(
        `<section><p>See <a href="/rfq/">request a quote</a> for pricing details.</p></section>
         <section><p>Ready? <a href="/rfq/">get an engineering quote</a> today.</p></section>`,
      ),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(cross.linkStats.sameBlockDuplicates).toBe(0);
    expect(itemOf(cross, 'link-duplicates')?.status).toBe('passed');

    const same = auditPage({
      html: html(`<section><p><a href="/rfq/">request a quote</a> and <a href="/rfq/">request a quote</a> again.</p></section>`),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(same.linkStats.sameBlockDuplicates).toBeGreaterThanOrEqual(1);
    expect(itemOf(same, 'link-duplicates')?.status).not.toBe('passed');
  });

  it('无语义锚文本考虑可访问名称：图片链接有 img alt 就不算无语义', () => {
    const withAlt = auditPage({
      html: html(`<p><a href="/rfq/"><img src="/i.webp" alt="Request a quote" /></a></p>`),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(withAlt.linkStats.genericAnchors).toBe(0);

    const blank = auditPage({
      html: html(`<p><a href="/rfq/">click here</a></p>`),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(blank.linkStats.genericAnchors).toBe(1);
  });
});
