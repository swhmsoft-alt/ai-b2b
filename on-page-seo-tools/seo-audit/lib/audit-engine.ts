/**
 * lib/audit-engine.ts — 纯引擎主入口（V2.0）
 *
 * 入参：html + url + profile + targetKeywords + 可选 transfer（本地压缩估算）。
 * 禁止：process.env / fs / 网络 / Date.now() / Math.random()（T8 有源码扫描断言）。
 * 评分：7 模块加权 100 分制；N/A 与参考项不进分母；仅 P0 可封顶（P0_CAPS）。
 */
import {
  P0_CAPS, CSR_RISK_RULE, SCORING_VERSION, DEFAULT_PROFILE,
  type Profile, type CapRule,
} from '../config/seo-rules.ts';
import {
  CJK_PATTERN, DENSITY_NGRAM_SIZES, DENSITY_SINGLE_TOKEN_MIN_CHARS, DENSITY_TOP_N,
} from '../config/keyword-rules.ts';
import { buildDoc, type DocModel } from './doc-model.ts';
import { detectDemand, type LinkStats } from './demand.ts';
import { analyzeIntent, type IntentReport } from './intent.ts';
import { auditSchema, type SchemaAudit } from './schema-audit.ts';
import { byteLength, sizeAdvice, type CompressionSizes, type SizeBreakdown } from './size-profile.ts';
import {
  analyzeDuplication, analyzeKeywords, buildItem, computeImageStats, round2, scoreAllModules,
  type CheckItem, type DupReport, type ImageStats, type KeywordReport, type ModuleReport, type ScoreContext, type Status,
} from './scoring.ts';
import { countOccurrences, targetTokenSequences, tokenize } from './tokenize.ts';
import { judgeBrand, type BrandJudgement } from './brand.ts';

export {
  tokenize, findKeepMatches, lightStem, targetTokenSequences, countOccurrences, coverage, charTrigramDice,
} from './tokenize.ts';
export { buildDoc, extractMainText, collectLinks, collectImages, measureSizes, parseJsonLdBlocks } from './doc-model.ts';
export { auditSchema } from './schema-audit.ts';
export { analyzeIntent, detectPageType, detectIntent } from './intent.ts';
export { detectDemand, computeLinkStats } from './demand.ts';
export { analyzeDuplication, analyzeKeywords, computeImageStats } from './scoring.ts';
export type { CheckItem, ModuleReport } from './scoring.ts';

export type { Status } from './scoring.ts';
export type { LinkStats } from './demand.ts';
export type { IntentReport, CapabilityCoverage } from './intent.ts';
export type { SchemaAudit } from './schema-audit.ts';

export const round1 = (value: number): number => Math.round(value * 10) / 10;
export { round2 };

export interface DensityRow {
  ngram: string;
  size: number;
  count: number;
  densityPct: number;
  isTarget: boolean;
}

export interface CapHit {
  itemId: string;
  cap: number;
  basis: string;
}

export interface IssueItem {
  id: string;
  title: string;
  moduleId: string;
  moduleTitle: string;
  impact: string;
  status: Status;
  result: string;
  evidence?: string;
  advice: string;
  rationale: string;
}

export interface AuditReport {
  url: string;
  profile: Profile;
  scoringVersion: string;
  /** 7 模块加权总分（封顶前） */
  rawScore: number;
  /** 封顶后（仅 P0 可封顶） */
  finalScore: number;
  caps: CapHit[];
  modules: ModuleReport[];
  densityBoard: DensityRow[];
  brand: BrandJudgement;
  wordCount: number;
  focusScore: number;
  renderingRisk: 'ssr' | 'csr-risk';
  meta: { canonical?: string; noindex: boolean; hreflang: string[]; htmlBytes: number };
  sizes: SizeBreakdown;
  compression: CompressionSizes | null;
  sizeAdvice: string[];
  linkStats: LinkStats;
  schema: SchemaAudit;
  intent: IntentReport;
  dup: DupReport;
  keyword: KeywordReport;
  images: ImageStats;
  issues: { mustFix: IssueItem[]; optimize: IssueItem[]; review: IssueItem[] };
  metrics: {
    itemScores: Record<string, number>;
    itemStatus: Record<string, string>;
    internalLinks: number;
    bodyLinks: number;
    imagesMissingAlt: number;
    blockingAssets: number;
    heroImagePresent: boolean;
  };
}

export interface AuditInput {
  html: string;
  url: string;
  profile?: Profile;
  targetKeywords?: readonly string[];
  siteId?: string;
  brandTerms?: readonly string[];
  /** 本地压缩估算（由调用方计算；缺省 = N/A） */
  transfer?: { gzipBytes: number | null; brotliBytes: number | null; note: string } | null;
}

