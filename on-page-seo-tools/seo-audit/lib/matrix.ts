/**
 * lib/matrix.ts — 多页对比矩阵的纯逻辑（V2）
 * 14 指标行 + 1 展开行 = 固定 15 行；逐行独立标绿（并列全绿；失败列不参与）。
 */
import type { AuditReport } from './audit-engine.ts';

export interface MatrixColumn {
  label: string;
  url: string;
  report: AuditReport | null;
  errorCode?: string;
  errorMessage?: string;
}

export type RowKind = 'max' | 'min' | 'bool-true';

export interface MatrixRow {
  key: string;
  label: string;
  kind: RowKind;
  values: (number | boolean | null)[];
  display: string[];
}

const moduleOf = (report: AuditReport, id: string) => report.modules.find((m) => m.id === id);

const titleH1 = (report: AuditReport | null): number | null =>
  report === null ? null : (report.metrics.itemScores['title-keyword'] ?? 0) + (report.metrics.itemScores['h1-keyword'] ?? 0);

const altRate = (report: AuditReport | null): number | null =>
  report === null || report.images.content === 0 ? null : report.images.contentCompliant / report.images.content;

const dimRate = (report: AuditReport | null): number | null =>
  report === null || report.images.total === 0 ? null : report.images.dimCovered / report.images.total;

export function buildMatrixRows(columns: readonly MatrixColumn[]): MatrixRow[] {
  return [
    {
      key: 'total',
      label: '总分（V2）',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.finalScore)),
      display: columns.map((c) => (c.report === null ? '读取失败' : `${c.report.finalScore}${c.report.caps.length > 0 ? ' ⚠封顶' : ''}`)),
    },
    {
      key: 'intent',
      label: '意图能力覆盖',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.intent.coverageRatio)),
      display: columns.map((c) => (c.report === null ? '—' : `${(c.report.intent.coverageRatio * 100).toFixed(0)}%（${c.report.intent.covered}/${c.report.intent.mandatory}）`)),
    },
    {
      key: 'brand',
      label: '品牌词状态',
      kind: 'bool-true',
      values: columns.map(() => null),
      display: columns.map((c) => (c.report === null ? '—' : c.report.brand.label)),
    },
    {
      key: 'titleH1',
      label: 'Title/H1 覆盖',
      kind: 'max',
      values: columns.map((c) => titleH1(c.report)),
      display: columns.map((c) => (c.report === null ? '—' : `${(titleH1(c.report) ?? 0).toFixed(1)} / 16`)),
    },
    {
      key: 'placement',
      label: '目标词位置',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.keyword.placementSlots)),
      display: columns.map((c) => (c.report === null ? '—' : `${c.report.keyword.placementSlots}/4 处`)),
    },
    {
      key: 'words',
      label: '词数',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.wordCount)),
      display: columns.map((c) => (c.report === null ? '—' : String(c.report.wordCount))),
    },
    {
      key: 'demand',
      label: '内链与承接',
      kind: 'max',
      values: columns.map((c) => {
        const m = c.report === null ? undefined : moduleOf(c.report, 'links-demand');
        return m === undefined || m.maxScore === 0 ? null : m.score / m.maxScore;
      }),
      display: columns.map((c) => {
        const m = c.report === null ? undefined : moduleOf(c.report, 'links-demand');
        return m === undefined ? '—' : `${m.score.toFixed(1)} / ${m.maxScore.toFixed(0)}`;
      }),
    },
    {
      key: 'canonical',
      label: 'canonical',
      kind: 'bool-true',
      values: columns.map((c) => (c.report === null ? null : c.report.meta.canonical !== undefined)),
      display: columns.map((c) => (c.report === null ? '—' : c.report.meta.canonical === undefined ? '缺失' : '存在')),
    },
    {
      key: 'noindex',
      label: 'noindex',
      kind: 'bool-true',
      values: columns.map((c) => (c.report === null ? null : c.report.meta.noindex === false)),
      display: columns.map((c) => (c.report === null ? '—' : c.report.meta.noindex ? '有' : '无')),
    },
    {
      key: 'hreflang',
      label: 'hreflang',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.meta.hreflang.length)),
      display: columns.map((c) => {
        if (c.report === null) return '—';
        const list = c.report.meta.hreflang;
        return list.length === 0 ? '未声明' : `${list.length} 个`;
      }),
    },
    {
      key: 'alt',
      label: '内容图 ALT 合规率',
      kind: 'max',
      values: columns.map((c) => altRate(c.report)),
      display: columns.map((c) => {
        const rate = altRate(c.report);
        return rate === null ? '—' : `${(rate * 100).toFixed(0)}%`;
      }),
    },
    {
      key: 'dim',
      label: '图片尺寸约束',
      kind: 'max',
      values: columns.map((c) => dimRate(c.report)),
      display: columns.map((c) => {
        const rate = dimRate(c.report);
        return rate === null ? '—' : `${(rate * 100).toFixed(0)}%`;
      }),
    },
    {
      key: 'bodyLinks',
      label: '正文内链数',
      kind: 'max',
      values: columns.map((c) => (c.report === null ? null : c.report.linkStats.bodyUnique)),
      display: columns.map((c) => (c.report === null ? '—' : `${c.report.linkStats.bodyUnique}（导航+页脚 ${c.report.linkStats.nav + c.report.linkStats.footer} 不计）`)),
    },
    {
      key: 'bytes',
      label: 'HTML 体积',
      kind: 'min',
      values: columns.map((c) => (c.report === null ? null : c.report.meta.htmlBytes)),
      display: columns.map((c) => (c.report === null ? '—' : `${(c.report.meta.htmlBytes / 1024).toFixed(1)} KB`)),
    },
  ];
}

/** 逐指标独立判定最优（并列全绿；失败列 / null 不参与） */
export function greenFlags(row: MatrixRow): boolean[] {
  const flags: boolean[] = row.values.map(() => false);
  if (row.kind === 'bool-true') {
    row.values.forEach((value, index) => {
      if (value === true) flags[index] = true;
    });
    return flags;
  }
  const numeric = row.values.filter((value): value is number => typeof value === 'number');
  if (numeric.length === 0) return flags;
  const best = row.kind === 'max' ? Math.max(...numeric) : Math.min(...numeric);
  row.values.forEach((value, index) => {
    if (typeof value === 'number' && value === best) flags[index] = true;
  });
  return flags;
}

/** 固定 15 行（14 指标行 + 1 展开行） */
export const MATRIX_TOTAL_ROWS = 15;
export const MATRIX_METRIC_KEYS = [
  'total', 'intent', 'brand', 'titleH1', 'placement', 'words', 'demand',
  'canonical', 'noindex', 'hreflang', 'alt', 'dim', 'bodyLinks', 'bytes',
] as const;
