/**
 * /on-page-seo-tools/ · 查询扇出（Query Fan-Out）与信息缺口检测
 *
 * 纯规则 + Google 联想词（公开接口，零 API Key、零付费模型）。
 * - 5 维商业意图矩阵（Specs / Comparison / Watchouts / Commercial / Proof）× 2 = 10 条子查询，模板拼主词，不写死任何行业；
 * - Google Suggest 公开接口取 ≤5 条不重复长尾（1500ms 超时，失败静默降级）；
 * - 证据判定为确定性规则：covered / weak / missing，严重度按表单档位修正；
 * - 本模块结果**不进评分**（仅诊断展示），联想词单列（不计入 5 维概览与汇总统计）。
 */
import type { Profile } from '../../../on-page-seo-tools/seo-audit/config/seo-rules.ts';

export type DimensionId = 'specs' | 'comparison' | 'watchouts' | 'commercial' | 'proof' | 'suggest';
export type FanoutStatus = 'covered' | 'weak' | 'missing';
export type Severity = 'high' | 'medium' | 'low';

export interface FanoutPageInput {
  title: string;
  headings: readonly { level: number; text: string }[];
  tableText: string;
  bodyText: string;
  jsonLdTypes: readonly string[];
}

export interface FanoutInput {
  page: FanoutPageInput;
  keywords: readonly string[];
  profile: Profile;
}

export interface FanoutItem {
  id: string;
  dimension: DimensionId;
  dimensionLabel: string;
  query: string;
  /** 剥离主关键词后的「差异化尾词」，页面匹配与硬证据校验以它为准 */
  tail: string;
  status: FanoutStatus;
  severity: Severity;
  baseSeverity: Severity;
  matchedWhere: string[];
  matchedTerms: string[];
  note: string;
  advice: string;
  isSuggest: boolean;
}

export interface FanoutDimensionStat {
  id: DimensionId;
  label: string;
  total: number;
  covered: number;
  weak: number;
  missing: number;
}

export interface FanoutResult {
  mainKeyword: string;
  profile: Profile;
  degraded: boolean;
  degradedNote: string;
  /** 只统计 5 维矩阵的 10 条子查询 */
  summary: { total: number; covered: number; weak: number; missing: number };
  dimensions: FanoutDimensionStat[];
  /** 矩阵 10 条 + 联想词 ≤5 条，已按「缺失 → 薄弱 → 已覆盖」与严重度排序 */
  items: FanoutItem[];
  /** 联想词单列（判证据、进明细与 Markdown，但不计入 summary 与 5 维概览） */
  suggest: FanoutItem[];
}

interface DimensionDef {
  id: DimensionId;
  label: string;
  templates: readonly string[];
  concepts: readonly string[];
  baseSeverity: Severity;
  advice: string;
}

/** 通用 5 维商业意图矩阵（不含任何行业专有名词） */
const DIMENSIONS: readonly DimensionDef[] = [
  {
    id: 'specs',
    label: 'Specs 规格参数',
    templates: ['{kw} specifications', '{kw} dimensions and tolerance'],
    concepts: ['specification', 'spec sheet', 'dimension', 'tolerance', 'size range', 'diameter', 'thickness', 'grade', 'parameter', 'size'],
    baseSeverity: 'high',
    advice: '用参数表或独立 H2/H3 承接该查询，并给出可核对的量化数值（带单位）或标准代号。',
  },
  {
    id: 'comparison',
    label: 'Comparison 选型对比',
    templates: ['{kw} vs alternatives', '{kw} comparison'],
    concepts: ['vs', 'versus', 'compar', 'alternative', 'difference', 'compare'],
    baseSeverity: 'medium',
    advice: '提供对比表或独立对比小节，明确与替代方案的差异维度（含数值/条件）。',
  },
  {
    id: 'watchouts',
    label: 'Watchouts 风险与边界',
    templates: ['{kw} limitations', '{kw} common problems'],
    concepts: ['limitation', 'risk', 'warning', 'caution', 'not suitable', 'problem', 'failure', 'drawback', 'restriction'],
    baseSeverity: 'medium',
    advice: '显式写出适用边界与风险（不适用场景、常见失效模式），避免只写卖点。',
  },
  {
    id: 'commercial',
    label: 'Commercial 交付与报价条件',
    templates: ['{kw} MOQ and lead time', '{kw} price and quote'],
    concepts: ['moq', 'minimum order', 'lead time', 'price', 'pricing', 'quote', 'quotation', 'payment', 'incoterm', 'delivery', 'freight'],
    baseSeverity: 'high',
    advice: '写明起订量、交期、报价口径与交付条件（可用表格或报价流程说明）。',
  },
  {
    id: 'proof',
    label: 'Proof 认证与质检依据',
    templates: ['{kw} certifications and standards', '{kw} quality inspection report'],
    concepts: ['certificat', 'test report', 'inspection', 'quality control', 'quality', 'standard', 'astm', 'ams', 'iso'],
    baseSeverity: 'high',
    advice: '补充认证/标准代号与质检依据（检测报告、检验流程、可追溯记录）。',
  },
];

