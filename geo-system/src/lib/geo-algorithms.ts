/**
 * GEO 核心算法引擎（纯函数、零依赖、构建期执行）
 * 参数与判定规则见 docs/03-algorithm-research.md
 *   1) ECS  证据置信度评分（六要素加权 + 时效衰减）
 *   2) DAG  全链路断点检测（四类断点）
 *   3) ACVI AI 引用可见度指数
 */
import type { Row } from './loader';
import { scopeList, scopeLists, scopeModuleMap } from './dataset';

/* ============================ 公共工具 ============================ */

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const dateMs = (v: unknown): number | null => {
  const s = str(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

const idList = (row: Row, field: string): string[] => {
  const v = row[field];
  return Array.isArray(v) ? v.map(String) : [];
};

/* ============================ ECS ============================ */

export const ECS_WEIGHTS = {
  source: 20,
  data: 25,
  time: 15,
  subject: 15,
  url: 15,
  conflicts: 10,
} as const;

export const ECS_LAMBDA_PER_YEAR = 0.5;
export const ECS_STALE_THRESHOLD = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_DAYS = 365;

type EcsDimension = keyof typeof ECS_WEIGHTS;

export interface EvidenceScore {
  id: string;
  title: string;
  score: number;
  base: number;
  ageDays: number;
  decay: number;
  expired: boolean;
  stale: boolean;
  parts: Record<EcsDimension, number>;
}

export function scoreEvidence(row: Row, now: Date = new Date()): EvidenceScore {
  const url = str(row.url);
  const source = str(row.source);
  const data = str(row.data);
  const conflicts = str(row.conflicts);
  const subject = str(row.subject);
  const entityIds = idList(row, 'entityIds');

  const isHttps = url.startsWith('https://');
  const hasPublished = dateMs(row.publishedAt) !== null;
  const hasUpdated = dateMs(row.updatedAt) !== null;

  const parts: Record<EcsDimension, number> = {
    source: source ? (isHttps ? 1 : 0.6) : 0,
    data: /\d/.test(data) ? 1 : data ? 0.4 : 0,
    time: hasPublished && hasUpdated ? 1 : hasPublished || hasUpdated ? 0.6 : 0,
    subject: subject ? (entityIds.length > 0 ? 1 : 0.5) : 0,
    url: isHttps ? 1 : url.startsWith('http://') ? 0.5 : 0,
    conflicts: conflicts ? 1 : 0.5,
  };

  const base = (Object.keys(ECS_WEIGHTS) as EcsDimension[]).reduce(
    (sum, key) => sum + ECS_WEIGHTS[key] * parts[key],
    0,
  );

  const referenceMs = dateMs(row.updatedAt) ?? dateMs(row.publishedAt);
  const ageDays = referenceMs === null ? 0 : Math.max(0, (now.getTime() - referenceMs) / DAY_MS);
  const decay = Math.exp(-ECS_LAMBDA_PER_YEAR * (ageDays / YEAR_DAYS));

  const validUntilMs = dateMs(row.validUntil);
  const expired = validUntilMs !== null && validUntilMs < now.getTime();

  const score = Number((base * decay * (expired ? 0.6 : 1)).toFixed(1));

  return {
    id: row.id,
    title: str(row.title) || row.id,
    score,
    base: Number(base.toFixed(1)),
    ageDays: Math.round(ageDays),
    decay: Number(decay.toFixed(3)),
    expired,
    stale: score < ECS_STALE_THRESHOLD,
    parts,
  };
}

export interface EvidenceSummary {
  /** 全部证据 ECS 平均分（0–100） */
  avg: number;
  items: EvidenceScore[];
  /** ECS < 60 的证据（事实过期预警） */
  staleList: EvidenceScore[];
  expiredCount: number;
}

export function scoreEvidences(rows: Row[], now: Date = new Date()): EvidenceSummary {
  const items = scopeList(rows).map((r) => scoreEvidence(r, now)).sort((a, b) => a.score - b.score);
  const avg = items.length
    ? Number((items.reduce((sum, it) => sum + it.score, 0) / items.length).toFixed(1))
    : 0;
  return {
    avg,
    items,
    staleList: items.filter((it) => it.stale),
    expiredCount: items.filter((it) => it.expired).length,
  };
}

/* ============================ DAG 断点检测 ============================ */

export type BreakpointKind =
  | 'orphan-demand'
  | 'unsubstantiated-claim'
  | 'crawl-deadend'
  | 'conversion-leak'
  | 'citation-without-recommendation'
  | 'recommendation-without-evidence'
  | 'rfq-without-sla';

export type BreakpointSeverity = 'high' | 'medium' | 'low';

export interface Breakpoint {
  kind: BreakpointKind;
  severity: BreakpointSeverity;
  module: string;
  id: string;
  where: string;
  message: string;
  fix: string;
}

export const BREAKPOINT_LABELS: Record<BreakpointKind, string> = {
  'orphan-demand': '需求悬空（Orphan Demand）',
  'unsubstantiated-claim': '无据断言（Unsubstantiated Claim）',
  'crawl-deadend': '抓取黑洞（Crawl Dead-end）',
  'conversion-leak': '转化漏水（Conversion Leak）',
  'citation-without-recommendation': '有引用无推荐（Cited but Not Recommended）',
  'recommendation-without-evidence': '有推荐无证据回链（Recommendation without Evidence）',
  'rfq-without-sla': '询盘无响应机制（RFQ without SLA）',
};

export function detectBreakpoints(input: Record<string, Row[]>): Breakpoint[] {
  const rowsByModule = scopeModuleMap(input);
  const out: Breakpoint[] = [];
  const demands = rowsByModule.demands ?? [];
  const intents = rowsByModule.intents ?? [];
  const competitors = rowsByModule.competitors ?? [];
  const contents = rowsByModule.contents ?? [];
  const indexations = rowsByModule.indexations ?? [];
  const citations = rowsByModule.citations ?? [];
  const actions = rowsByModule.actions ?? [];

  /* 1) 需求悬空：L02 未被 L03 / L04 / L07 承接 */
  const referencedDemands = new Set<string>([
    ...intents.flatMap((r) => idList(r, 'demandIds')),
    ...competitors.flatMap((r) => idList(r, 'demandIds')),
    ...contents.flatMap((r) => idList(r, 'demandIds')),
  ]);
  for (const d of demands) {
    if (!referencedDemands.has(d.id)) {
      out.push({
        kind: 'orphan-demand',
        severity: 'high',
        module: 'demands',
        id: d.id,
        where: `demands/${d.id}`,
        message: '需求悬空：没有任何意图 / 竞争 / 内容承接该需求',
        fix: '在 intents 或 contents 中关联该需求（写入 demandIds）',
      });
    }
  }

  /* 2) 无据断言：L04 / L07 缺少 L05 证据支撑 */
  for (const c of competitors) {
    if (idList(c, 'evidenceIds').length === 0) {
      out.push({
        kind: 'unsubstantiated-claim',
        severity: 'high',
        module: 'competitors',
        id: c.id,
        where: `competitors/${c.id}`,
        message: '无据断言：差异化主张没有任何证据支撑',
        fix: '在 evidences 中补充事实证据并写入 evidenceIds',
      });
    }
  }
  for (const c of contents) {
    if (idList(c, 'evidenceIds').length === 0) {
      out.push({
        kind: 'unsubstantiated-claim',
        severity: 'high',
        module: 'contents',
        id: c.id,
        where: `contents/${c.id}`,
        message: '无据断言：内容结论没有任何证据支撑',
        fix: '在 evidences 中补充事实证据并写入 evidenceIds',
      });
    }
  }

  /* 3) 抓取黑洞：缺 JSON-LD / 无索引记录 / 未收录 */
  const indexByContent = new Map<string, Row[]>();
  for (const it of indexations) {
    for (const cid of idList(it, 'contentIds')) {
      const list = indexByContent.get(cid) ?? [];
      list.push(it);
      indexByContent.set(cid, list);
    }
  }
  for (const c of contents) {
    if (idList(c, 'schemaTypes').length === 0) {
      out.push({
        kind: 'crawl-deadend',
        severity: 'medium',
        module: 'contents',
        id: c.id,
        where: `contents/${c.id}`,
        message: '抓取黑洞：内容缺少 JSON-LD 结构化声明（schemaTypes 为空）',
        fix: '在 contents.schemaTypes 中补充 FAQPage / TechArticle 等类型',
      });
    }
    const list = indexByContent.get(c.id) ?? [];
    if (list.length === 0) {
      out.push({
        kind: 'crawl-deadend',
        severity: 'high',
        module: 'contents',
        id: c.id,
        where: `contents/${c.id}`,
        message: '抓取黑洞：内容没有任何索引检查记录',
        fix: '在 indexations 中补充该内容的收录检查记录',
      });
    } else if (!list.some((it) => str(it.status) === 'indexed')) {
      out.push({
        kind: 'crawl-deadend',
        severity: 'medium',
        module: 'contents',
        id: c.id,
        where: `contents/${c.id}`,
        message: '抓取黑洞：索引检查结果均未收录（status ≠ indexed）',
        fix: '按 indexations.issues 修复可抓取问题后复测',
      });
    }
  }

  /* 4) 转化漏水：已被引用但无 CTA / 落地页 */
  const actionContentIds = new Set(actions.flatMap((a) => idList(a, 'contentIds')));
  const citedContentIds = new Set(
    citations.filter((c) => c.cited === true).flatMap((c) => idList(c, 'contentIds')),
  );
  for (const cid of citedContentIds) {
    if (!actionContentIds.has(cid)) {
      out.push({
        kind: 'conversion-leak',
        severity: 'high',
        module: 'contents',
        id: cid,
        where: `contents/${cid}`,
        message: '转化漏水：已被 AI 引用，但没有配置任何 CTA / 落地页',
        fix: '在 actions 中关联该内容并配置 CTA 与 landingUrl',
      });
    }
  }

  /* 5) 有引用无推荐：L09 有引用，但推荐数为 0（仅作科普背景板） */
  const recommendedCount = countRecommendations(citations);
  if (recommendedCount === 0) {
    for (const cid of citedContentIds) {
      out.push({
        kind: 'citation-without-recommendation',
        severity: 'medium',
        module: 'contents',
        id: cid,
        where: `contents/${cid}`,
        message: '有引用无推荐：AI 仅把内容当科普背景板摘录，未列入商业推荐短名单',
        fix: '在 citations 写入 inShortlist=true 与 position（first / listed），并补齐 recommendationReason 与 evidenceRefs',
      });
    }
  }

  /* 6) 有推荐无证据回链：进入短名单但 evidenceRefs 为空 */
  for (const cit of citations) {
    const recommended = cit.inShortlist === true || ['first', 'listed'].includes(str(cit.position));
    if (recommended && idList(cit, 'evidenceRefs').length === 0) {
      out.push({
        kind: 'recommendation-without-evidence',
        severity: 'high',
        module: 'citations',
        id: cit.id,
        where: `citations/${cit.id}`,
        message: '有推荐无证据回链：AI 已把品牌列入短名单，但推荐理由没有绑定 L05 证据',
        fix: '在 citations.evidenceRefs 写入支撑该推荐的 evi-* 证据 id',
      });
    }
  }

  /* 7) 询盘无响应机制：L10 缺 slaHours */
  for (const act of actions) {
    if (typeof act.slaHours !== 'number' || act.slaHours <= 0) {
      out.push({
        kind: 'rfq-without-sla',
        severity: 'medium',
        module: 'actions',
        id: act.id,
        where: `actions/${act.id}`,
        message: '询盘无响应机制：未定义首次响应时效（slaHours）',
        fix: '在 actions.slaHours 填写承诺响应小时数，并在 rfqFunnel 标注报价 / 打样环节',
      });
    }
  }

  return out;
}

/* ============================ L09 引用与推荐统计 ============================ */

export interface CitationStats {
  cited: number;
  recommended: number;
  total: number;
}

/** 推荐数口径：recommendedCount（显式）> inShortlist=true > position ∈ {first, listed}；不使用 cited 兜底 */
export function countRecommendations(citations: Row[]): number {
  let total = 0;
  for (const c of scopeList(citations)) {
    if (typeof c.recommendedCount === 'number' && Number.isFinite(c.recommendedCount)) {
      total += c.recommendedCount;
      continue;
    }
    if (c.inShortlist === true) {
      total += 1;
      continue;
    }
    const position = str(c.position);
    if (position === 'first' || position === 'listed') total += 1;
  }
  return total;
}

export function countCitations(citations: Row[]): CitationStats {
  const scoped = scopeList(citations);
  let cited = 0;
  for (const c of scoped) if (c.cited === true) cited += 1;
  return { cited, recommended: countRecommendations(scoped), total: scoped.length };
}

/* ============================ 三层引用依据漏斗 ============================ */

export interface FunnelLayer {
  pass: boolean;
  reason: string;
}

export interface CitationFunnelResult {
  contentId: string;
  admission: FunnelLayer;
  extraction: FunnelLayer;
  decision: FunnelLayer;
  recommendable: boolean;
}

export function evaluateCitationFunnel(
  input: Record<string, Row[]>,
  now: Date = new Date(),
): CitationFunnelResult[] {
  const rowsByModule = scopeModuleMap(input);
  const contents = rowsByModule.contents ?? [];
  const indexations = rowsByModule.indexations ?? [];
  const evidences = rowsByModule.evidences ?? [];
  const entities = rowsByModule.entities ?? [];

  const indexByContent = new Map<string, Row[]>();
  for (const it of indexations) {
    for (const cid of idList(it, 'contentIds')) {
      const list = indexByContent.get(cid) ?? [];
      list.push(it);
      indexByContent.set(cid, list);
    }
  }

  const ecsById = new Map<string, number>();
  for (const ev of evidences) ecsById.set(ev.id, scoreEvidence(ev, now).score);

  // 站外佐证按「内容关联实体」判定；未填 entityIds 时回退全局
  const corroborationByEntity = new Map<string, boolean>();
  for (const e of entities) corroborationByEntity.set(e.id, idList(e, 'corroborationSources').length > 0);
  const anyCorroboration = [...corroborationByEntity.values()].some(Boolean);

  return contents.map((c) => {
    const idx = indexByContent.get(c.id) ?? [];
    const admissionPass = idx.some((it) => str(it.status) === 'indexed');

    const blocks = Array.isArray(c.blocks) ? (c.blocks as { type?: unknown }[]) : [];
    const hasExtractBlock = blocks.some((b) => ['answer', 'table', 'faq'].includes(str(b?.type)));
    const extractionPass = hasExtractBlock && idList(c, 'schemaTypes').length > 0;

    const ecsScores = idList(c, 'evidenceIds')
      .map((id) => ecsById.get(id))
      .filter((v): v is number => typeof v === 'number');
    const ecsOk =
      ecsScores.length > 0 &&
      ecsScores.reduce((sum, v) => sum + v, 0) / ecsScores.length >= ECS_STALE_THRESHOLD;
    const contentEntityIds = idList(c, 'entityIds');
    const hasCorroboration =
      contentEntityIds.length > 0
        ? contentEntityIds.some((id) => corroborationByEntity.get(id) === true)
        : anyCorroboration;
    const decisionPass = ecsOk && hasCorroboration;

    return {
      contentId: c.id,
      admission: {
        pass: admissionPass,
        reason: admissionPass ? '已被搜索引擎收录' : '未收录 / 无索引记录',
      },
      extraction: {
        pass: extractionPass,
        reason: extractionPass ? '具备 answer/table/faq 块与 JSON-LD 声明' : '缺少可摘录块或 schemaTypes',
      },
      decision: {
        pass: decisionPass,
        reason: decisionPass
          ? '证据 ECS 达标且有站外交叉佐证'
          : !ecsOk
            ? '证据 ECS 低于 60 或缺失'
            : '缺少站外交叉佐证（corroborationSources）',
      },
      recommendable: admissionPass && extractionPass && decisionPass,
    };
  });
}

/* ============================ ACVI ============================ */

export const ACVI_WEIGHTS = { mention: 0.3, citation: 0.4, position: 0.3 } as const;

export const ACVI_POSITION: Record<string, number> = {
  first: 1.0,
  listed: 0.6,
  neutral: 0.3,
  distorted: -1.0,
};

export interface AcviResult {
  index: number;
  mentionRate: number;
  citationRate: number;
  avgPosition: number;
  n: number;
}

export function computeAcvi(citationRows: Row[], contentRows: Row[]): AcviResult {
  const [citations, contents] = scopeLists([citationRows, contentRows]);
  const n = citations.length;
  if (n === 0) return { index: 0, mentionRate: 0, citationRate: 0, avgPosition: 0, n: 0 };

  const contentIds = new Set(contents.map((c) => c.id));
  let mentionSum = 0;
  let citationSum = 0;
  let positionSum = 0;

  for (const cit of citations) {
    const mentioned = cit.cited === true ? 1 : 0;
    const linked = idList(cit, 'contentIds');
    const sourced = mentioned === 1 && linked.some((id) => contentIds.has(id)) ? 1 : 0;

    const positionKey = str(cit.position);
    const positionScore = positionKey && positionKey in ACVI_POSITION ? ACVI_POSITION[positionKey] : 0;

    mentionSum += mentioned;
    citationSum += sourced;
    positionSum += positionScore;
  }

  const mentionRate = mentionSum / n;
  const citationRate = citationSum / n;
  const avgPosition = positionSum / n;
  const raw =
    ACVI_WEIGHTS.mention * mentionRate +
    ACVI_WEIGHTS.citation * citationRate +
    ACVI_WEIGHTS.position * avgPosition;

  return {
    index: Number(Math.max(-0.3, Math.min(1, raw)).toFixed(3)),
    mentionRate: Number(mentionRate.toFixed(2)),
    citationRate: Number(citationRate.toFixed(2)),
    avgPosition: Number(avgPosition.toFixed(2)),
    n,
  };
}
