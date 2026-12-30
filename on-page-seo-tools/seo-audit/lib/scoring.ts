/**
 * lib/scoring.ts — V2 判分（模块权重 100 分制）
 * 纯函数：只消费 DocModel / 预计算指标，不读 env / 文件 / 网络 / 时间。
 */
import {
  ALT_RULE, CTA_RED_FLAG_RULE, DEMAND_ELEMENTS, DIMENSION_RULE, DUPLICATION_RULE, HEADING_SKIP_RULE,
  HTML_SIZE_RULE, LAZY_RULE, LINK_RULE, MODULE_RULES, PARAGRAPH_RULE, STUFFING_RULE, TITLE_RULE,
  WORDCOUNT_TARGETS, type CheckItemRule, type Impact, type ModuleRule, type Profile,
} from '../config/seo-rules.ts';
import { charTrigramDice, coverage, countOccurrences, tokenize } from './tokenize.ts';
import { DUP_ALLOWLIST, SEMANTIC_VARIANTS } from '../config/keyword-rules.ts';
import type { DocModel } from './doc-model.ts';
import type { DemandResult } from './demand.ts';
import type { SchemaAudit } from './schema-audit.ts';
import type { IntentReport } from './intent.ts';

export type Status = 'passed' | 'warning' | 'failed' | 'na';

export interface CheckItem {
  id: string;
  title: string;
  status: Status;
  score: number;
  weight: number;
  referenceOnly?: boolean;
  /** 检测结果（具体数据） */
  result: string;
  /** HTML 证据（元素 / 属性 / 文本 / 代码位置） */
  evidence?: string;
  impact: Impact;
  /** 判断依据 */
  rationale: string;
  advice: string;
  evidenceKind: 'rule' | 'heuristic';
  needsReview?: boolean;
}

export const round2 = (value: number): number => Math.round(value * 100) / 100;

export interface ItemDraft {
  status: Status;
  /** 0–1 完成度（na 时忽略） */
  ratio: number;
  result: string;
  rationale: string;
  evidence?: string;
  needsReview?: boolean;
}

export function buildItem(rule: CheckItemRule, draft: ItemDraft): CheckItem {
  const referenceOnly = rule.referenceOnly === true || rule.weight === 0;
  const ratio = Math.max(0, Math.min(1, draft.ratio));
  // 精度：中间计算一律保留原始精度，只在展示层四舍五入（见 audit-engine 的 round1 / UI 的 toFixed）
  const score = draft.status === 'na' || referenceOnly ? 0 : rule.weight * ratio;
  const failed = draft.status === 'failed' || draft.status === 'warning';
  return {
    id: rule.id,
    title: rule.title,
    status: draft.status,
    score,
    weight: referenceOnly ? 0 : rule.weight,
    ...(referenceOnly ? { referenceOnly: true } : {}),
    result: draft.result,
    ...(draft.evidence === undefined ? {} : { evidence: draft.evidence }),
    impact: draft.status === 'passed' || draft.status === 'na' ? 'none' : rule.impact,
    rationale: draft.rationale,
    advice: draft.status === 'passed' ? '—' : rule.advice,
    evidenceKind: rule.evidenceKind ?? 'rule',
    ...(draft.needsReview === true ? { needsReview: true } : {}),
    ...(failed ? {} : {}),
  };
}

// ───────────────────────────── 内容重复检测（V2 需求三-4） ─────────────────────────────

export interface DupSentence {
  text: string;
  count: number;
}

export interface SimilarPair {
  /** 双方完整原文（不截断，便于人工核对） */
  a: string;
  b: string;
  /** 字符 3-gram Dice 相似度 */
  similarity: number;
  /** 共同 3-gram 占较短段的比例（1 = 短段被长段完全包含） */
  containment: number;
  /** 较短/较长 的字符长度比 */
  lengthRatio: number;
  /** near-duplicate = 真正高度相似；containment = 一段几乎被另一段包含（多为截取/复用，不直接判重复） */
  kind: 'near-duplicate' | 'containment';
}

export interface DupReport {
  exactSentences: DupSentence[];
  similarPairs: SimilarPair[];
  boilerplate: DupSentence[];
  uniqueRatio: number;
  checkedSentences: number;
  allowlistedTokens: number;
}

const ALLOW_SET = new Set(DUP_ALLOWLIST.map((t) => t.toLowerCase()));

export function analyzeDuplication(doc: DocModel, tokens: readonly string[]): DupReport {
  const counts = new Map<string, { text: string; count: number }>();
  let checked = 0;
  let allowlisted = 0;
  for (const sentence of doc.sentences) {
    const sentenceTokens = tokenize(sentence).tokens;
    if (sentenceTokens.length < DUPLICATION_RULE.exactSentenceMinTokens) continue;
    const meaningful = sentenceTokens.filter((t) => !ALLOW_SET.has(t));
    if (meaningful.length === 0) {
      allowlisted += 1;
      continue; // 整句都是专业术语/标准号 → 属正常重复
    }
    checked += 1;
    const key = sentenceTokens.join(' ');
    const existing = counts.get(key);
    if (existing === undefined) counts.set(key, { text: sentence.slice(0, 140), count: 1 });
    else existing.count += 1;
  }
  const repeated = [...counts.values()].filter((c) => c.count > 1).sort((a, b) => b.count - a.count);
  const boilerplate = repeated.filter((c) => c.count >= DUPLICATION_RULE.boilerplateMinOccurrences);

  // 相似段落：先排除过短段落；再区分「真正高度相似」与「一段被另一段包含」（后者不判重复）
  const paragraphs = doc.paragraphs
    .filter((p) => tokenize(p).tokens.length >= DUPLICATION_RULE.similarParagraphMinTokens)
    .filter((p) => p.length >= DUPLICATION_RULE.similarParagraphMinChars);
  const gramSet = (input: string): Set<string> => {
    const compact = input.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const set = new Set<string>();
    for (let i = 0; i + 3 <= compact.length; i += 1) set.add(compact.slice(i, i + 3));
    return set;
  };
  const similarPairs: SimilarPair[] = [];
  for (let i = 0; i < paragraphs.length && similarPairs.length < 12; i += 1) {
    for (let j = i + 1; j < paragraphs.length && similarPairs.length < 12; j += 1) {
      const a = paragraphs[i]!;
      const b = paragraphs[j]!;
      if (a === b) continue;
      const similarity = charTrigramDice(a, b);
      if (similarity < DUPLICATION_RULE.diceThreshold) continue;
      const ga = gramSet(a);
      const gb = gramSet(b);
      let shared = 0;
      for (const g of ga) if (gb.has(g)) shared += 1;
      const smaller = Math.min(ga.size, gb.size);
      const containment = smaller === 0 ? 0 : shared / smaller;
      const lengthRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
      const kind: SimilarPair['kind'] = containment >= 0.95 && lengthRatio < 0.85 ? 'containment' : 'near-duplicate';
      similarPairs.push({ a, b, similarity: round2(similarity), containment: round2(containment), lengthRatio: round2(lengthRatio), kind });
    }
  }

  return {
    exactSentences: repeated.map((c) => ({ text: c.text, count: c.count })),
    similarPairs,
    boilerplate: boilerplate.map((c) => ({ text: c.text, count: c.count })),
    uniqueRatio: tokens.length === 0 ? 0 : round2(new Set(tokens).size / tokens.length),
    checkedSentences: checked,
    allowlistedTokens: allowlisted,
  };
}