const SUGGEST_DIMENSION: DimensionDef = {
  id: 'suggest',
  label: 'Google 联想拓展',
  templates: [],
  concepts: [],
  baseSeverity: 'low',
  advice: '按该长尾词的差异化尾词补充段落或独立小节（给出数字、条件或清单）。',
};

const DIMENSION_LABEL: Record<DimensionId, string> = {
  specs: 'Specs 规格参数',
  comparison: 'Comparison 选型对比',
  watchouts: 'Watchouts 风险与边界',
  commercial: 'Commercial 交付与报价条件',
  proof: 'Proof 认证与质检依据',
  suggest: 'Google 联想拓展',
};

/** 档位修正：只改严重度（排序与标签），不改判定、不进评分 */
const SEVERITY_BY_PROFILE: Record<Profile, Partial<Record<DimensionId, Severity>>> = {
  'b2b-product': {},
  guide: { commercial: 'low', comparison: 'low' },
  comparison: { specs: 'high', comparison: 'high', commercial: 'low', proof: 'medium', watchouts: 'medium' },
};

const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<FanoutStatus, number> = { missing: 0, weak: 1, covered: 2 };

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'vs', 'versus', 'best', 'top', 'what', 'is', 'are', 'how',
  'to', 'of', 'in', 'on', 'a', 'an', 'by', 'or', 'your', 'you', 'my', 'can', 'do', 'does', 'which',
  'why', 'when', 'where', 'it', 'its', 'near', 'me', 'price', 'buy', 'use', 'using', 'about',
]);

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 剥离主关键词 → 差异化尾词（小写、去标点、压缩空白） */
export function stripMainKeyword(query: string, mainKeyword: string): string {
  const kw = mainKeyword.trim().toLowerCase();
  let tail = query.trim();
  if (kw !== '') tail = tail.replace(new RegExp(escapeRegExp(kw), 'ig'), ' ');
  return tail
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const conceptsInText = (text: string, concepts: readonly string[]): string[] =>
  concepts.filter((concept) => text.includes(concept.toLowerCase()));

/** 尾词拆词（去停用词、去重、长度 ≥3，最多 3 个） */
function tailTokens(tail: string): string[] {
  const out: string[] = [];
  for (const raw of tail.split(/[\s-]+/)) {
    const token = raw.trim();
    if (token.length < 3 || STOPWORDS.has(token) || out.includes(token)) continue;
    out.push(token);
    if (out.length >= 3) break;
  }
  return out;
}

interface EvidenceUnit {
  where: 'title' | 'heading' | 'table' | 'body';
  level?: number;
  text: string;
}

interface EvidenceContext {
  units: EvidenceUnit[];
}

/** 正文按句切分（含换行）；表格按行切分（tableText 每行一条） */
function splitUnits(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?。！？;；])\s+/)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk !== '');
}

function buildEvidenceContext(page: FanoutPageInput): EvidenceContext {
  const units: EvidenceUnit[] = [];
  if (page.title.trim() !== '') units.push({ where: 'title', text: page.title.toLowerCase() });
  for (const heading of page.headings) {
    if (heading.text.trim() !== '') {
      units.push({ where: 'heading', level: heading.level, text: heading.text.toLowerCase() });
    }
  }
  for (const row of page.tableText.split(/\n+/)) {
    const text = row.trim().toLowerCase();
    if (text !== '') units.push({ where: 'table', text });
  }
  for (const sentence of splitUnits(page.bodyText)) {
    units.push({ where: 'body', text: sentence.toLowerCase() });
  }
  return { units };
}

/** 量化数字 + 单位 */
const QUANT_RE = /\d+(?:[.,]\d+)?\s?(?:mm|cm|m|in|inch|kg|g|lb|lbs|%|°|deg|mpa|psi|μm|um|pcs|sets?|days?|weeks?|hours?|months?)\b/i;
/** 标准代号 */
const STANDARD_RE = /\b(?:astm|iso|ams|uns|din|ansi|asme|sae|mil|jis|rohs|reach|gb\/t)\b/i;

export interface FanoutEvaluation {
  status: FanoutStatus;
  matchedWhere: string[];
  matchedTerms: string[];
  note: string;
}

