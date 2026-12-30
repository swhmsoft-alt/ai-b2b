import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { buildDoc } from '../lib/doc-model.ts';
import { auditSchema } from '../lib/schema-audit.ts';

const URL = 'https://cnc.bozemetal.com/parts/';

const ld = (obj: unknown): string => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;

const page = (body: string): string => `<html lang="en"><head><title>Parts</title></head><body><main><h1>Parts</h1>${body}</main></body></html>`;

const item = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

describe('T13 Schema 质量检测（V2 需求九-C）', () => {
  it('合法 JSON-LD：语法 / @context / 实体关系均通过', () => {
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://cnc.bozemetal.com/#organization', name: 'Boze' },
        { '@type': 'WebPage', '@id': `${URL}#webpage`, url: URL, publisher: { '@id': 'https://cnc.bozemetal.com/#organization' } },
        { '@type': 'Service', provider: { '@id': 'https://cnc.bozemetal.com/#organization' } },
        { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', item: URL }] },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.syntaxOk).toBe(true);
    expect(audit.invalidContexts).toEqual([]);
    expect(audit.duplicateOrganizations).toBe(false);
    expect(audit.missingLinks).toEqual([]);
    expect(audit.breadcrumbMatchesUrl).toBe(true);
    const report = auditPage({ html, url: URL, targetKeywords: ['parts'] });
    expect(item(report, 'jsonld-syntax')?.status).toBe('passed');
    expect(item(report, 'jsonld-entities')?.status).toBe('passed');
  });

  it('非法 JSON → 语法失败并触发 P0 封顶（85）', () => {
    const html = page('<script type="application/ld+json">{ not valid json </script>');
    const report = auditPage({ html, url: URL, targetKeywords: ['parts'] });
    expect(item(report, 'jsonld-syntax')?.status).toBe('failed');
    expect(report.caps.some((c) => c.itemId === 'jsonld-syntax' && c.cap === 85)).toBe(true);
    expect(report.finalScore).toBeLessThanOrEqual(85);
  });

  it('两个不同 @id 的 Organization 声明：不判重复，标「需人工确认」', () => {
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://www.bozemetal.com/#organization', name: 'Baoji Boze Metal Products Co., Ltd.' },
        { '@type': 'Organization', '@id': 'https://cnc.bozemetal.com/#manufacturing-center', name: 'Boze Titanium Manufacturing Center' },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.duplicateOrganizations).toBe(false);
    expect(audit.organizationFinding).toBe('multiple-entities-unknown');
    const finding = audit.findings.find((f) => f.id === 'organization-entities-review');
    expect(finding?.level).toBe('review');
    expect(finding?.message).toContain('需人工确认');
    // 不产生"必须修复"级别的重复警告
    expect(audit.findings.some((f) => f.id === 'duplicate-organization')).toBe(false);
  });

  it('同一 @id 被声明两次 → 真正的重复声明', () => {
    const orgId = 'https://cnc.bozemetal.com/#organization';
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': orgId, name: 'Boze' },
        { '@type': 'Organization', '@id': orgId, name: 'Boze' },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.duplicateOrganizations).toBe(true);
    expect(audit.organizationFinding).toBe('duplicate-declaration');
    expect(audit.findings.some((f) => f.id === 'duplicate-organization')).toBe(true);
  });

  it('带 parentOrganization 关系的两个组织 → 合法实体层级，不判重复也不需复核', () => {
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://www.bozemetal.com/#organization', name: 'Baoji Boze Metal Products Co., Ltd.' },
        {
          '@type': 'Organization',
          '@id': 'https://cnc.bozemetal.com/#manufacturing-center',
          name: 'Boze Titanium Manufacturing Center',
          parentOrganization: { '@id': 'https://www.bozemetal.com/#organization' },
        },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.duplicateOrganizations).toBe(false);
    expect(audit.organizationFinding).toBe('multiple-entities-related');
    expect(audit.organizationRelations.length).toBeGreaterThan(0);
    expect(audit.findings.some((f) => f.id === 'organization-related-entities' && f.level === 'ok')).toBe(true);
  });

  it('区分「声明」与「引用」：publisher/provider 里的 @id 引用不计入声明数', () => {
    const orgId = 'https://cnc.bozemetal.com/#organization';
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': orgId, name: 'Boze' },
        { '@type': 'WebPage', url: URL, publisher: { '@type': 'Organization', '@id': orgId } },
        { '@type': 'Service', provider: { '@id': orgId } },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.organizationDeclarations).toBe(1);
    expect(audit.organizationReferences).toBe(2);
    expect(audit.organizationFinding).toBe('single');
    expect(audit.duplicateOrganizations).toBe(false);
  });

  it('断裂 @id 引用与实体引用不匹配被识别', () => {
    const html = page(ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://cnc.bozemetal.com/#organization' },
        { '@type': 'WebPage', url: URL, publisher: { '@id': 'https://cnc.bozemetal.com/#other-org' } },
        { '@type': 'Service', provider: { '@id': '#missing-org' } },
      ],
    }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.brokenRefs).toContain('#missing-org');
    expect(audit.missingLinks.length).toBeGreaterThanOrEqual(1);
  });

  it('不必要的 Schema 类型（Product 无可见价格/库存）被识别', () => {
    const html = page(ld({ '@context': 'https://schema.org', '@type': 'Product', name: 'Titanium part' }));
    const audit = auditSchema(buildDoc(html, URL), URL);
    expect(audit.unconsumedTypes).toContain('Product');
    expect(audit.findings.some((f) => f.id === 'unnecessary-types')).toBe(true);
  });

  it('FAQPage 与可见 FAQ 不一致被识别', () => {
    const html = page(ld({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [{ '@type': 'Question', name: 'Q1' }, { '@type': 'Question', name: 'Q2' }, { '@type': 'Question', name: 'Q3' }],
    }));
    const report = auditPage({ html, url: URL, targetKeywords: ['parts'] });
    expect(report.schema.faqParity).toBe('mismatch');
    expect(item(report, 'faq-parity')?.status).toBe('failed');

    const withVisible = page(
      `${ld({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: [
          { '@type': 'Question', name: 'Q1', acceptedAnswer: { '@type': 'Answer', text: 'A1' } },
          { '@type': 'Question', name: 'Q2', acceptedAnswer: { '@type': 'Answer', text: 'A2' } },
        ],
      })}
       <details><summary>Q1</summary><p>A1</p></details><details><summary>Q2</summary><p>A2</p></details>`,
    );
    const ok = auditPage({ html: withVisible, url: URL, targetKeywords: ['parts'] });
    expect(ok.schema.faqParity).toBe('ok');
    expect(ok.schema.faqDetail.matched).toHaveLength(2);
  });

  it('FAQ 逐条：页面多出 1 条可见 FAQ 不判错；答案内容不一致才判错', () => {
    const faqLd = (answer: string): string =>
      ld({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: [
          { '@type': 'Question', name: 'Q1', acceptedAnswer: { '@type': 'Answer', text: answer } },
          { '@type': 'Question', name: 'Q2', acceptedAnswer: { '@type': 'Answer', text: 'A2' } },
        ],
      });
    const visible = `<details><summary>Q1</summary><p>A1</p></details><details><summary>Q2</summary><p>A2</p></details><details><summary>Q3</summary><p>A3</p></details>`;

    const extra = auditPage({ html: page(faqLd('A1') + visible), url: URL, targetKeywords: ['parts'] });
    expect(extra.schema.faqParity).toBe('ok');
    expect(extra.schema.faqDetail.visibleOnly).toEqual(['Q3']);

    const wrongAnswer = auditPage({
      html: page(faqLd('Completely different answer text about shipping policies') + visible),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(wrongAnswer.schema.faqParity).toBe('mismatch');
    expect(wrongAnswer.schema.faqDetail.answerMismatch.length).toBe(1);

    const schemaOnly = auditPage({
      html: page(
        ld({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: [{ '@type': 'Question', name: 'Question never shown on page', acceptedAnswer: { '@type': 'Answer', text: 'x' } }],
        }) + visible,
      ),
      url: URL,
      targetKeywords: ['parts'],
    });
    expect(schemaOnly.schema.faqParity).toBe('mismatch');
    expect(schemaOnly.schema.faqDetail.schemaOnly).toEqual(['Question never shown on page']);
  });

  it('不强制要求任何页面都有 Organization / Service / FAQPage（无 JSON-LD 时相关项为 N/A 或警告，不扣死分）', () => {
    const report = auditPage({ html: page('<p>plain page</p>'), url: URL, targetKeywords: ['parts'] });
    expect(item(report, 'jsonld-entities')?.status).toBe('na');
    expect(item(report, 'jsonld-syntax')?.status).toBe('warning');
    expect(report.caps).toEqual([]); // 没有 JSON-LD 不触发 P0 封顶
  });
});
