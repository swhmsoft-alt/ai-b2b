import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { auditPage } from '../lib/audit-engine.ts';

const HTML = `<html lang="en"><head>
  <title>Grade 5 Titanium CNC Parts | Boze</title>
  <link rel="canonical" href="https://cnc.bozemetal.com/materials/grade-5/" />
  <link rel="alternate" hreflang="en" href="https://cnc.bozemetal.com/materials/grade-5/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"BreadcrumbList"},{"@type":"Service"}]}</script>
</head><body>
  <header><nav><a href="/">Home</a></nav></header>
  <main>
    <h1>Grade 5 Titanium Parts</h1>
    <p>Grade 5 titanium is Ti-6Al-4V, supplied to ASTM B348. Request a quote.</p>
    <h2>Specification</h2>
    <table><tr><td>Tolerance ±0.005 mm</td></tr></table>
    <img src="/a.webp" alt="grade 5 titanium bar" width="1200" height="800" />
    <img src="/b.webp" alt="cnc machining" width="800" height="600" loading="lazy" />
    <form action="/rfq/"><input name="email" /><button>Request a quote</button></form>
    <a href="mailto:sales@bozemetal.com">mail</a>
    <a href="/products/grade-5/">grade 5</a><a href="/rfq/">rfq</a><a href="/materials/">materials</a>
  </main>
  <footer>footer</footer>
</body></html>`;

const URL = 'https://cnc.bozemetal.com/materials/grade-5/';

describe('T8 引擎纯度与可复现（SPEC §2.3）', () => {
  it('同输入两次调用结果深度相等', () => {
    const input = {
      html: HTML,
      url: URL,
      profile: 'b2b-product' as const,
      targetKeywords: ['grade 5 titanium', 'ti-6al-4v'],
      siteId: 'cnc',
      brandTerms: ['boze'],
    };
    const first = auditPage(input);
    const second = auditPage(input);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('报告不含时间戳 / 随机字段', () => {
    const report = auditPage({ html: HTML, url: URL, targetKeywords: ['grade 5 titanium'] });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/); // ISO 时间戳
    expect(Object.keys(report)).not.toContain('generatedAt');
    expect(Object.keys(report)).not.toContain('timestamp');
  });

  it('引擎源码不依赖 env / fs / 网络 / 时间 / 随机（只允许注释里提及）', () => {
    // size-profile.ts 需要 node:zlib 做 gzip/brotli 估算，属工具层，不在纯度扫描范围内
    // brand.ts 的 TTL 缓存层需要时间戳（Date.now 默认参数），不在引擎纯度扫描范围内
    const pureFiles = ['audit-engine.ts', 'tokenize.ts', 'doc-model.ts', 'scoring.ts', 'schema-audit.ts', 'intent.ts', 'demand.ts', 'matrix.ts'];
    for (const file of pureFiles) {
      const source = readFileSync(resolve(process.cwd(), 'lib', file), 'utf8');
      const code = source
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('*') && !line.startsWith('//') && !line.startsWith('/*'))
        .join('\n');
      for (const forbidden of ['process.env', 'Date.now', 'new Date', 'Math.random', 'node:fs', 'node:http', 'node:zlib', 'fetch(', 'Astro']) {
        expect(code.includes(forbidden), `${file} 不应含 ${forbidden}`).toBe(false);
      }
    }
  });

  it('引擎只接收 HTML 字符串 + URL + 规则即可跑通（不传 profile / 关键词也能出报告）', () => {
    const report = auditPage({ html: HTML, url: URL });
    expect(report.profile).toBe('b2b-product'); // 默认档位
    expect(report.modules.length).toBe(7);
    expect(Number.isFinite(report.finalScore)).toBe(true);
    expect(report.wordCount).toBeGreaterThan(0);
  });

  it('正文词数口径固定（同一分词器）：去脚本/导航/页脚后计数', () => {
    const withNavFooter = auditPage({ html: HTML, url: URL });
    const withoutNavFooter = auditPage({
      html: HTML.replace(/<header>[\s\S]*?<\/header>/, '').replace(/<footer>[\s\S]*?<\/footer>/, ''),
      url: URL,
    });
    // header(nav) 与 footer 本就被剔除 → 词数不变
    expect(withoutNavFooter.wordCount).toBe(withNavFooter.wordCount);
  });
});