const WHERE_LABEL: Record<string, string> = { title: 'title', heading: '小标题', table: '表格', body: '正文' };

/** 确定性证据判定：covered / weak / missing（硬证据只在「命中的同一内容单元」内检查） */
function evaluateEvidence(ctx: EvidenceContext, terms: readonly string[], jsonLdTypes: readonly string[]): FanoutEvaluation {
  const applicable = terms.map((t) => t.trim().toLowerCase()).filter((t) => t !== '');
  const hitUnits = ctx.units.filter((unit) => applicable.some((term) => unit.text.includes(term)));
  if (hitUnits.length === 0) {
    return { status: 'missing', matchedWhere: [], matchedTerms: [], note: '页面未提及该意图（差异尾词无命中）' };
  }

  const matched = new Set<string>();
  const whereSet = new Set<EvidenceUnit['where']>();
  for (const unit of hitUnits) {
    whereSet.add(unit.where);
    for (const term of applicable) if (unit.text.includes(term)) matched.add(term);
  }
  const where = (['title', 'heading', 'table', 'body'] as const).filter((label) => whereSet.has(label));

  const hardText = hitUnits.map((unit) => unit.text).join(' ');
  const hasQuant = QUANT_RE.test(hardText);
  const hasStandard = STANDARD_RE.test(hardText);
  const hasTableRow = whereSet.has('table');
  const hasDedicatedHeading = hitUnits.some(
    (unit) => unit.where === 'heading' && (unit.level === 2 || unit.level === 3),
  );

  const whereLabel = where.map((label) => WHERE_LABEL[label] ?? label).join(' / ');
  const termLabel = [...matched].slice(0, 4).join('/');
  const hardParts: string[] = [];
  if (hasQuant) hardParts.push('量化数值+单位');
  if (hasStandard) hardParts.push('标准代号');
  if (hasTableRow) hardParts.push('表格行');
  if (hasDedicatedHeading) hardParts.push('独立 H2/H3');
  const jsonLdHint = jsonLdTypes.length > 0 ? ` · JSON-LD：${jsonLdTypes.slice(0, 3).join(', ')}` : '';

  if (hardParts.length === 0) {
    return {
      status: 'weak',
      matchedWhere: [...where],
      matchedTerms: [...matched],
      note: `仅${whereLabel}泛泛提及「${termLabel}」，缺数字/单位、标准代号、表格行或独立 H2/H3`,
    };
  }
  return {
    status: 'covered',
    matchedWhere: [...where],
    matchedTerms: [...matched],
    note: `${whereLabel}命中「${termLabel}」，且同单元具备${hardParts.join(' + ')}${jsonLdHint}`,
  };
}

const SUGGEST_ENDPOINT = 'https://suggestqueries.google.com/complete/search?client=firefox&q=';
const SUGGEST_TIMEOUT_MS = 1500;
const SUGGEST_MAX = 5;

/** Google 联想词（公开接口）：1500ms 超时；失败/超时静默返回空数组 */
async function fetchSuggestions(query: string): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUGGEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(query)}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return [];
    const data: unknown = await response.json();
    if (!Array.isArray(data) || data.length < 2) return [];
    const list: unknown = data[1];
    if (!Array.isArray(list)) return [];
    return list.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const adjustSeverity = (profile: Profile, dimension: DimensionId, base: Severity): Severity =>
  SEVERITY_BY_PROFILE[profile]?.[dimension] ?? base;

interface ItemSeed {
  id: string;
  dimension: DimensionDef;
  query: string;
  tail: string;
  profile: Profile;
  evaluation: FanoutEvaluation;
  isSuggest: boolean;
}

function makeItem(seed: ItemSeed): FanoutItem {
  const baseSeverity = seed.dimension.baseSeverity;
  return {
    id: seed.id,
    dimension: seed.dimension.id,
    dimensionLabel: seed.dimension.label,
    query: seed.query,
    tail: seed.tail,
    status: seed.evaluation.status,
    severity: adjustSeverity(seed.profile, seed.dimension.id, baseSeverity),
    baseSeverity,
    matchedWhere: seed.evaluation.matchedWhere,
    matchedTerms: seed.evaluation.matchedTerms,
    note: seed.evaluation.note,
    advice: seed.dimension.advice,
    isSuggest: seed.isSuggest,
  };
}

