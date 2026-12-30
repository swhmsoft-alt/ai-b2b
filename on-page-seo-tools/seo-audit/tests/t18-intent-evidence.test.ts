import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';

const URL = 'https://cnc.bozemetal.com/products/custom-titanium-parts/';

const html = (body: string): string =>
  `<html lang="en"><head><title>Custom Titanium Parts</title></head><body><main><h1>Custom Titanium Parts</h1>${body}</main></body></html>`;

describe('T18 搜索意图证据质量（V2 校准）', () => {
  it('每个能力项的证据来自不同原文单元，并带来源位置与证据类型', () => {
    const report = auditPage({
      html: html(`
        <p>We are a custom manufacturer producing OEM titanium components to drawing for industrial customers worldwide.</p>
        <p>Material range includes Grade 5 (Ti-6Al-4V) and Grade 2 per ASTM B348, with full material certificates.</p>
        <p>Machining covers CNC milling, turning and 5-axis work, plus EDM for detailed features.</p>
        <p>Typical parts include flanges, brackets and fasteners for aerospace and medical programs.</p>
        <p>Send your 2D drawing or STEP file for DFM review within two business days.</p>
        <p>Quality control includes CMM inspection reports and full traceability for every batch.</p>
        <p>Request a quote by email or through our RFQ form.</p>
      `),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const covered = report.intent.capabilities.filter((c) => c.state === 'covered');
    expect(covered.length).toBeGreaterThanOrEqual(5);
    // 来源位置必须各不相同（同一段文本不得无条件支撑多个能力项）
    const sources = covered.map((c) => c.source);
    expect(new Set(sources).size).toBe(sources.length);
    for (const cap of covered) {
      expect(cap.evidenceType).toBe('explicit');
      expect(cap.source).toMatch(/^(段落|列表项|表格单元) #\d+$/);
      expect(cap.evidence ?? '').not.toBe('');
    }
  });

  it('仅在标题出现关键词 → 只算弱证据（indirect），不判"有证据"', () => {
    const report = auditPage({
      html: html(`
        <h2>Material grades we machine</h2>
        <p>We serve customers with parts for many industries and applications.</p>
      `),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const material = report.intent.capabilities.find((c) => c.id === 'cap-material');
    if (material !== undefined && material.state !== 'missing') {
      expect(material.state).toBe('weak');
      expect(material.evidenceType).toBe('indirect');
    } else {
      expect(material?.state ?? 'missing').toBe('missing');
    }
  });

  it('材料能力必须有具体牌号/标准，只写 "titanium" 不算覆盖', () => {
    const generic = auditPage({
      html: html(`<p>We work with titanium and other metals for many customers around the world every day.</p>`),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const material = generic.intent.capabilities.find((c) => c.id === 'cap-material');
    expect(material?.state).not.toBe('covered');

    const specific = auditPage({
      html: html(`<p>Our stock includes Grade 5 (Ti-6Al-4V) and Grade 2 titanium per ASTM B348 for production parts.</p>`),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const specificMaterial = specific.intent.capabilities.find((c) => c.id === 'cap-material');
    expect(specificMaterial?.state).toBe('covered');
    expect(specificMaterial?.evidence).toContain('Grade 5');
  });

  it('同一段文本被复用时必须命中 ≥2 个不同关键词，否则只记弱证据', () => {
    // 只有一段正文，同时含 supply（custom manufactur…）与 contact（request a quote）各 1 个命中
    const report = auditPage({
      html: html(`<p>We are a custom manufacturer of metal parts and you can request a quote at any time.</p>`),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const states = report.intent.capabilities
      .filter((c) => c.id === 'cap-supply' || c.id === 'cap-contact')
      .map((c) => c.state);
    // 两项不可能同时都是"有证据"（同一段只有一个单元）
    expect(states.filter((s) => s === 'covered').length).toBeLessThanOrEqual(1);
  });

  it('external 能力项恒为"无法确认"，不计入覆盖率分母', () => {
    const report = auditPage({
      html: html(`<p>${'custom titanium parts to drawing. '.repeat(40)}</p>`),
      url: URL,
      targetKeywords: ['custom titanium parts'],
    });
    const external = report.intent.capabilities.find((c) => c.id === 'cap-factory-audit');
    expect(external?.state).toBe('unknown');
    expect(external?.external).toBe(true);
    expect(report.intent.unknown).toBeGreaterThanOrEqual(1);
    expect(report.intent.mandatory).toBeGreaterThan(0);
    // 覆盖率只由 covered + weak*0.5 / mandatory 决定
    const expected = (report.intent.covered + report.intent.weak * 0.5) / report.intent.mandatory;
    expect(Math.abs(report.intent.coverageRatio - Math.round(Math.min(1, expected) * 1000) / 1000)).toBeLessThan(0.002);
  });
});
