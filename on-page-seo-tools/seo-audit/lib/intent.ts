/**
 * lib/intent.ts — Search Intent & Content Coverage（V2 需求三-3，规则化）
 *
 * **不调用任何模型或收费 API**：全部基于本地规则 + 词表 + 文本证据。
 * 仅凭 HTML 无法确认的项标 `unknown`（需人工确认），**不会**把无法确认判为通过。
 */
import {
  CAPABILITY_EVIDENCE_POLICY,
  CAPABILITY_RULES,
  INTENT_CAPABILITY_MATRIX,
  INTENT_LABELS,
  INTENT_SIGNALS,
  PAGE_TYPE_LABELS,
  PAGE_TYPE_SIGNALS,
  type CapabilityRule,
  type IntentType,
  type PageType,
  type Profile,
} from '../config/seo-rules.ts';
import type { ContentUnit, DocModel } from './doc-model.ts';
import { tokenize } from './tokenize.ts';

export interface CapabilityCoverage {
  id: string;
  label: string;
  /** covered=正文段落级明确陈述；weak=仅标题/短单元关键词命中；missing=无证据；unknown=无法确认 */
  state: 'covered' | 'weak' | 'missing' | 'unknown';
  /** 页面真实原文（不拼接关键词） */
  evidence?: string;
  /** 来源位置：段落 #7 / 列表项 #2 / 表格单元 #1 / 小标题 #4 */
  source?: string;
  /** explicit=明确陈述；keyword=关键词命中；indirect=间接推断（仅标题） */
  evidenceType?: 'explicit' | 'keyword' | 'indirect';
  /** 该单元已被其它能力项占用，本次为条件复用（命中 ≥2 个不同关键词） */
  reused?: boolean;
  advice: string;
  external: boolean;
}

export interface IntentReport {
  pageType: PageType;
  pageTypeLabel: string;
  pageTypeEvidence: string[];
  intent: IntentType;
  intentLabel: string;
  intentEvidence: string[];
  topicTerms: string[];
  capabilities: CapabilityCoverage[];
  mandatory: number;
  covered: number;
  weak: number;
  missing: number;
  unknown: number;
  coverageRatio: number;
  /** 诊断来源标注：规则 + 本地启发式 */
  evaluation: 'rule+heuristic';
}

function lower(input: string): string {
  return input.normalize('NFKC').toLowerCase();
}

function sentenceWith(text: string, needle: string): string | undefined {
  const idx = text.indexOf(needle);
  if (idx < 0) return undefined;
  const start = Math.max(0, text.lastIndexOf('.', idx) + 1);
  const ends = [text.indexOf('.', idx), text.indexOf('。', idx)].filter((n) => n > 0);
  const end = ends.length > 0 ? Math.min(...ends) + 1 : Math.min(text.length, idx + 120);
  return text.slice(start, end).trim().slice(0, 160);
}

export function detectPageType(doc: DocModel, pageUrl: string): { type: PageType; evidence: string[] } {
  const evidence: string[] = [];
  let path = pageUrl;
  try {
    path = new URL(pageUrl).pathname;
  } catch {
    /* 保留原串 */
  }
  const order: (keyof typeof PAGE_TYPE_SIGNALS)[] = [
    'product', 'product-category', 'service', 'comparison', 'guide', 'blog', 'company',
  ];
  for (const type of order) {
    if (PAGE_TYPE_SIGNALS[type].url.some((re) => re.test(path))) {
      evidence.push(`URL 模式命中：${path}`);
      return { type, evidence };
    }
  }
  const headingBlob = lower([doc.title, ...doc.headings.map((h) => h.text)].join(' '));
  let best: { type: PageType; score: number } = { type: 'unknown', score: 0 };
  for (const type of order) {
    const hits = PAGE_TYPE_SIGNALS[type].headings.filter((h) => headingBlob.includes(h));
    if (hits.length > 0) evidence.push(`${PAGE_TYPE_LABELS[type]}：标题/小标题命中「${hits.join(', ')}」`);
    if (hits.length > best.score) best = { type, score: hits.length };
  }
  if (best.score > 0) return { type: best.type, evidence };
  return { type: 'unknown', evidence: ['URL 与标题均未命中任何页面类型信号'] };
}