// ───────────────────────────── 密度榜（仅参考）/ 主题聚焦度 ─────────────────────────────

export function buildDensityBoard(
  tokens: readonly string[],
  targetKeywords: readonly string[],
  wordCount: number,
): DensityRow[] {
  const targets = new Set(targetTokenSequences(targetKeywords).map((t) => t.tokens.join(' ')));
  const rows: DensityRow[] = [];
  for (const size of DENSITY_NGRAM_SIZES) {
    if (tokens.length < size) continue;
    const counts = new Map<string, number>();
    for (let i = 0; i + size <= tokens.length; i += 1) {
      const first = tokens[i]!;
      if (size === 1 && first.length < DENSITY_SINGLE_TOKEN_MIN_CHARS && !CJK_PATTERN.test(first)) continue;
      const key = tokens.slice(i, i + size).join(' ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const rowsForSize = [...counts.entries()].map(([ngram, count]) => ({
      ngram,
      size,
      count,
      densityPct: wordCount > 0 ? Math.round((count / wordCount) * 10000) / 100 : 0,
      isTarget: targets.has(ngram),
    }));
    rowsForSize.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.ngram.length !== a.ngram.length) return b.ngram.length - a.ngram.length;
      return a.ngram < b.ngram ? -1 : a.ngram > b.ngram ? 1 : 0;
    });
    rows.push(...rowsForSize.slice(0, DENSITY_TOP_N));
  }
  return rows;
}

/** 主题聚焦度（0–100，**参考指标**：V2 起不再触发封顶） */
export function computeFocusScore(
  tokens: readonly string[],
  titleTokens: readonly string[],
  h1Tokens: readonly string[],
  headingTokenLists: readonly (readonly string[])[],
  firstParagraphTokens: readonly string[],
  targetKeywords: readonly string[],
): number {
  const targets = targetTokenSequences(targetKeywords);
  if (targets.length === 0) return 0;
  const scores = targets.map(({ tokens: needle }) => {
    const occurrences = countOccurrences(tokens, needle);
    let score = 0;
    if (occurrences > 0) score += 25;
    score += Math.min(1, occurrences / 4) * 30;
    if (countOccurrences(titleTokens, needle) > 0 || countOccurrences(h1Tokens, needle) > 0) score += 20;
    const headingHits = headingTokenLists.filter((h) => countOccurrences(h, needle) > 0).length;
    score += Math.min(1, headingHits / 2) * 10;
    if (countOccurrences(firstParagraphTokens, needle) > 0) score += 15;
    return Math.min(100, score);
  });
  return round1(scores.reduce((a, b) => a + b, 0) / scores.length);
}

// ───────────────────────────── P0 封顶 ─────────────────────────────

/** 仅 P0 项可按 P0_CAPS 触发封顶；返回 { caps, limit } */
export function applyP0Caps(modules: readonly ModuleReport[]): { caps: CapHit[]; limit: number | null } {
  const statusById = new Map<string, string>();
  for (const module of modules) for (const item of module.items) statusById.set(item.id, item.status);
  const caps: CapHit[] = [];
  for (const rule of P0_CAPS) {
    const status = statusById.get(rule.itemId);
    if (status === rule.at) caps.push({ itemId: rule.itemId, cap: rule.cap, basis: rule.basis });
  }
  const limits = caps.map((c) => c.cap);
  return { caps, limit: limits.length > 0 ? Math.min(...limits) : null };
}


// ───────────────────────────── 主入口 ─────────────────────────────

function toIssue(module: ModuleReport, item: CheckItem): IssueItem {
  return {
    id: item.id,
    title: item.title,
    moduleId: module.id,
    moduleTitle: module.title,
    impact: item.impact === 'none' ? '待确认' : item.impact,
    status: item.status,
    result: item.result,
    ...(item.evidence === undefined ? {} : { evidence: item.evidence }),
    advice: item.advice,
    rationale: item.rationale,
  };
}

