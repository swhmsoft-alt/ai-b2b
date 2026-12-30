import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { P0_CAPS, SCORING_VERSION, type Profile } from '../config/seo-rules.ts';

const itemOf = (report: ReturnType<typeof auditPage>, id: string) => {
  for (const m of report.modules) {
    const found = m.items.find((i) => i.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
};

const GOOD = `<html lang="en"><head>
  <title>Custom Titanium Parts | Precision CNC Machining</title>
  <link rel="canonical" href="https://cnc.bozemetal.com/parts/custom/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"https://cnc.bozemetal.com/#organization"},{"@type":"WebPage","url":"https://cnc.bozemetal.com/parts/custom/","publisher":{"@id":"https://cnc.bozemetal.com/#organization"}}]}</script>
</head><body><header><nav><a href="/">Home</a><a href="/parts/">Parts</a></nav></header><main>
  <h1>Custom Titanium Parts</h1>
  <p>We manufacture custom titanium parts to drawing, with Grade 5 and Ti-6Al-4V stock. Request a quote.</p>
  <h2>Materials and standards</h2>
  <p>ASTM B348, Ti-6Al-4V, ISO 9001 certified, full material traceability and inspection reports.</p>
  <h2>Machining capability</h2>
  <p>CNC machining, milling, turning, 5-axis and EDM for titanium components.</p>
  <table><tr><td>Specification: tolerance ±0.005 mm</td></tr></table>
  <form action="/rfq/"><button>Request a quote</button></form>
  <a href="mailto:sales@bozemetal.com">Email</a><a href="/products/grade-5/">grade 5</a>
  <img src="/a.webp" alt="custom titanium part" width="1200" height="800" />
  <p>Last updated: 2026-01-01. Written by our engineering team.</p>
</main></body></html>`;

describe('T16 评分系统（V2 需求九-F）', () => {
  it('7 模块权重合计 100；总分 = Σ(模块达成率 × 权重)', () => {
    const report = auditPage({ html: GOOD, url: 'https://cnc.bozemetal.com/parts/custom/', targetKeywords: ['custom titanium parts'] });
    expect(report.scoringVersion).toBe(SCORING_VERSION);
    expect(report.modules.map((m) => m.weight)).toEqual([15, 15, 25, 10, 10, 15, 10]);
    expect(report.modules.reduce((sum, m) => sum + m.weight, 0)).toBe(100);
    const manual = report.modules.reduce((sum, m) => sum + m.ratio * m.weight, 0);
    expect(Math.abs(report.rawScore - Math.round(manual * 10) / 10)).toBeLessThanOrEqual(0.15);
    expect(report.rawScore).toBeGreaterThan(80);
    expect(report.caps).toEqual([]); // 正常页面不触发封顶
  });

  it('N/A 项从有效分母中排除（未声明 hreflang 不扣分）', () => {
    const report = auditPage({ html: GOOD, url: 'https://cnc.bozemetal.com/parts/custom/', targetKeywords: ['custom titanium parts'] });
    const crawl = report.modules.find((m) => m.id === 'crawl-index');
    const hreflang = itemOf(report, 'hreflang');
    expect(hreflang?.status).toBe('na');
    // 分母 = 6+6+4（canonical/noindex/reachable），不含 hreflang 的 4
    expect(crawl?.maxScore).toBe(16);
    expect(hreflang?.score).toBe(0);
  });

  it('严重问题（noindex）触发 P0 封顶 60，且只有 P0 能封顶', () => {
    const htmlWithNoindex = GOOD.replace('</head>', '<meta name="robots" content="noindex" /></head>');
    const report = auditPage({ html: htmlWithNoindex, url: 'https://cnc.bozemetal.com/parts/custom/', targetKeywords: ['custom titanium parts'] });
    expect(itemOf(report, 'noindex')?.status).toBe('failed');
    expect(report.caps.map((c) => c.itemId)).toEqual(['noindex']);
    expect(report.finalScore).toBeLessThanOrEqual(60);
    // 封顶来源必须来自配置表（有明确依据）
    for (const cap of report.caps) {
      expect(P0_CAPS.some((rule) => rule.itemId === cap.itemId && rule.cap === cap.cap)).toBe(true);
      expect(cap.basis.length).toBeGreaterThan(5);
    }
  });

  it('普通建议（P2/P3）不触发封顶：缺失 hreflang / 标题过长 / 无 FAQ 时 caps 仍为空', () => {
    const longTitle = 'Custom Titanium Parts Manufacturing for Aerospace Automotive and Medical Industries';
    const html = `<html lang="en"><head><title>${longTitle}</title>
      <link rel="canonical" href="https://cnc.bozemetal.com/parts/custom/" /></head>
      <body><main><h1>Custom Titanium Parts</h1><p>short page</p></main></body></html>`;
    const report = auditPage({ html, url: 'https://cnc.bozemetal.com/parts/custom/', targetKeywords: ['custom titanium parts'] });
    expect(report.caps).toEqual([]);
    expect(itemOf(report, 'title-truncation')?.status).toBe('failed');
  });

  it('不同档位得到不同的词数判定与能力项期望', () => {
    const html = `<html lang="en"><head><title>Custom Titanium Parts</title></head><body><main><h1>Custom Titanium Parts</h1>
      <p>${'custom titanium parts machined to drawing with inspection. '.repeat(60)}</p></main></body></html>`;
    const profiles: Profile[] = ['b2b-product', 'guide', 'comparison'];
    const statuses = profiles.map((profile) => {
      const report = auditPage({ html, url: 'https://cnc.bozemetal.com/parts/custom/', profile, targetKeywords: ['custom titanium parts'] });
      return { profile, status: itemOf(report, 'wordcount')?.status, mandatory: report.intent.mandatory };
    });
    expect(statuses[0]!.status).toBe('passed'); // b2b-product 目标 250 词
    expect(statuses[1]!.status).not.toBe('passed'); // guide 目标 600 词
    expect(statuses.map((s) => s.profile)).toEqual(profiles);
  });

  it('新旧评分隔离：报告带 scoringVersion，且 V1 的密度/唯一词占比不再计分', () => {
    const report = auditPage({ html: GOOD, url: 'https://cnc.bozemetal.com/parts/custom/', targetKeywords: ['custom titanium parts'] });
    expect(report.scoringVersion).toBe('2.0');
    for (const id of ['density-board', 'unique-ratio', 'html-size', 'title-length', 'image-review', 'nav-bloat']) {
      const item = itemOf(report, id);
      expect(item?.referenceOnly, `${id} 应为参考项`).toBe(true);
      expect(item?.weight).toBe(0);
    }
    // 参考项不出现在"真实问题"里被当成必须修复
    expect(report.issues.mustFix.some((i) => i.id === 'density-board')).toBe(false);
  });
});