export function detectIntent(doc: DocModel, keywords: readonly string[]): { intent: IntentType; evidence: string[] } {
  const scope = lower(
    [
      keywords.join(' '),
      doc.title,
      doc.headings.filter((h) => h.level === 1).map((h) => h.text).join(' '),
      doc.paragraphs[0] ?? '',
    ].join(' '),
  );
  let best: { intent: IntentType; hits: number } = { intent: 'unknown', hits: 0 };
  const evidence: string[] = [];
  for (const [intent, signals] of Object.entries(INTENT_SIGNALS) as [Exclude<IntentType, 'unknown'>, string[]][]) {
    const hits = signals.filter((s) => scope.includes(lower(s)));
    if (hits.length > 0) evidence.push(`${INTENT_LABELS[intent]}：命中「${hits.join(', ')}」`);
    if (hits.length > best.hits) best = { intent, hits: hits.length };
  }
  if (best.hits === 0) return { intent: 'unknown', evidence: ['目标词与标题未命中任何意图信号'] };
  return { intent: best.intent, evidence };
}

/** 页面类型 → 意图兜底（当意图信号不足时） */
function fallbackIntent(pageType: PageType): IntentType {
  switch (pageType) {
    case 'product':
    case 'product-category':
    case 'service':
    case 'company':
      return 'supply';
    case 'guide':
    case 'blog':
      return 'howto';
    case 'comparison':
      return 'compare';
    default:
      return 'unknown';
  }
}

const KIND_LABELS: Record<ContentUnit['kind'], string> = {
  paragraph: '段落',
  'list-item': '列表项',
  'table-cell': '表格单元',
  heading: '小标题',
};

interface UnitScan {
  unit: ContentUnit;
  lower: string;
}

/** 能力项取证：未占用单元优先；复用需命中 ≥2 个不同关键词；仅标题=indirect，短单元=keyword */
export function evaluateCapabilities(
  capabilities: readonly CapabilityRule[],
  units: readonly ContentUnit[],
): CapabilityCoverage[] {
  const scans: UnitScan[] = units.map((unit) => ({ unit, lower: unit.text.normalize('NFKC').toLowerCase() }));
  const keyOf = (unit: ContentUnit): string => `${unit.kind}#${unit.index}`;
  const used = new Set<string>();
  const out: CapabilityCoverage[] = [];

  for (const rule of capabilities) {
    if (rule.external === true) {
      out.push({ id: rule.id, label: rule.label, state: 'unknown', advice: rule.advice, external: true });
      continue;
    }
    const candidates = scans
      .map((scan) => ({ scan, hits: rule.patterns.filter((p) => scan.lower.includes(lower(p))) }))
      .filter((c) => c.hits.length > 0)
      .sort((a, b) => {
        const aFresh = used.has(keyOf(a.scan.unit)) ? 0 : 1;
        const bFresh = used.has(keyOf(b.scan.unit)) ? 0 : 1;
        if (aFresh !== bFresh) return bFresh - aFresh;
        const aBody = a.scan.unit.kind === 'heading' ? 0 : 1;
        const bBody = b.scan.unit.kind === 'heading' ? 0 : 1;
        if (aBody !== bBody) return bBody - aBody;
        if (b.hits.length !== a.hits.length) return b.hits.length - a.hits.length;
        return b.scan.unit.text.length - a.scan.unit.text.length;
      });

    if (candidates.length === 0) {
      out.push({ id: rule.id, label: rule.label, state: 'missing', advice: rule.advice, external: false });
      continue;
    }

    let chosen = candidates.find((c) => !used.has(keyOf(c.scan.unit)));
    let reused = false;
    if (chosen === undefined) {
      chosen = candidates.find((c) => c.hits.length >= CAPABILITY_EVIDENCE_POLICY.reuseMinPatternHits);
      if (chosen === undefined) {
        const fallback = candidates[0]!;
        out.push({
          id: rule.id,
          label: rule.label,
          state: 'weak',
          evidence: fallback.scan.unit.text.slice(0, 220),
          source: `${KIND_LABELS[fallback.scan.unit.kind]} #${fallback.scan.unit.index}`,
          evidenceType: 'keyword',
          advice: rule.advice,
          external: false,
        });
        continue;
      }
      reused = true;
    }

    const unit = chosen.scan.unit;
    used.add(keyOf(unit));
    const isHeading = unit.kind === 'heading';
    const longEnough = !isHeading && unit.text.length >= CAPABILITY_EVIDENCE_POLICY.minUnitChars;
    const evidenceType: CapabilityCoverage['evidenceType'] = isHeading ? 'indirect' : longEnough ? 'explicit' : 'keyword';
    out.push({
      id: rule.id,
      label: rule.label,
      state: evidenceType === 'explicit' ? 'covered' : 'weak',
      evidence: unit.text.slice(0, 220),
      source: `${KIND_LABELS[unit.kind]} #${unit.index}`,
      evidenceType,
      ...(reused ? { reused: true } : {}),
      advice: rule.advice,
      external: false,
    });
  }
  return out;
}