export function auditPage(input: AuditInput): AuditReport {
  const profile: Profile = input.profile ?? DEFAULT_PROFILE;
  const targetKeywords = (input.targetKeywords ?? []).map((k) => k.trim()).filter((k) => k !== '');
  const doc = buildDoc(input.html, input.url);

  const tokens = tokenize(doc.text).tokens;
  const wordCount = tokens.length;
  const targets = targetTokenSequences(targetKeywords);
  const headingTokenLists = doc.headings.map((h) => tokenize(h.text).tokens);
  const focusScore = computeFocusScore(
    tokens,
    tokenize(doc.title).tokens,
    tokenize(doc.headings.filter((h) => h.level === 1).map((h) => h.text).join(' ')).tokens,
    headingTokenLists,
    tokenize(doc.paragraphs[0] ?? '').tokens,
    targetKeywords,
  );
  const densityBoard = buildDensityBoard(tokens, targetKeywords, wordCount);

  const demand = detectDemand(doc, profile, wordCount);
  const schema = auditSchema(doc, input.url);
  const intent = analyzeIntent(doc, input.url, targetKeywords, profile);
  const dup = analyzeDuplication(doc, tokens);
  const kw = analyzeKeywords(doc, tokens, wordCount, targets);
  const images = computeImageStats(doc);

  const ctx: ScoreContext = {
    doc, url: input.url, profile, wordCount, tokens, targets, densityBoard, demand, schema, intent, dup, kw, images,
  };
  const modules = scoreAllModules(ctx);

  const rawScore = round1(
    modules.reduce((sum, m) => sum + m.ratio * m.weight, 0),
  );
  const { caps, limit } = applyP0Caps(modules);
  const finalScore = limit === null ? rawScore : round1(Math.min(rawScore, limit));

  const compression: CompressionSizes | null =
    input.transfer === undefined || input.transfer === null
      ? null
      : { gzipBytes: input.transfer.gzipBytes, brotliBytes: input.transfer.brotliBytes, note: input.transfer.note };
  const advice = sizeAdvice(doc.sizes, compression);

  const mustFix: IssueItem[] = [];
  const optimize: IssueItem[] = [];
  const review: IssueItem[] = [];
  const itemScores: Record<string, number> = {};
  const itemStatus: Record<string, string> = {};
  for (const module of modules) {
    for (const item of module.items) {
      itemScores[item.id] = item.score;
      itemStatus[item.id] = item.status;
      const issue = toIssue(module, item);
      // 需人工确认：单独成组（即使该项本身通过，只要标记了 needsReview 也提示）
      if (item.needsReview === true) review.push(issue);
      if (item.status === 'passed' || item.status === 'na') continue;
      if (item.impact === 'P0' || item.impact === 'P1') mustFix.push(issue);
      else optimize.push(issue);
    }
  }

  const brand: BrandJudgement = judgeBrand({
    siteId: input.siteId ?? hostOfUrl(input.url),
    brandTerms: input.brandTerms ?? [],
    targetKeywords,
  });

  const renderingRisk: 'ssr' | 'csr-risk' =
    wordCount < CSR_RISK_RULE.maxWordCount &&
    doc.hasEmptyRoot &&
    doc.htmlBytes > 0 &&
    doc.scriptBytes / doc.htmlBytes >= CSR_RISK_RULE.minScriptByteRatio
      ? 'csr-risk'
      : 'ssr';

  const blockingAssets = ((): number => {
    let count = 0;
    doc.$('script[src]').each((_, el) => {
      const script = doc.$(el);
      const type = (script.attr('type') ?? '').toLowerCase();
      if (script.attr('defer') === undefined && script.attr('async') === undefined && type !== 'module') count += 1;
    });
    doc.$('link[rel="stylesheet"]').each(() => {
      count += 1;
    });
    return count;
  })();

  return {
    url: input.url,
    profile,
    scoringVersion: SCORING_VERSION,
    rawScore,
    finalScore,
    caps,
    modules,
    densityBoard,
    brand,
    wordCount,
    focusScore,
    renderingRisk,
    meta: {
      ...(doc.canonical === undefined ? {} : { canonical: doc.canonical }),
      noindex: doc.noindex,
      hreflang: doc.hreflang,
      htmlBytes: doc.htmlBytes,
    },
    sizes: doc.sizes,
    compression,
    sizeAdvice: advice,
    linkStats: demand.linkStats,
    schema,
    intent,
    dup,
    keyword: kw,
    images,
    issues: { mustFix, optimize, review },
    metrics: {
      itemScores,
      itemStatus,
      internalLinks: demand.linkStats.bodyUnique,
      bodyLinks: demand.linkStats.body,
      imagesMissingAlt: images.total - images.contentCompliant - images.decorative,
      blockingAssets,
      heroImagePresent: doc.images.some((img, index) => img.src !== '' && (img.area >= 120_000 || (index === 0 && !img.hasDim))),
    },
  };
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

/** 供 CLI / 页面复用的字节工具（避免重复实现） */
export { byteLength };

