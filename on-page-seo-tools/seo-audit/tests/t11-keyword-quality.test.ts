import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';

const URL = 'https://cnc.bozemetal.com/products/custom-titanium-parts/';

const item = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

describe('T11 关键词检测（V2 需求九-A）', () => {
  it('关键词自然出现：精确命中 + 多位置覆盖', () => {
    const html = `<html lang="en"><head><title>Custom Titanium Parts | Precision CNC</title></head><body><main>
      <h1>Custom Titanium Parts</h1>
      <p>We manufacture custom titanium parts to drawing, with Grade 5 and Ti-6Al-4V stock.</p>
      <h2>Custom Titanium Parts capabilities</h2>
      <p>Machining, turning and inspection for custom titanium parts.</p>
    </main></body></html>`;
    const report = auditPage({ html, url: URL, targetKeywords: ['custom titanium parts'] });
    expect(item(report, 'keyword-exact')?.status).toBe('passed');
    expect(report.keyword.placementSlots).toBeGreaterThanOrEqual(3);
    expect(item(report, 'keyword-placement')?.status).toBe('passed');
    expect(item(report, 'keyword-stuffing')?.status).toBe('passed');
  });

  it('密度很低但主题完整：不因密度扣分（密度榜为参考项）', () => {
    const filler = 'Our engineers review drawings, tolerances, material certificates and inspection reports for every order. '.repeat(60);
    const html = `<html lang="en"><head><title>Custom Titanium Parts</title></head><body><main>
      <h1>Custom Titanium Parts</h1>
      <p>Custom titanium parts machined to your drawing.</p>
      <p>${filler}</p>
    </main></body></html>`;
    const report = auditPage({ html, url: URL, targetKeywords: ['custom titanium parts'] });
    const density = report.keyword.targetDensities[0]!;
    expect(density.densityPct).toBeLessThan(0.5); // 低于旧 V1 的 0.5% 参考下限
    const board = item(report, 'density-board');
    expect(board?.referenceOnly).toBe(true);
    expect(board?.weight).toBe(0);
    expect(item(report, 'keyword-exact')?.status).toBe('passed');
  });

  it('精确关键词缺失但存在合理语义变体：变体命中，不判机械重复', () => {
    const html = `<html lang="en"><head><title>Custom Titanium Components | OEM</title></head><body><main>
      <h1>Custom Titanium Components</h1>
      <p>We are an OEM manufacturer producing titanium components and machined parts to drawing.</p>
      <p>CNC machining, milling and turning for titanium parts.</p>
    </main></body></html>`;
    const report = auditPage({ html, url: URL, targetKeywords: ['custom titanium parts'] });
    expect(item(report, 'keyword-exact')?.status).toBe('failed');
    expect(item(report, 'keyword-variants')?.status).toBe('passed');
    expect(report.keyword.variantEvidence.length).toBeGreaterThan(0);
    expect(item(report, 'keyword-stuffing')?.status).toBe('passed');
  });

  it('关键词机械重复：密度异常 + 短句反复 → 判堆砌', () => {
    const repeated = 'Custom titanium parts are custom titanium parts we make. '.repeat(20);
    const html = `<html lang="en"><head><title>Custom Titanium Parts</title></head><body><main>
      <h1>Custom Titanium Parts</h1>
      <p>${repeated}</p>
    </main></body></html>`;
    const report = auditPage({ html, url: URL, targetKeywords: ['custom titanium parts'] });
    expect(report.keyword.stuffing.flagged).toBe(true);
    expect(item(report, 'keyword-stuffing')?.status).toBe('failed');
  });
});