/** (a) 5 维商业意图矩阵 → 10 条子查询（模板拼主词，通用无行业词） */
function buildMatrixItems(
  ctx: EvidenceContext,
  mainKeyword: string,
  profile: Profile,
  jsonLdTypes: readonly string[],
): FanoutItem[] {
  const items: FanoutItem[] = [];
  let index = 1;
  for (const dimension of DIMENSIONS) {
    for (const template of dimension.templates) {
      const query = template.replace('{kw}', mainKeyword);
      const tail = stripMainKeyword(query, mainKeyword);
      // 矩阵项按「维度概念词全集」判定意图是否被承接；差异尾词仅用于记录与联想词匹配
      const terms = [...dimension.concepts];
      items.push(
        makeItem({
          id: `fan-${index}`,
          dimension,
          query,
          tail,
          profile,
          evaluation: evaluateEvidence(ctx, terms, jsonLdTypes),
          isSuggest: false,
        }),
      );
      index += 1;
    }
  }
  return items;
}

/** (b) Google 联想词 → 用「差异化尾词」做页面匹配与硬证据校验（维度按概念词归属推断） */
function buildSuggestItems(
  ctx: EvidenceContext,
  terms: readonly string[],
  mainKeyword: string,
  profile: Profile,
  jsonLdTypes: readonly string[],
): FanoutItem[] {
  const items: FanoutItem[] = [];
  let index = 1;
  for (const term of terms) {
    const tail = stripMainKeyword(term, mainKeyword);
    if (tail === '') continue;
    let dimension: DimensionDef = SUGGEST_DIMENSION;
    let best: string[] = [];
    for (const def of DIMENSIONS) {
      const hits = conceptsInText(tail, def.concepts);
      if (hits.length > best.length) {
        best = hits;
        dimension = def;
      }
    }
    const matchTerms = best.length > 0 ? best : tailTokens(tail);
    if (matchTerms.length === 0) continue;
    items.push(
      makeItem({
        id: `fan-s${index}`,
        dimension,
        query: term,
        tail,
        profile,
        evaluation: evaluateEvidence(ctx, matchTerms, jsonLdTypes),
        isSuggest: true,
      }),
    );
    index += 1;
  }
  return items;
}

const sortItems = (items: readonly FanoutItem[]): FanoutItem[] =>
  [...items].sort((a, b) => {
    const byStatus = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (byStatus !== 0) return byStatus;
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    return a.query < b.query ? -1 : a.query > b.query ? 1 : 0;
  });

/** 主入口：5 维矩阵 + Google 联想词 → 证据判定 → 汇总 */
export async function runFanout(input: FanoutInput): Promise<FanoutResult> {
  const mainKeyword = (input.keywords[0] ?? '').trim();
  const profile = input.profile;
  const page = input.page;
  const ctx = buildEvidenceContext(page);

  const matrixItems = mainKeyword === '' ? [] : buildMatrixItems(ctx, mainKeyword, profile, page.jsonLdTypes);

  let degraded = false;
  let degradedNote = '';
  let suggestTerms: string[] = [];

  if (mainKeyword === '') {
    degraded = true;
    degradedNote = '未提供目标关键词，未能生成扇出子查询';
  } else {
    const [plain, versus] = await Promise.all([
      fetchSuggestions(mainKeyword),
      fetchSuggestions(`${mainKeyword} vs`),
    ]);
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const candidate of [...plain, ...versus]) {
      const text = candidate.trim();
      const key = text.toLowerCase();
      if (text.length < 3 || key === mainKeyword.toLowerCase() || seen.has(key)) continue;
      seen.add(key);
      merged.push(text);
      if (merged.length >= SUGGEST_MAX) break;
    }
    suggestTerms = merged;
    if (merged.length === 0) {
      degraded = true;
      degradedNote = 'Google 联想词不可用（请求失败/超时）或暂无联想结果，已静默降级（不影响 5 维矩阵统计）';
    }
  }

  const suggestItems =
    mainKeyword === '' ? [] : buildSuggestItems(ctx, suggestTerms, mainKeyword, profile, page.jsonLdTypes);
  const items = [...sortItems(matrixItems), ...sortItems(suggestItems)];

  const summary = {
    total: matrixItems.length,
    covered: matrixItems.filter((item) => item.status === 'covered').length,
    weak: matrixItems.filter((item) => item.status === 'weak').length,
    missing: matrixItems.filter((item) => item.status === 'missing').length,
  };

  const dimensions: FanoutDimensionStat[] = DIMENSIONS.map((def) => {
    const own = matrixItems.filter((item) => item.dimension === def.id);
    return {
      id: def.id,
      label: DIMENSION_LABEL[def.id],
      total: own.length,
      covered: own.filter((item) => item.status === 'covered').length,
      weak: own.filter((item) => item.status === 'weak').length,
      missing: own.filter((item) => item.status === 'missing').length,
    };
  });

  return { mainKeyword, profile, degraded, degradedNote, summary, dimensions, items, suggest: sortItems(suggestItems) };
}



