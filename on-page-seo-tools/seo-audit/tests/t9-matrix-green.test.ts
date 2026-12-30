import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';
import { MATRIX_TOTAL_ROWS, buildMatrixRows, greenFlags, type MatrixColumn } from '../lib/matrix.ts';

const SHORT = `<html lang="en"><head><title>Short</title></head><body><main><h1>Short</h1><p>short page</p></main></body></html>`;

const LONG = `<html lang="en"><head><title>Grade 5 Titanium Long Page Title Here</title>
<link rel="canonical" href="https://cnc.bozemetal.com/long/" />
<link rel="alternate" hreflang="en" href="https://cnc.bozemetal.com/long/" />
</head><body><main>
<h1>Grade 5 Titanium</h1>
<p>${'grade 5 titanium alloy specification tolerance for cnc machining. '.repeat(40)}</p>
<img src="/x.webp" alt="grade 5 titanium rod" width="1200" height="800" />
<table><tr><td>±0.005 mm</td></tr></table>
<form action="/rfq/"><button>Request a quote</button></form>
<a href="mailto:sales@bozemetal.com">mail</a><a href="/rfq/">rfq</a>
</main></body></html>`;

const reportShort = auditPage({ html: SHORT, url: 'https://cnc.bozemetal.com/short/', targetKeywords: ['grade 5 titanium'] });
const reportLong = auditPage({ html: LONG, url: 'https://cnc.bozemetal.com/long/', targetKeywords: ['grade 5 titanium'] });

const columns: MatrixColumn[] = [
  { label: 'short', url: 'https://cnc.bozemetal.com/short/', report: reportShort },
  { label: 'long', url: 'https://cnc.bozemetal.com/long/', report: reportLong },
  { label: 'broken', url: 'https://cnc.bozemetal.com/broken/', report: null, errorCode: 'HTTP_STATUS', errorMessage: 'HTTP 404' },
];

describe('T9 多页矩阵标绿（SPEC §9）', () => {
  const rows = buildMatrixRows(columns);

  it('固定 15 行：14 个指标行 + 1 个展开行；顺序固定', () => {
    expect(rows.length).toBe(MATRIX_TOTAL_ROWS - 1);
    expect(MATRIX_TOTAL_ROWS).toBe(15);
    expect(rows.map((r) => r.key)).toEqual([
      'total',
      'intent',
      'brand',
      'titleH1',
      'placement',
      'words',
      'demand',
      'canonical',
      'noindex',
      'hreflang',
      'alt',
      'dim',
      'bodyLinks',
      'bytes',
    ]);
  });

  it('正向指标取最大标绿（词数 / 总分）', () => {
    const words = rows.find((r) => r.key === 'words');
    expect(words).toBeDefined();
    if (words === undefined) return;
    const flags = greenFlags(words);
    expect(words.values[1]).toBeGreaterThan(words.values[0] as number);
    expect(flags).toEqual([false, true, false]); // 只有 long 列标绿
  });

  it('负向指标取最小标绿（HTML 体积 / Alt 缺失数）', () => {
    const bytes = rows.find((r) => r.key === 'bytes');
    if (bytes === undefined) return;
    const flags = greenFlags(bytes);
    const values = bytes.values.map((v) => (typeof v === 'number' ? v : Number.POSITIVE_INFINITY));
    const min = Math.min(...values);
    values.forEach((value, index) => {
      expect(flags[index]).toBe(value === min && Number.isFinite(value));
    });
  });

  it('并列最优全部标绿（不得只标第一列）', () => {
    const tieRow = {
      key: 'tie',
      label: 'tie',
      kind: 'min' as const,
      values: [3, 3, 5],
      display: ['3', '3', '5'],
    };
    expect(greenFlags(tieRow)).toEqual([true, true, false]);
  });

  it('读取失败列不参与标绿（任何指标行都不标绿）', () => {
    for (const row of rows) {
      const flags = greenFlags(row);
      expect(flags[2], `${row.key} 的失败列不应标绿`).toBe(false);
    }
  });

  it('布尔型指标：满足者标绿（canonical 存在 / noindex=无）', () => {
    const canonical = rows.find((r) => r.key === 'canonical');
    if (canonical === undefined) return;
    expect(greenFlags(canonical)).toEqual([false, true, false]); // short 无 canonical，long 有
    const noindex = rows.find((r) => r.key === 'noindex');
    if (noindex === undefined) return;
    expect(greenFlags(noindex)[1]).toBe(true);
  });

  it('品牌词行不参与标绿（无数值指标）', () => {
    const brand = rows.find((r) => r.key === 'brand');
    if (brand === undefined) return;
    expect(greenFlags(brand)).toEqual([false, false, false]);
  });
});