// ───────────────────────────── 关键词分析（V2 需求三-1） ─────────────────────────────

export interface KeywordReport {
  /** 精确关键词（连续短语）在正文出现次数合计 */
  exactOccurrences: number;
  exactInTitle: boolean;
  exactInH1: boolean;
  exactInFirstParagraph: boolean;
  /** Title / H1 / 首段 / 小标题 命中槽位（0–4） */
  placementSlots: number;
  /** 语义变体覆盖率 0–1 */
  variantCoverage: number;
  variantEvidence: string[];
  targetDensities: { keyword: string; occurrences: number; densityPct: number }[];
  stuffing: { densityPct: number; flagged: boolean; evidence: string };
}

const VARIANT_GROUPS = SEMANTIC_VARIANTS.map((group) => group.map((t) => t.toLowerCase()));

export function analyzeKeywords(
  doc: DocModel,
  tokens: readonly string[],
  wordCount: number,
  targets: readonly { keyword: string; tokens: string[] }[],
): KeywordReport {
  const titleTokens = tokenize(doc.title).tokens;
  const h1Tokens = tokenize(doc.headings.filter((h) => h.level === 1).map((h) => h.text).join(' ')).tokens;
  const firstTokens = tokenize(doc.paragraphs[0] ?? '').tokens;
  const headingTokens = doc.headings.map((h) => tokenize(h.text).tokens);

  let exactOccurrences = 0;
  let exactInTitle = false;
  let exactInH1 = false;
  let exactInFirstParagraph = false;
  for (const target of targets) {
    exactOccurrences += countOccurrences(tokens, target.tokens);
    if (countOccurrences(titleTokens, target.tokens) > 0) exactInTitle = true;
    if (countOccurrences(h1Tokens, target.tokens) > 0) exactInH1 = true;
    if (countOccurrences(firstTokens, target.tokens) > 0) exactInFirstParagraph = true;
  }
  const slots = [exactInTitle, exactInH1, exactInFirstParagraph].filter(Boolean).length +
    (headingTokens.some((h) => coverage(targets, h) > 0) ? 1 : 0);

  // 语义变体：目标词 token 命中某个变体组 → 检查该组其它成员是否出现在正文
  const bodySet = new Set(tokens);
  const bodyText = doc.text.toLowerCase();
  const variantEvidence: string[] = [];
  let variantHits = 0;
  for (const target of targets) {
    const group = VARIANT_GROUPS.find((g) => target.tokens.some((tok) => g.some((m) => m === tok || m.includes(tok))));
    if (group === undefined) {
      // 无变体组：退化为「目标词 token 部分覆盖」
      const part = target.tokens.filter((tok) => bodySet.has(tok)).length / Math.max(1, target.tokens.length);
      if (part >= 0.6) variantHits += 1;
      continue;
    }
    const hit = group.find((member) => member !== target.keyword.toLowerCase() && bodyText.includes(member));
    if (hit !== undefined) {
      variantHits += 1;
      if (variantEvidence.length < 6) variantEvidence.push(`${target.keyword} → 「${hit}」`);
    }
  }
  const variantCoverage = targets.length === 0 ? 0 : round2(variantHits / targets.length);

  const targetDensities = targets.map((target) => {
    const occurrences = countOccurrences(tokens, target.tokens);
    return {
      keyword: target.keyword,
      occurrences,
      densityPct: wordCount === 0 ? 0 : Math.round((occurrences / wordCount) * 10000) / 100,
    };
  });
  const maxDensity = targetDensities.reduce((max, d) => Math.max(max, d.densityPct), 0);

  // 机械重复：目标词密度超过阈值 或 同一短句反复出现
  const repeatedShort = (() => {
    const counts = new Map<string, number>();
    for (const sentence of doc.sentences) {
      const toks = tokenize(sentence).tokens;
      if (toks.length < STUFFING_RULE.repeatedSentenceMinWords) continue;
      const key = toks.slice(0, 8).join(' ');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return top === undefined ? { phrase: '', count: 0 } : { phrase: top[0], count: top[1] };
  })();
  // 短页面（< 150 词）密度天然偏高，不作为机械重复依据，改看短句重复次数
  const flagged =
    (wordCount >= 150 && maxDensity > STUFFING_RULE.maxTargetDensityPct) || repeatedShort.count >= 4;

  return {
    exactOccurrences,
    exactInTitle,
    exactInH1,
    exactInFirstParagraph,
    placementSlots: slots,
    variantCoverage,
    variantEvidence,
    targetDensities,
    stuffing: {
      densityPct: maxDensity,
      flagged,
      evidence: `最高目标词密度 ${maxDensity}%（阈值 ${STUFFING_RULE.maxTargetDensityPct}%）· 最高重复短句 ×${repeatedShort.count}`,
    },
  };
}

// ───────────────────────────── 图片统计（V2 需求三-5） ─────────────────────────────

export interface ImageStats {
  total: number;
  content: number;
  decorative: number;
  logo: number;
  functional: number;
  unknown: number;
  contentCompliant: number;
  dimCovered: number;
  lazyCandidates: number;
  lazyPresent: number;
  needsReview: number;
  sampleReview: string[];
}

export function computeImageStats(doc: DocModel): ImageStats {
  const images = doc.images.filter((img) => img.src !== '');
  const by = (role: string): number => images.filter((img) => img.role === role).length;
  const contentImages = images.filter((img) => img.role === 'content');
  const rest = images.slice(1);
  return {
    total: images.length,
    content: by('content'),
    decorative: by('decorative'),
    logo: by('logo'),
    functional: by('functional'),
    unknown: by('unknown'),
    contentCompliant: contentImages.filter((img) => img.altCompliant).length,
    dimCovered: images.filter((img) => img.hasDim || img.hasAspectRatio).length,
    lazyCandidates: rest.length,
    lazyPresent: rest.filter((img) => img.loading === 'lazy').length,
    needsReview: images.filter((img) => img.needsReview).length,
    sampleReview: images.filter((img) => img.needsReview).slice(0, 5).map((img) => img.src.slice(0, 80)),
  };
}

// ───────────────────────────── 判分上下文 ─────────────────────────────

export interface DensityRow {
  ngram: string;
  size: number;
  count: number;
  densityPct: number;
  isTarget: boolean;
}

export interface ScoreContext {
  doc: DocModel;
  url: string;
  profile: Profile;
  wordCount: number;
  tokens: string[];
  targets: { keyword: string; tokens: string[] }[];
  densityBoard: DensityRow[];
  demand: DemandResult;
  schema: SchemaAudit;
  intent: IntentReport;
  dup: DupReport;
  kw: KeywordReport;
  images: ImageStats;
}

function normalizeUrlPath(input: string): string {
  let path = input.trim();
  try {
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname;
  } catch {
    /* 保留原串 */
  }
  if (!path.startsWith('/')) path = `/${path}`;
  return path.endsWith('/') ? path : `${path}/`;
}

// ───────────────────────────── 逐项判分（V2） ─────────────────────────────

function gutter(ratio: number, result: string, rationale: string, evidence?: string): ItemDraft {
  const status: Status = ratio >= 0.999 ? 'passed' : ratio <= 0.001 ? 'failed' : 'warning';
  return { status, ratio, result, rationale, ...(evidence === undefined ? {} : { evidence }) };
}

export function scoreCrawl(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const { doc, url } = ctx;
  switch (rule.id) {
    case 'canonical': {
      if (doc.canonical === undefined) {
        return { status: 'failed', ratio: 0, result: '未声明 canonical', rationale: '缺少 <link rel="canonical">' };
      }
      const self = normalizeUrlPath(url);
      const declared = normalizeUrlPath(doc.canonical);
      if (self === declared) {
        return { status: 'passed', ratio: 1, result: 'canonical 自引用正确', rationale: `canonical 路径 ${declared} 与当前路径一致`, evidence: doc.canonical };
      }
      return { status: 'warning', ratio: 0.5, result: 'canonical 指向其它路径', rationale: `canonical=${declared}，当前页=${self}`, evidence: doc.canonical };
    }
    case 'noindex':
      return doc.noindex
        ? { status: 'failed', ratio: 0, result: '存在 noindex/nofollow', rationale: 'meta robots 含 noindex 或 nofollow，页面无法进入索引' }
        : { status: 'passed', ratio: 1, result: '无 noindex 标记', rationale: 'meta robots 未含 noindex/nofollow' };
    case 'hreflang': {
      if (doc.hreflang.length === 0) {
        return { status: 'na', ratio: 0, result: '未声明 hreflang', rationale: '单语言页面可不声明 hreflang，此项不计入分母' };
      }
      const hasSelf = doc.hreflang.some((h) => h.toLowerCase() === doc.lang.toLowerCase()) || doc.hreflang.includes('x-default');
      return hasSelf
        ? { status: 'passed', ratio: 1, result: `hreflang ×${doc.hreflang.length}（含自引用/x-default）`, rationale: 'hreflang 包含当前语言或 x-default', evidence: doc.hreflang.join(', ') }
        : { status: 'warning', ratio: 0.5, result: `hreflang ×${doc.hreflang.length}，缺自引用`, rationale: 'hreflang 不含当前语言与 x-default', evidence: doc.hreflang.join(', ') };
    }
    case 'reachable':
      return { status: 'passed', ratio: 1, result: `已取回 HTML（${doc.htmlBytes} 字节）`, rationale: '本地构建产物或白名单 HTTP 成功返回 HTML', evidence: `${doc.htmlBytes} bytes` };
    case 'html-size': {
      const { goodBytes, warnBytes } = HTML_SIZE_RULE;
      const kb = (doc.htmlBytes / 1024).toFixed(1);
      if (doc.htmlBytes <= goodBytes) return { status: 'passed', ratio: 1, result: `${kb} KB`, rationale: `≤ ${goodBytes / 1024} KB` };
      if (doc.htmlBytes <= warnBytes) return { status: 'warning', ratio: 0.6, result: `${kb} KB`, rationale: `> ${goodBytes / 1024} KB（参考指标，不计分）` };
      return { status: 'warning', ratio: 0.3, result: `${kb} KB（偏大）`, rationale: '体积只作参考，见「HTML 体积构成」表（不计分）' };
    }
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}

export function scoreStructure(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const { doc, targets } = ctx;
  switch (rule.id) {
    case 'title-length': {
      const len = [...doc.title].length;
      const { idealMin, idealMax, hardMin, truncationRiskChars } = TITLE_RULE;
      if (len >= idealMin && len <= idealMax) return { status: 'passed', ratio: 1, result: `${len} 字符`, rationale: `落在 ${idealMin}–${idealMax} 参考区间（诊断，不计分）`, evidence: doc.title };
      if (len >= hardMin && len <= truncationRiskChars) return { status: 'warning', ratio: 0.6, result: `${len} 字符`, rationale: '长度只是诊断信号，不等于展示宽度（不计分）', evidence: doc.title };
      return { status: 'warning', ratio: 0.3, result: `${len} 字符`, rationale: '诊断信号：过短或过长（不计分）', evidence: doc.title };
    }
    case 'title-keyword': {
      const cov = coverage(targets, tokenize(doc.title).tokens);
      return gutter(cov, cov >= 1 ? 'Title 覆盖全部目标词' : cov > 0 ? `Title 覆盖部分目标词（${Math.round(cov * 100)}%）` : 'Title 未出现目标词', '按「目标词全部 token 是否出现」判定 Title 覆盖', doc.title);
    }
    case 'title-truncation': {
      const len = [...doc.title].length;
      if (len <= TITLE_RULE.idealMax) return { status: 'passed', ratio: 1, result: `${len} 字符，无截断风险`, rationale: `≤ ${TITLE_RULE.idealMax} 字符` };
      if (len <= TITLE_RULE.truncationRiskChars) return { status: 'warning', ratio: 0.6, result: `${len} 字符，可能被截断`, rationale: `超出 ${TITLE_RULE.idealMax} 字符（启发式）`, evidence: doc.title };
      return { status: 'failed', ratio: 0.2, result: `${len} 字符，截断风险高`, rationale: `超过 ${TITLE_RULE.truncationRiskChars} 字符（启发式）`, evidence: doc.title };
    }
    case 'h1-unique': {
      const count = doc.headings.filter((h) => h.level === 1).length;
      if (count === 1) return { status: 'passed', ratio: 1, result: '唯一 <h1>', rationale: '页面恰有 1 个 <h1>' };
      if (count === 0) return { status: 'failed', ratio: 0, result: '缺少 <h1>', rationale: '未找到任何 <h1>' };
      return { status: 'warning', ratio: 0.5, result: `${count} 个 <h1>`, rationale: '多个 <h1> 会稀释主题信号' };
    }
    case 'h1-keyword': {
      const h1Tokens = tokenize(doc.headings.filter((h) => h.level === 1).map((h) => h.text).join(' ')).tokens;
      const cov = coverage(targets, h1Tokens);
      return gutter(cov, cov >= 1 ? '<h1> 覆盖全部目标词' : cov > 0 ? `<h1> 覆盖部分目标词（${Math.round(cov * 100)}%）` : '<h1> 未出现目标词', '按目标词 token 是否出现在 <h1> 判定', doc.headings.find((h) => h.level === 1)?.text ?? '');
    }
    case 'heading-hierarchy': {
      let skips = 0;
      let prev = 0;
      for (const h of doc.headings) {
        if (prev !== 0 && h.level > prev + 1) skips += 1;
        prev = h.level;
      }
      if (skips === 0) return { status: 'passed', ratio: 1, result: '层级连续，无跳级', rationale: 'h1→h2→h3 逐级递进' };
      if (skips <= HEADING_SKIP_RULE.maxSkips) return { status: 'warning', ratio: 0.5, result: `跳级 ${skips} 处`, rationale: `容忍 ≤ ${HEADING_SKIP_RULE.maxSkips} 处`, evidence: `skips=${skips}` };
      return { status: 'failed', ratio: 0.2, result: `跳级 ${skips} 处`, rationale: `超过容忍阈值 ${HEADING_SKIP_RULE.maxSkips}`, evidence: `skips=${skips}` };
    }
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}

export function scoreTopic(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const { kw } = ctx;
  switch (rule.id) {
    case 'keyword-exact':
      return kw.exactOccurrences > 0
        ? { status: 'passed', ratio: 1, result: `精确关键词出现 ${kw.exactOccurrences} 次`, rationale: '精确短语（连续 token）在正文至少出现 1 次' }
        : { status: 'failed', ratio: 0, result: '精确关键词未出现', rationale: '正文未出现目标词的连续短语形式' };
    case 'keyword-placement': {
      const slots = kw.placementSlots;
      return gutter(slots / 4, `命中 ${slots}/4 个位置（Title / H1 / 首段 / 小标题）`, `Title=${kw.exactInTitle} · H1=${kw.exactInH1} · 首段=${kw.exactInFirstParagraph}`);
    }
    case 'keyword-variants': {
      const cov = kw.variantCoverage;
      return gutter(cov, `语义变体覆盖 ${Math.round(cov * 100)}%`, '本地同义词表匹配合理变体（不做模型推断）', kw.variantEvidence.join('; ') || undefined);
    }
    case 'keyword-stuffing':
      return kw.stuffing.flagged
        ? { status: 'failed', ratio: 0, result: '检测到机械重复', rationale: '目标词密度超阈值或短句反复出现', evidence: kw.stuffing.evidence }
        : { status: 'passed', ratio: 1, result: '未检测到机械重复', rationale: '目标词密度与短句重复均在阈值内', evidence: kw.stuffing.evidence };
    case 'density-board': {
      const rows = kw.targetDensities;
      const detail = rows.map((r) => `${r.keyword}: ${r.occurrences} 次 / ${r.densityPct}%`).join('；');
      return {
        status: rows.length > 0 ? 'passed' : 'na',
        ratio: 1,
        result: detail === '' ? '无目标词' : detail,
        rationale: '密度榜仅参考：0.5%–3% 不是排名要求，不参与评分与封顶',
        evidence: `top n-gram: ${ctx.densityBoard[0]?.ngram ?? 'n/a'}`,
      };
    }
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}

// __APPEND_HERE__




export function scoreIntentContent(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const { doc, intent, dup, profile } = ctx;
  switch (rule.id) {
    case 'intent-page-type': {
      if (intent.pageType === 'unknown') {
        return { status: 'warning', ratio: 0.5, result: '无法判定页面类型', rationale: 'URL 与标题/小标题未命中任何页面类型信号', evidence: intent.pageTypeEvidence.join('; ') };
      }
      return { status: 'passed', ratio: 1, result: intent.pageTypeLabel, rationale: `页面类型信号：${intent.pageTypeEvidence.join('; ')}` };
    }
    case 'intent-match': {
      const compatible: Record<string, string[]> = {
        supply: ['product', 'product-category', 'service', 'company'],
        spec: ['product', 'product-category', 'guide', 'comparison'],
        price: ['product', 'product-category', 'service', 'company'],
        compare: ['comparison', 'guide', 'product-category'],
        howto: ['guide', 'blog', 'product-category'],
      };
      const allowed = compatible[intent.intent] ?? [];
      if (intent.pageType === 'unknown' || intent.intent === 'unknown') {
        return { status: 'warning', ratio: 0.5, result: '页面类型或意图无法判定', rationale: '缺少页面类型/意图信号，无法确认承接关系', evidence: intent.intentEvidence.join('; ') };
      }
      const ok = allowed.includes(intent.pageType);
      return ok
        ? { status: 'passed', ratio: 1, result: `意图「${intent.intentLabel}」与页面类型「${intent.pageTypeLabel}」匹配`, rationale: `意图信号：${intent.intentEvidence.join('; ')}` }
        : { status: 'failed', ratio: 0.2, result: `意图「${intent.intentLabel}」与页面类型「${intent.pageTypeLabel}」不匹配`, rationale: '该意图通常由其它页面类型承接', evidence: intent.intentEvidence.join('; ') };
    }
    case 'intent-coverage': {
      const ratio = intent.coverageRatio;
      const missingList = intent.capabilities.filter((c) => c.state === 'missing').map((c) => c.label);
      const weakList = intent.capabilities.filter((c) => c.state === 'weak').map((c) => c.label);
      const unknownList = intent.capabilities.filter((c) => c.state === 'unknown').map((c) => c.label);
      const parts = [`明确陈述 ${intent.covered}/${intent.mandatory}`];
      if (intent.weak > 0) parts.push(`弱证据 ${intent.weak}（仅标题/短单元/条件复用）`);
      if (missingList.length > 0) parts.push(`无证据：${missingList.join('、')}`);
      if (unknownList.length > 0) parts.push(`无法确认：${unknownList.join('、')}`);
      const evidence = intent.capabilities
        .filter((c) => c.state === 'covered')
        .slice(0, 4)
        .map((c) => `${c.label}〔${c.source ?? '?'}·${c.evidenceType ?? '?'}${c.reused === true ? '·复用' : ''}〕: ${c.evidence ?? ''}`)
        .join(' | ');
      return {
        status: ratio >= 0.8 ? 'passed' : ratio >= 0.5 ? 'warning' : 'failed',
        ratio,
        result: parts.join(' · '),
        rationale:
          '按「目标词意图 × 页面类型」动态选取能力项；每项必须从独立原文单元取证（标注来源位置 + 证据类型），仅标题命中记弱证据，同一单元不得无条件复用',
        ...(evidence === '' ? {} : { evidence }),
        ...(intent.unknown > 0 || intent.missing > 0 ? { needsReview: true } : {}),
      };
    }
    case 'intent-offtopic': {
      const topicSet = new Set(intent.topicTerms.map((t) => t.toLowerCase()));
      if (topicSet.size === 0) return { status: 'passed', ratio: 1, result: '未识别到主题词，跳过相关性判断', rationale: 'Title/H1/H2 未提取到主题词（无法判断，不扣分）' };
      let offTokens = 0;
      let totalTokens = 0;
      const samples: string[] = [];
      for (const paragraph of doc.paragraphs) {
        const toks = tokenize(paragraph).tokens;
        if (toks.length < 40) continue;
        totalTokens += toks.length;
        const hit = toks.filter((t) => topicSet.has(t)).length;
        if (hit / toks.length < 0.03) {
          offTokens += toks.length;
          if (samples.length < 3) samples.push(paragraph.slice(0, 100));
        }
      }
      const ratio = totalTokens === 0 ? 1 : 1 - offTokens / totalTokens;
      return {
        status: ratio >= 0.9 ? 'passed' : ratio >= 0.75 ? 'warning' : 'failed',
        ratio: Math.max(0, ratio),
        result: totalTokens === 0 ? '长段落不足，未发现偏题内容' : `偏题段落占正文 ${Math.round((offTokens / Math.max(1, totalTokens)) * 100)}%`,
        rationale: '长段落（≥40 词）与主题词簇（Title/H1/H2 实词）零重叠即视为偏题',
        ...(samples.length > 0 ? { evidence: samples.join(' | ') } : {}),
      };
    }

    case 'wordcount': {
      const { target, min } = WORDCOUNT_TARGETS[profile];
      if (ctx.wordCount >= target) return { status: 'passed', ratio: 1, result: `正文词数 ${ctx.wordCount}（档位目标 ${target}）`, rationale: `达到 ${profile} 档目标词数（提示性，不再封顶总分）` };
      if (ctx.wordCount >= min) return { status: 'warning', ratio: 0.6, result: `正文词数 ${ctx.wordCount}（目标 ${target}，下限 ${min}）`, rationale: '未达目标词数，仅作提示' };
      return { status: 'failed', ratio: 0.25, result: `正文词数 ${ctx.wordCount}（< 下限 ${min}）`, rationale: '内容过薄（不再触发总分封顶）' };
    }
    case 'paragraph-readability': {
      const lengths = doc.paragraphs.map((p) => tokenize(p).tokens.length).filter((n) => n > 0);
      if (lengths.length === 0) return { status: 'failed', ratio: 0, result: '未取到可读段落', rationale: '正文段落为空' };
      const maxLen = Math.max(...lengths);
      const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
      const ok = avg <= PARAGRAPH_RULE.avgMaxWords && maxLen <= PARAGRAPH_RULE.maxWords && lengths.length >= PARAGRAPH_RULE.minParagraphs;
      if (ok) return { status: 'passed', ratio: 1, result: `${lengths.length} 段，平均 ${avg.toFixed(0)} 词，最长 ${maxLen} 词`, rationale: '段落长度与数量在可读区间' };
      const ratio = maxLen <= PARAGRAPH_RULE.maxWords ? 0.5 : 0.2;
      return { status: 'warning', ratio, result: `最长段落 ${maxLen} 词，平均 ${avg.toFixed(0)} 词`, rationale: `超过 ${PARAGRAPH_RULE.maxWords} 词视为超长段落`, evidence: `maxParagraphWords=${maxLen}` };
    }
    case 'sentence-duplication': {
      const n = dup.exactSentences.length;
      if (n === 0) return { status: 'passed', ratio: 1, result: `未发现完全重复句子（检查 ${dup.checkedSentences} 句，跳过术语句 ${dup.allowlistedTokens} 句）`, rationale: '按 token 序列比对；纯术语/标准号句子不判重复' };
      return {
        status: n <= 2 ? 'warning' : 'failed',
        ratio: Math.max(0.2, 1 - n / 5),
        result: `发现 ${n} 组完全重复句子（共 ${dup.exactSentences.reduce((s, d) => s + d.count, 0)} 次）`,
        rationale: '按 token 序列完全一致判定；专业术语白名单已排除',
        evidence: dup.exactSentences.slice(0, 3).map((d) => `×${d.count} ${d.text}`).join(' | '),
      };
    }
    case 'paragraph-similarity': {
      const near = dup.similarPairs.filter((p) => p.kind === 'near-duplicate');
      const contained = dup.similarPairs.filter((p) => p.kind === 'containment');
      if (near.length === 0) {
        return {
          status: 'passed',
          ratio: 1,
          result:
            contained.length === 0
              ? '未发现高度相似段落'
              : `未发现真正重复段落（另有 ${contained.length} 组「一段被另一段包含」，已排除，不判重复）`,
          rationale: `Dice ≥ ${DUPLICATION_RULE.diceThreshold} 才比较；再排除包含关系（containment ≥ ${DUPLICATION_RULE.containmentThreshold} 且长度比 < 0.85）与过短段落（< ${DUPLICATION_RULE.similarParagraphMinChars} 字符）`,
          ...(contained.length > 0
            ? {
                evidence: contained
                  .slice(0, 2)
                  .map((p) => `包含关系 · Dice ${p.similarity} · containment ${p.containment} · 长度比 ${p.lengthRatio}`)
                  .join(' | '),
              }
            : {}),
        };
      }
      return {
        status: 'warning',
        ratio: Math.max(0.3, 1 - near.length / 5),
        result: `发现 ${near.length} 组高度相似段落（需人工确认）`,
        rationale: '仅提示、不自动判定必须修复：专业内容复用属正常；已排除包含关系与过短段落',
        evidence: near
          .slice(0, 2)
          .map((p) => `Dice ${p.similarity} · 长度比 ${p.lengthRatio}\nA: ${p.a}\nB: ${p.b}`)
          .join('\n——\n'),
        needsReview: true,
      };
    }
    case 'boilerplate': {
      const n = dup.boilerplate.length;
      if (n === 0) return { status: 'passed', ratio: 1, result: '未发现模板化重复句', rationale: `同一句出现 ≥ ${DUPLICATION_RULE.boilerplateMinOccurrences} 次才算模板化` };
      return {
        status: n <= 1 ? 'warning' : 'failed',
        ratio: Math.max(0.2, 1 - n / 3),
        result: `发现 ${n} 组模板化重复句`,
        rationale: `同一句出现 ≥ ${DUPLICATION_RULE.boilerplateMinOccurrences} 次`,
        evidence: dup.boilerplate.slice(0, 3).map((d) => `×${d.count} ${d.text}`).join(' | '),
      };
    }
    case 'unique-ratio':
      return {
        status: dup.uniqueRatio >= 0.35 ? 'passed' : 'warning',
        ratio: 1,
        result: `唯一词占比 ${(dup.uniqueRatio * 100).toFixed(0)}%`,
        rationale: '参考指标：专业词汇重复属正常，不作为内容质量判据（不计分）',
      };
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}


export function scoreMedia(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const { images } = ctx;
  switch (rule.id) {
    case 'image-alt': {
      if (images.total === 0) return { status: 'na', ratio: 0, result: '页面无图片', rationale: '无图片则 ALT 合规率不适用' };
      if (images.content === 0) {
        return { status: 'passed', ratio: 1, result: `无内容图片（装饰 ${images.decorative} · logo ${images.logo} · 功能 ${images.functional} · 待确认 ${images.unknown}）`, rationale: '只有装饰/功能图时允许 alt=""，不判失败' };
      }
      const ratio = images.contentCompliant / images.content;
      return {
        status: ratio >= ALT_RULE.contentGoodRatio ? 'passed' : ratio >= ALT_RULE.contentWarnRatio ? 'warning' : 'failed',
        ratio,
        result: `内容图 ALT 合规率 ${(ratio * 100).toFixed(0)}%（${images.contentCompliant}/${images.content}）`,
        rationale: '仅统计内容图；装饰图 alt="" 视为合规，不强制填关键词',
        evidence: `装饰 ${images.decorative} · logo ${images.logo} · 功能 ${images.functional} · 待人工确认 ${images.unknown}`,
      };
    }
    case 'image-dimension': {
      if (images.total === 0) return { status: 'na', ratio: 0, result: '页面无图片', rationale: '无图片则尺寸约束不适用' };
      const ratio = images.dimCovered / images.total;
      return {
        status: ratio >= DIMENSION_RULE.goodRatio ? 'passed' : ratio >= DIMENSION_RULE.warnRatio ? 'warning' : 'failed',
        ratio,
        result: `尺寸约束覆盖率 ${(ratio * 100).toFixed(0)}%（${images.dimCovered}/${images.total}）`,
        rationale: 'width+height 属性或 CSS aspect-ratio 任一存在即视为有约束',
      };
    }
    case 'image-lazy': {
      if (images.total <= 1) return { status: 'na', ratio: 0, result: '图片 ≤ 1 张', rationale: '无需懒加载' };
      const ratio = images.lazyPresent / images.lazyCandidates;
      return {
        status: ratio >= LAZY_RULE.goodRatio ? 'passed' : ratio > 0 ? 'warning' : 'warning',
        ratio,
        result: `非首屏懒加载 ${images.lazyPresent}/${images.lazyCandidates}`,
        rationale: '首屏主图不应懒加载；其余图片建议 loading="lazy"',
      };
    }
    case 'image-review':
      return {
        status: images.needsReview === 0 ? 'passed' : 'warning',
        ratio: 1,
        result: `需人工确认 ${images.needsReview} 张${images.needsReview > 0 ? `（示例：${images.sampleReview.join(', ')}）` : ''}`,
        rationale: '无 alt 且无法判断用途的图片只能人工确认，不计分、不自动编造 ALT',
        ...(images.needsReview > 0 ? { needsReview: true } : {}),
      };
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}


export function scoreLinks(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const stats = ctx.demand.linkStats;
  const sample = (pick: (link: DocModel['links'][number]) => boolean): string =>
    ctx.doc.links
      .filter(pick)
      .slice(0, 3)
      .map((l) => `${l.href.slice(0, 60)}（${l.text.slice(0, 20)}）`)
      .join(' | ');
  switch (rule.id) {
    case 'link-validity': {
      const n = stats.invalid;
      if (n === 0) return { status: 'passed', ratio: 1, result: '无空/无效链接', rationale: '未发现 href 缺失、空锚点 # 或 javascript: 链接' };
      return {
        status: n <= 2 ? 'warning' : 'failed',
        ratio: Math.max(0, 1 - n / 5),
        result: `${n} 个空/无效链接`,
        rationale: 'href 缺失、href="#" 或 javascript:/data: 视为无效',
        evidence: sample((l) => l.invalid),
      };
    }
    case 'link-duplicates': {
      // 只有「同一内容区块内重复」才可能低质量；跨区块/不同锚文本/模板重复属常见且合理
      const same = stats.sameBlockDuplicates;
      const ratio = stats.bodyUnique === 0 ? 1 : Math.max(0, 1 - same / Math.max(1, stats.bodyUnique + same));
      return {
        status: same === 0 ? 'passed' : ratio >= 0.65 ? 'warning' : 'failed',
        ratio: same === 0 ? 1 : ratio,
        result:
          same === 0
            ? `未发现同区块重复（跨区块重复 ${stats.crossBlockDuplicates} · 不同锚文本 ${stats.differentAnchorSameHref} · 模板重复 ${stats.templateRepeats}，均属正常）`
            : `同一内容区块内重复 ${same} 次（跨区块 ${stats.crossBlockDuplicates} · 不同锚文本 ${stats.differentAnchorSameHref} 不判低质量）`,
        rationale: '重复不等于低质量：按「区块 + href + 锚文本」分类，只对同区块重复计分',
      };
    }
    case 'link-anchor': {
      const base = stats.bodyUnique;
      if (base === 0) return { status: 'na', ratio: 0, result: '正文内链为 0，无锚文本可判定', rationale: '无正文内链时不适用' };
      const ratio = Math.max(0, 1 - stats.genericAnchors / Math.max(1, base));
      const rate = stats.genericAnchors / Math.max(1, base);
      return {
        status: rate === 0 ? 'passed' : rate <= 0.15 ? 'warning' : 'failed',
        ratio,
        result: `无语义锚文本 ${stats.genericAnchors} 个（占正文内链 ${(rate * 100).toFixed(0)}%）`,
        rationale: '锚文本为空/"click here"/"read more"/纯 URL 视为无语义',
        evidence: sample((l) => !l.invalid && l.genericAnchor),
      };
    }
    case 'link-body-relevance': {
      const n = stats.bodyUnique;
      const ratio = n >= LINK_RULE.bodyGoodLinks ? 1 : n >= LINK_RULE.bodyMinLinks ? 0.6 : n > 0 ? 0.3 : 0;
      return {
        status: ratio === 1 ? 'passed' : ratio >= 0.6 ? 'warning' : 'failed',
        ratio,
        result: `正文内链 ${n} 个（产品 ${stats.product} · 服务 ${stats.service} · 转化 ${stats.conversion} · 其他正文 ${stats.body}）`,
        rationale: '只按正文内链计分：导航/页脚/面包屑数量不计入内链质量',
        evidence: `导航 ${stats.nav} · 页脚 ${stats.footer} · 面包屑 ${stats.breadcrumb}（不计分）`,
      };
    }
    case 'link-cross-subdomain': {
      const n = stats.crossSubdomain;
      return n === 0
        ? { status: 'passed', ratio: 1, result: '无跨子域名链接', rationale: '所有站内链接均指向当前主机' }
        : { status: 'warning', ratio: 0.5, result: `${n} 个跨子域名链接`, rationale: '同注册域不同主机（如 fastener./cnc.）单独识别，需确认是否同业务', evidence: sample((l) => l.category === 'cross-subdomain') };
    }
    case 'nav-bloat':
      return {
        status: stats.navShare <= LINK_RULE.navBloatRatio ? 'passed' : 'warning',
        ratio: 1,
        result: `导航+页脚占全部链接 ${(stats.navShare * 100).toFixed(0)}%（共 ${stats.total} 条）`,
        rationale: '参考指标：导航/页脚占比只作提示，不影响内链质量评分',
      };
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}


export function scoreSchema(rule: CheckItemRule, ctx: ScoreContext): ItemDraft {
  const s = ctx.schema;
  const findings = (ids: string[]): string =>
    s.findings.filter((f) => ids.includes(f.id)).map((f) => f.message).join(' | ');
  switch (rule.id) {
    case 'jsonld-syntax': {
      if (s.blockCount === 0) {
        return { status: 'warning', ratio: 0.4, result: '未输出 JSON-LD', rationale: '页面没有结构化数据块（不算语法错误，不触发封顶）' };
      }
      if (!s.syntaxOk) {
        return { status: 'failed', ratio: 0, result: `${s.blockCount - s.validBlockCount}/${s.blockCount} 块无法解析`, rationale: 'JSON.parse 失败 → 结构化数据完全失效（P0，触发封顶）', evidence: findings(['jsonld-syntax-error']) };
      }
      return { status: 'passed', ratio: 1, result: `${s.blockCount} 个 JSON-LD 块均可解析`, rationale: 'JSON 语法合法' };
    }
    case 'jsonld-context': {
      if (s.blockCount === 0) return { status: 'na', ratio: 0, result: '未输出 JSON-LD', rationale: '无 JSON-LD 时不适用' };
      const issues = s.invalidContexts.length + s.invalidTypes.length;
      return {
        status: issues === 0 ? 'passed' : issues <= 1 ? 'warning' : 'failed',
        ratio: issues === 0 ? 1 : issues === 1 ? 0.5 : 0,
        result: `@context 合法 · @type ${s.types.length} 个${s.invalidTypes.length > 0 ? `（无效：${s.invalidTypes.join(', ')}）` : ''}`,
        rationale: '@context 必须是 schema.org；@type 必须在有效类型表内',
        evidence: findings(['bad-context', 'invalid-types']),
      };
    }
    case 'jsonld-entities': {
      if (s.blockCount === 0) return { status: 'na', ratio: 0, result: '未输出 JSON-LD', rationale: '无 JSON-LD 时不适用' };
      const orgNote: Record<string, string> = {
        none: '无 Organization 声明',
        single: `Organization 声明 ×1（引用 ${s.organizationReferences} 处）`,
        'duplicate-declaration': 'Organization 重复声明',
        'multiple-entities-related': `${s.organizationDeclarations} 个 Organization 声明且互为父子关系（合法实体层级）`,
        'multiple-entities-unknown': `${s.organizationDeclarations} 个 Organization 声明（无法确认是否同一主体 → 需人工确认）`,
      };
      const problems = [
        s.duplicateOrganizations ? 'Organization 重复声明' : '',
        s.brokenRefs.length > 0 ? `断裂 @id ×${s.brokenRefs.length}` : '',
        s.missingLinks.length > 0 ? `引用不匹配 ×${s.missingLinks.length}` : '',
        s.breadcrumbMatchesUrl === false ? 'Breadcrumb 与路径不一致' : '',
        s.duplicateNodeIds.length > 0 ? `重复 JSON-LD 节点 ×${s.duplicateNodeIds.length}` : '',
      ].filter((x) => x !== '');
      // 缺 @id 的 Organization 声明（常见于证书签发机构等次要实体）只作提示，不计入问题
      const missingIdNote =
        s.organizationMissingId > 0
          ? ` · 另有 ${s.organizationMissingId} 个 Organization 声明缺 @id（次要实体，建议补 @id 以便稳定引用）`
          : '';
      const ratio = Math.max(0, 1 - problems.length / 5);
      const needsReview = s.organizationFinding === 'multiple-entities-unknown';
      return {
        status: problems.length === 0 ? (needsReview ? 'warning' : 'passed') : problems.length === 1 ? 'warning' : 'failed',
        ratio,
        result:
          problems.length === 0
            ? `${orgNote[s.organizationFinding]} · 实体引用完整 · 面包屑${s.breadcrumbMatchesUrl === true ? '匹配当前路径' : '未校验'}${needsReview ? ' · 实体身份待人工确认（不会自动合并）' : ''}${missingIdNote}`
            : problems.join(' · '),
        rationale:
          '区分「实体声明」与「实体引用」：多个不同 @id 不等于重复；只有同一 @id 重复声明 / 同名不同 id 才判重复；缺失父子关系时标「需人工确认」而不是警告',
        evidence:
          findings(['duplicate-organization', 'organization-entities-review', 'broken-refs', 'entity-link-mismatch', 'breadcrumb-mismatch']) ||
          s.organizationIds.join(' | '),
        ...(needsReview ? { needsReview: true } : {}),
      };
    }
    case 'jsonld-content-match': {
      if (s.blockCount === 0) return { status: 'na', ratio: 0, result: '未输出 JSON-LD', rationale: '无 JSON-LD 时不适用' };
      const issues = s.urlMismatches.length + s.unconsumedTypes.length;
      return {
        status: issues === 0 ? 'passed' : issues === 1 ? 'warning' : 'failed',
        ratio: issues === 0 ? 1 : issues === 1 ? 0.5 : 0.2,
        result: issues === 0 ? 'Schema URL 与页面一致，无多余类型' : `${s.urlMismatches.length} 处 URL 不一致 · ${s.unconsumedTypes.length} 个无内容支撑的类型`,
        rationale: '对比 WebPage.url 与当前 URL；Product/Offer/Review 等类型需页面有对应可见内容',
        evidence: findings(['url-mismatch', 'unnecessary-types']),
      };
    }
    case 'faq-parity': {
      if (s.faqParity === 'na') {
        return {
          status: 'na',
          ratio: 0,
          result: `无 FAQPage 标记（页面可见 FAQ ${s.faqVisibleCount} 条）`,
          rationale: '没有 FAQPage 就没有可比对内容；可见 FAQ 未标记不算错误',
        };
      }
      const d = s.faqDetail;
      if (s.faqParity === 'ok') {
        return {
          status: 'passed',
          ratio: 1,
          result: `逐条匹配通过：Schema ${s.faqSchemaCount} 问 ↔ 可见 FAQ ${s.faqVisibleCount} 条（匹配 ${d.matched.length}${d.visibleOnly.length > 0 ? `，页面另有 ${d.visibleOnly.length} 条未标记` : ''}）`,
          rationale: '按问题文本（归一化后完全相同或 Dice ≥0.8）逐条配对，再比对答案文本（Dice ≥0.5）；数量差 1 不判错',
          evidence: d.matched.slice(0, 3).map((m) => `${m.question}（答案相似度 ${m.answerSimilarity}）`).join(' | '),
        };
      }
      return {
        status: 'failed',
        ratio: 0,
        result: `逐条核对不一致：Schema 独有 ${d.schemaOnly.length} · 答案不一致 ${d.answerMismatch.length} · 重复问答 ${d.duplicates.length}`,
        rationale: '只把「Schema 有但页面不可见」「答案内容不符」「重复问答」判为问题；页面多出的可见 FAQ 只是信息',
        evidence:
          [
            ...d.schemaOnly.map((q) => `Schema 独有：${q}`),
            ...d.answerMismatch.map((m) => `答案不一致：${m.question}（Dice ${m.similarity}）`),
            ...d.duplicates.map((q) => `重复：${q}`),
          ]
            .slice(0, 4)
            .join(' | ') || findings(['faq-parity']),
      };
    }
    case 'author-updated': {
      const author = ctx.doc.hasAuthor;
      const updated = ctx.doc.hasUpdated;
      if (author && updated) return { status: 'passed', ratio: 1, result: '有作者署名与更新时间', rationale: '两者均检测到' };
      if (author || updated) return { status: 'warning', ratio: 0.5, result: `仅有${author ? '作者署名' : '更新时间'}`, rationale: '缺少另一项' };
      return { status: 'failed', ratio: 0, result: '缺少作者署名与更新时间', rationale: '均未检测到' };
    }
    default:
      return gutter(0, '未实现的检查项', 'no scorer');
  }
}


// ───────────────────────────── 模块装配（100 分制） ─────────────────────────────

export interface ModuleReport {
  id: string;
  title: string;
  weight: number;
  score: number;
  maxScore: number;
  /** 0–1 模块达成率（N/A 与参考项已从分母排除） */
  ratio: number;
  items: CheckItem[];
}

const SCORERS: Record<string, (rule: CheckItemRule, ctx: ScoreContext) => ItemDraft> = {
  'crawl-index': scoreCrawl,
  structure: scoreStructure,
  'intent-content': scoreIntentContent,
  'topic-keyword': scoreTopic,
  'media-visual': scoreMedia,
  'links-demand': scoreLinks,
  'schema-trust': scoreSchema,
};

export function scoreAllModules(ctx: ScoreContext): ModuleReport[] {
  return MODULE_RULES.map((moduleRule: ModuleRule) => {
    const items: CheckItem[] = [];

    // F 模块注入：档位需求承接要素 + 红牌
    if (moduleRule.id === 'links-demand') {
      for (const rule of DEMAND_ELEMENTS[ctx.profile]) {
        const result = ctx.demand.elements.find((e) => e.id === rule.id);
        const hit = result?.hit === true;
        items.push(
          buildItem(
            {
              id: rule.id,
              title: rule.title,
              weight: rule.weight,
              impact: rule.impact,
              advice: rule.advice,
              evidenceKind: 'rule',
              // 可选 UX 项（如 TOC）：只展示、不计分
              ...(rule.optional === true ? { referenceOnly: true } : {}),
            },
            {
              status: hit ? 'passed' : 'failed',
              ratio: hit ? 1 : 0,
              result: hit ? `命中：${result?.evidence ?? ''}` : `未检测到（${rule.title}）`,
              rationale: `按 ${ctx.profile} 档需求承接要素判定，命中需 HTML 证据`,
              ...(hit && result?.evidence !== undefined ? { evidence: result.evidence } : {}),
            },
          ),
        );
      }
      items.push(
        buildItem(CTA_RED_FLAG_RULE, {
          status: ctx.demand.redFlag ? 'failed' : 'passed',
          ratio: ctx.demand.redFlag ? 0 : 1,
          result: ctx.demand.redFlag ? '红牌：纯跳转 CTA，页内无承接手段' : '未触发红牌',
          rationale: ctx.demand.redFlagEvidence,
          evidence: ctx.demand.redFlagEvidence,
        }),
      );
    }

    const scorer = SCORERS[moduleRule.id];
    for (const rule of moduleRule.items) {
      if (rule.profiles !== undefined && !rule.profiles.includes(ctx.profile)) continue;
      const draft = scorer === undefined ? gutter(0, '未实现的检查项', 'no scorer') : scorer(rule, ctx);
      items.push(buildItem(rule, draft));
    }

    const scorable = items.filter((item) => item.referenceOnly !== true && item.status !== 'na');
    const maxScore = scorable.reduce((sum, item) => sum + item.weight, 0);
    const score = scorable.reduce((sum, item) => sum + item.score, 0);
    return {
      id: moduleRule.id,
      title: moduleRule.title,
      weight: moduleRule.weight,
      score,
      maxScore,
      // 原始精度：不使用 round2，避免"先四舍五入达成率再乘权重"造成的总分偏差
      ratio: maxScore > 0 ? score / maxScore : 0,
      items,
    };
  });
}