export function analyzeIntent(
  doc: DocModel,
  pageUrl: string,
  keywords: readonly string[],
  _profile: Profile,
): IntentReport {
  const pageTypeResult = detectPageType(doc, pageUrl);
  const intentResult = detectIntent(doc, keywords);
  const pageType = pageTypeResult.type;
  let intent = intentResult.intent;
  const intentEvidence = [...intentResult.evidence];
  if (intent === 'unknown') {
    const fallback = fallbackIntent(pageType);
    if (fallback !== 'unknown') {
      intent = fallback;
      intentEvidence.push(`兜底：按页面类型（${PAGE_TYPE_LABELS[pageType]}）推断为「${INTENT_LABELS[fallback]}」`);
    }
  }


  // 页面主题词：Title + H1 + 前 3 个 H2 的高频实词
  const headBlob = [
    doc.title,
    doc.headings.filter((h) => h.level === 1).map((h) => h.text).join(' '),
    doc.headings.filter((h) => h.level === 2).slice(0, 3).map((h) => h.text).join(' '),
  ].join(' ');
  const counts = new Map<string, number>();
  for (const token of tokenize(headBlob).tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  const topicTerms = [...counts.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : 1))
    .slice(0, 8)
    .map(([term]) => term);

  const matrixIntent: Exclude<IntentType, 'unknown'> = intent === 'unknown' ? 'supply' : intent;
  const expected = INTENT_CAPABILITY_MATRIX[matrixIntent];
  const wantIds = [...expected.mandatory, ...expected.optional];
  const capabilities = evaluateCapabilities(
    wantIds.map((id) => CAPABILITY_RULES.find((r) => r.id === id)).filter((r): r is CapabilityRule => r !== undefined),
    doc.contentUnits,
  );

  const mandatoryRules = expected.mandatory
    .map((id) => CAPABILITY_RULES.find((r) => r.id === id))
    .filter((r): r is CapabilityRule => r !== undefined && r.external !== true);
  const mandatory = mandatoryRules.length;
  const stateOf = (id: string): CapabilityCoverage['state'] | undefined => capabilities.find((c) => c.id === id)?.state;
  const covered = mandatoryRules.filter((rule) => stateOf(rule.id) === 'covered').length;
  const weak = mandatoryRules.filter((rule) => stateOf(rule.id) === 'weak').length;
  const unknown = capabilities.filter((c) => c.state === 'unknown').length;
  const missing = Math.max(0, mandatory - covered - weak);
  // 覆盖率：明确陈述=1，弱证据（仅标题 / 短单元 / 条件复用）=0.5；无法确认不进分母
  const coverageRatio = mandatory === 0 ? 0 : Math.min(1, (covered + weak * 0.5) / mandatory);

  return {
    pageType,
    pageTypeLabel: PAGE_TYPE_LABELS[pageType],
    pageTypeEvidence: pageTypeResult.evidence,
    intent,
    intentLabel: INTENT_LABELS[intent],
    intentEvidence,
    topicTerms,
    capabilities,
    mandatory,
    covered,
    weak,
    missing,
    unknown,
    coverageRatio: Math.round(coverageRatio * 1000) / 1000,
    evaluation: 'rule+heuristic',
  };
}


