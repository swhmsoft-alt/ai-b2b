import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { analyzeDuplication } from '../lib/scoring.ts';
import { buildDoc } from '../lib/doc-model.ts';
import { tokenize } from '../lib/tokenize.ts';

const item = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

const wrap = (url: string, title: string, body: string): string =>
  `<html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;

describe('T15 内容重复检测（V2 需求九-E）', () => {
  it('专业术语 / 标准号 / 牌号重复属正常，不计入内容重复', () => {
    const html = wrap(
      'https://cnc.bozemetal.com/materials/grade-5/',
      'Grade 5 Titanium',
      `<p>Grade 5 titanium meets ASTM B348. Grade 5 titanium is Ti-6Al-4V. Grade 5 titanium welds well.</p>
       <p>CNC machining of titanium and titanium components is routine for our team.</p>`,
    );
    const report = auditPage({ html, url: 'https://cnc.bozemetal.com/materials/grade-5/', targetKeywords: ['grade 5 titanium'] });
    expect(report.dup.exactSentences).toHaveLength(0);
    expect(item(report, 'sentence-duplication')?.status).toBe('passed');
    expect(report.dup.uniqueRatio).toBeLessThan(1);
    // 唯一词占比只是参考项（不计分）
    expect(item(report, 'unique-ratio')?.referenceOnly).toBe(true);
    expect(item(report, 'unique-ratio')?.weight).toBe(0);
  });

  it('完全相同句子（非术语）被识别', () => {
    const sentence = 'Our team reviews every drawing and publishes a detailed inspection report for each order.';
    const html = wrap('https://cnc.bozemetal.com/parts/', 'Parts', `<p>${sentence}</p><p>${sentence}</p><p>${sentence}</p>`);
    const report = auditPage({ html, url: 'https://cnc.bozemetal.com/parts/', targetKeywords: ['parts'] });
    expect(report.dup.exactSentences.length).toBeGreaterThanOrEqual(1);
    expect(report.dup.boilerplate.length).toBeGreaterThanOrEqual(1);
    expect(item(report, 'sentence-duplication')?.status).not.toBe('passed');
  });

  it('高度相似段落（字符 3-gram Dice ≥ 0.85）被识别', () => {
    const a = 'We machine titanium components to your drawing with full material traceability, inspection reports and packing lists for each shipment leaving our factory.';
    const b = 'We machine titanium components to your drawing with full material traceability, inspection reports and packing lists for each delivery leaving our factory.';
    const html = wrap('https://cnc.bozemetal.com/parts/', 'Parts', `<p>${a}</p><p>${b}</p>`);
    const report = auditPage({ html, url: 'https://cnc.bozemetal.com/parts/', targetKeywords: ['parts'] });
    expect(report.dup.similarPairs.length).toBeGreaterThanOrEqual(1);
    expect(item(report, 'paragraph-similarity')?.status).not.toBe('passed');
  });

  it('不同主题 / 不同页面类型得到不同的意图与页面类型判定', () => {
    const product = auditPage({
      html: wrap('https://cnc.bozemetal.com/products/grade-5-bolts/', 'Grade 5 Bolts', '<p>Custom titanium bolts, ASTM A193 B7, request a quote.</p>'),
      url: 'https://cnc.bozemetal.com/products/grade-5-bolts/',
      targetKeywords: ['grade 5 titanium bolts'],
    });
    const guide = auditPage({
      html: wrap('https://cnc.bozemetal.com/resources/how-to-choose-titanium/', 'How to choose titanium', '<p>How to choose titanium grades step by step. Grade 5 vs Grade 2 comparison.</p>'),
      url: 'https://cnc.bozemetal.com/resources/how-to-choose-titanium/',
      targetKeywords: ['how to choose titanium grade'],
    });
    expect(product.intent.pageType).toBe('product');
    expect(guide.intent.pageType).toBe('guide');
    expect(product.intent.intent).not.toBe(guide.intent.intent);
  });
});
