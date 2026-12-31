/**
 * /on-page-seo-tools/ · 动态 Query Fan-out → 需求识别 → 信息需求拆解 → 证据映射 → 内容缺口诊断
 *
 * - 不用固定 5 维 × 2 模板；分支数量、每分支查询数、查询文本都由模型按 seed / 行业 / 页面动态生成；
 * - 不用「概念词命中 + ±150 字符窗口」判定覆盖；改为在块级证据索引上逐「信息需求」核对；
 * - 关键词出现次数在任何环节都不作为覆盖判定依据；
 * - Google Suggest 走独立通道，只做原始数据展示，不计入 AI 扇出统计；
 * - 模型未配置 / 调用失败时标记 unavailable 或 partial，不伪装完整报告。
 */
import type { Profile } from '../../../on-page-seo-tools/seo-audit/config/seo-rules.ts';
import { blockMap, buildEvidenceIndex, evidenceSummary, type EvidenceBlock, type EvidenceIndex } from './_evidence.ts';
import {
  asEnum,
  asNumber,
  asString,
  asStringArray,
  callAiJsonWithRepair,
  describeAiConfig,
  isRecord,
  resolveAiConfig,
  type AiEnv,
  type AiResult,
  type ChatRequest,
} from './_llm.ts';

export type QuerySource = 'ai-semantic' | 'page-reverse' | 'google-suggest';
export type ScreenStatus = 'keep' | 'exclude' | 'merge' | 'other-url' | 'needs-verification';
export type DiagnosisStatus = 'covered' | 'partial' | 'missing' | 'other-url' | 'na';
export type RequirementStatus = 'covered' | 'partial' | 'missing' | 'na' | 'uncertain';
export type GapType = 'missing-information' | 'missing-evidence' | 'missing-specificity' | 'insufficient-explanation';

export interface SearcherNeed {
  roles: string[];
  purposes: string[];
  tasks: string[];
  decisionStage: string;
  keyQuestions: string[];
  informationNeeds: string[];
}

export interface NeedBranch {
  id: string;
  label: string;
  rationale: string;
  queryIds: string[];
}

export interface QueryScreen {
  status: ScreenStatus;
  reason: string;
  topicRelevance: number;
  businessRelevance: number;
  searchIntent: string;
  pageSuitability: string;
  duplication: string;
  mergedInto: string;
}

export interface InfoRequirement {
  id: string;
  label: string;
  why: string;
  status: RequirementStatus;
  evidenceBlockIds: string[];
  note: string;
}

export interface GapItem {
  id: string;
  queryId: string;
  query: string;
  requirementLabel: string;
  gapType: GapType;
  existingEvidence: { blockIds: string[]; quote: string };
  suggestion: { content: string; placement: string; otherUrlRecommended: boolean; otherUrlHint: string };
  priorityLabel: 'high' | 'medium' | 'low';
  priorityScore: number;
}

export interface QueryDiagnosis {
  status: DiagnosisStatus;
  uncertain: boolean;
  uncertainReason: string;
  summary: string;
  evidenceBlockIds: string[];
  noEvidenceNote: string;
  gaps: GapItem[];
}

export interface FanoutQuery {
  id: string;
  query: string;
  branchId: string;
  branchLabel: string;
  source: QuerySource;
  sourceRaw: string;
  informationNeed: string;
  userQuestion: string;
  screen: QueryScreen;
  infoRequirements: InfoRequirement[];
  diagnosis: QueryDiagnosis | null;
}

export interface SuggestItem {
  query: string;
  /** 原始来源标识：Google 联想数据不经 AI 改写 */
  sourceRaw: string;
}

export interface FanoutStats {
  candidates: number;
  valid: number;
  covered: number;
  partial: number;
  missing: number;
  otherUrl: number;
  na: number;
  uncertain: number;
  excluded: number;
  merged: number;
  needsVerification: number;
  gaps: number;
}

export interface StageLogEntry {
  stage: string;
  ok: boolean;
  note: string;
}

export interface FanoutEvidenceView {
  total: number;
  byType: Record<string, number>;
  truncated: boolean;
  blocks: EvidenceBlock[];
}

export interface FanoutResult {
  status: 'complete' | 'partial' | 'unavailable';
  statusNote: string;
  seedQuery: string;
  targetUrl: string;
  profile: Profile;
  needs: SearcherNeed | null;
  branches: NeedBranch[];
  /** keep / needs-verification / other-url 的候选查询（含筛选结论与诊断） */
  queries: FanoutQuery[];
  /** exclude / merge 的查询，保留排除原因 */
  excluded: FanoutQuery[];
  stats: FanoutStats;
  evidence: FanoutEvidenceView;
  priorityGaps: GapItem[];
  /** Google 真实联想数据，独立通道，不计入 AI 扇出统计 */
  suggest: SuggestItem[];
  suggestNote: string;
  model: { configured: boolean; model: string; baseUrlHost: string };
  stageLog: StageLogEntry[];
}

export interface FanoutInput {
  html: string;
  finalUrl: string;
  keywords: readonly string[];
  profile: Profile;
  env: AiEnv & { AI_FANOUT_BUDGET_MS?: string };
}

// ───────────────── Google Suggest（真实数据，独立通道） ─────────────────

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

/**
 * 抓取 Google 真实联想词；仅作为原始数据单列展示，不参与 AI 扇出统计，
 * 也不对其做覆盖判定（避免把真实搜索数据与 AI 推理结论混为一谈）。
 */
async function fetchSuggestItems(seed: string): Promise<{ items: SuggestItem[]; note: string }> {
  if (seed === '') return { items: [], note: '未提供目标关键词，未请求 Google 联想。' };
  const [plain, versus] = await Promise.all([fetchSuggestions(seed), fetchSuggestions(`${seed} vs`)]);
  const seen = new Set<string>();
  const items: SuggestItem[] = [];
  for (const candidate of [...plain, ...versus]) {
    const text = candidate.trim();
    const key = text.toLowerCase();
    if (text.length < 3 || key === seed.toLowerCase() || seen.has(key)) continue;
    seen.add(key);
    items.push({ query: text, sourceRaw: 'google-suggest:complete/search' });
    if (items.length >= SUGGEST_MAX) break;
  }
  return {
    items,
    note:
      items.length === 0
        ? 'Google 联想不可用（请求失败/超时）或暂无结果；Google 真实搜索数据缺失不影响 AI 扇出统计。'
        : '来源为 Google 实时联想公开接口（真实搜索数据），单列展示，不计入 AI 扇出统计，也不做覆盖判定。',
  };
}

// ───────────────── 文本工具：归一化 / 去重 / 证据检索 ─────────────────

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'vs', 'versus', 'best', 'top', 'what', 'is', 'are', 'how',
  'to', 'of', 'in', 'on', 'a', 'an', 'by', 'or', 'your', 'you', 'my', 'can', 'do', 'does', 'which',
  'why', 'when', 'where', 'it', 'its', 'near', 'me', 'buy', 'use', 'using', 'about',
  'who', 'whom', 'whose', 'will', 'would', 'should', 'could', 'may', 'might', 'cheap', 'cheapest',
  'nearby', 'much', 'many', 'not', 'but', 'that', 'this', 'these', 'those', 'all', 'any', 'has', 'have',
  'need', 'needs', 'needed', 'require', 'required', 'requirement', 'requirements',
]);

const stem = (token: string): string => (token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token);

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/)) {
    const token = stem(raw.trim());
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    if (!out.includes(token)) out.push(token);
  }
  return out;
}

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const token of a) if (setB.has(token)) inter += 1;
  return inter / (a.length + b.length - inter);
};

const normalizeQuery = (query: string): string =>
  query.toLowerCase().replace(/\s+/g, ' ').replace(/[?!.]+$/g, '').trim();

/** 近似重复判定阈值（只用于识别同义词/换序伪变体，不用于覆盖判定） */
const DUPLICATE_JACCARD = 0.65;

/** 页面证据检索（确定性、只挑候选，不做覆盖判断）：按查询 + 信息需求做 TF-IDF 打分 */
export function retrieveCandidates(
  index: EvidenceIndex,
  query: string,
  requirementLabels: readonly string[],
  limit = 10,
): EvidenceBlock[] {
  const queryTokens = tokenize(`${query} ${requirementLabels.join(' ')}`);
  if (index.blocks.length === 0) return [];
  const docTokens = index.blocks.map((block) => tokenize(`${block.headingPath.join(' ')} ${block.text}`));

  const df = new Map<string, number>();
  for (const tokens of docTokens) {
    for (const token of new Set(tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const total = index.blocks.length;

  const scored = index.blocks.map((block, i) => {
    const tokens = docTokens[i];
    const set = new Set(tokens);
    const headingTokens = new Set(tokenize(block.headingPath.join(' ')));
    let score = 0;
    for (const token of queryTokens) {
      if (!set.has(token)) continue;
      const idf = Math.log(1 + total / (1 + (df.get(token) ?? 1)));
      const tf = Math.min(3, tokens.filter((t) => t === token).length);
      score += tf * idf;
      if (headingTokens.has(token)) score += 1.2 * idf;
    }
    if (block.type === 'title' || block.type === 'h1') score += 2.5;
    return { block, score, order: i };
  });

  return scored
    .filter((row) => row.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.order - b.order))
    .slice(0, limit)
    .sort((a, b) => a.order - b.order)
    .map((row) => row.block);
}

/** 证据块 → 精简后的模型入参（限制长度，避免整篇正文塞进 Prompt） */
const toPromptBlocks = (blocks: readonly EvidenceBlock[], maxChars = 320): Record<string, unknown>[] =>
  blocks.map((block) => ({
    id: block.id,
    type: block.type,
    headingPath: block.headingPath.slice(-2),
    text: block.text.length > maxChars ? `${block.text.slice(0, maxChars)}…` : block.text,
  }));

// ───────────────── 阶段一：需求识别 + 动态扇出 ─────────────────

const PROMPT_NEEDS_SYSTEM = `你是 B2B 搜索需求分析师。请识别搜索这个主题的真实用户需求。

只输出一个 JSON 对象，且只能包含这六个顶层字段（数组元素为字符串，decisionStage 为字符串）：
{
  "roles": ["采购经理", "..."],
  "purposes": ["..."],
  "tasks": ["..."],
  "decisionStage": "供应商初筛 / 询价准备",
  "keyQuestions": ["..."],
  "informationNeeds": ["..."]
}
不要输出任何其他字段，不要写解释文字。`;

/** 阶段一 A：搜索者需求识别（独立一次调用，避免与分支/查询混在同一 JSON 里） */
function validateStageNeeds(value: unknown): { ok: true; value: SearcherNeed } | { ok: false; error: string } {
  const payload = pickPayload(value, ['roles', 'purposes']);
  if (payload === null) return { ok: false, error: '顶层必须是对象且包含 roles/purposes' };
  return {
    ok: true,
    value: {
      roles: asStringArray(payload.roles, 6),
      purposes: asStringArray(payload.purposes, 6),
      tasks: asStringArray(payload.tasks, 6),
      decisionStage: asString(payload.decisionStage),
      keyQuestions: asStringArray(payload.keyQuestions, 10),
      informationNeeds: asStringArray(payload.informationNeeds, 12),
    },
  };
}

const PROMPT_FANOUT_SYSTEM = `你是 B2B 搜索需求分析师。你的任务不是扩展关键词，而是把用户需求拆成具体的用户查询。

只输出一个 JSON 对象，且**只能**包含 branches 与 queries 两个顶层字段。

硬性规则：
1. 禁止套用固定分类框架（例如强制"规格 / 对比 / 风险 / 商务 / 认证"五个维度）。分支必须从 seed query、行业、页面类型推导，数量与命名都不固定。
2. L1 分支数量因 seed 而异（通常 3–8 个）；禁止让每个分支的查询数量相同——分支下的查询数应随该需求下真实存在的问题数量变化。
3. L2 每条查询必须对应一个具体的用户问题与一个明确的信息需求；禁止仅替换词序、单复数、同义词或增减修饰词的伪变体。
4. 候选查询总量以"真实存在的不同信息需求数量"为准（通常 20–30 条），不要为凑数硬造。
5. 同时产出"页面内容反向发现"查询（source 填 "page-reverse"）：页面已经写了某主题、但用户读后会追问而页面并未回答的问题。
6. 查询用英文（目标市场是海外买家），要像真实用户在搜索引擎里输入的自然语句。
7. AI 生成的查询不是 Google 真实搜索数据，不得声称有搜索量或排名数据。
8. 输出必须紧凑：每个对象只写规定的字段、每字段一行、不写解释性文字（避免输出被截断）。

JSON 结构（顶层只有这两个字段，branches 与 queries 都必须给出）：
{
  "branches": [ { "id": "b1", "label": string, "rationale": string } ],
  "queries": [ { "id": "q1", "branchId": "b1", "query": string, "source": "ai-semantic" | "page-reverse", "informationNeed": string, "userQuestion": string } ]
}`;

/** 页面概览（标题 / H1 / 大纲 / 内容块摘要），严格控制长度 */
function buildPageOverview(index: EvidenceIndex): Record<string, unknown> {
  const digest: Record<string, unknown>[] = [];
  let used = 0;
  for (const block of index.blocks.slice(0, 60)) {
    const text = block.text.length > 200 ? `${block.text.slice(0, 200)}…` : block.text;
    if (used + text.length > 6000) break;
    used += text.length;
    digest.push({ id: block.id, type: block.type, headingPath: block.headingPath.slice(-2), text });
  }
  return {
    title: index.title,
    h1: index.h1,
    headings: index.headings.slice(0, 30).map((h) => `H${h.level} ${h.text}`),
    blocks: digest,
  };
}

interface StageAOut {
  branches: { id: string; label: string; rationale: string }[];
  queries: { id: string; branchId: string; query: string; source: 'ai-semantic' | 'page-reverse'; informationNeed: string; userQuestion: string }[];
}

/** 载荷解包：模型偶尔把结果包在 {data:{...}} / {result:{...}} 里，或换了字段名，这里逐个尝试 */
const STAGE_A_QUERY_KEYS = ['queries', 'l2Queries', 'queryList', 'items'];
const STAGE_B_RESULT_KEYS = ['results', 'items', 'screened'];
const STAGE_C_RESULT_KEYS = ['results', 'items', 'diagnoses'];

function pickPayload(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  for (const key of keys) if (key in value) return value;
  for (const nested of Object.values(value)) {
    if (isRecord(nested)) {
      for (const key of keys) if (key in nested) return nested;
      continue;
    }
    // 模型偶尔把 JSON 再包一层字符串，这里再解一次
    if (typeof nested === 'string' && nested.trim().startsWith('{')) {
      try {
        const inner: unknown = JSON.parse(nested);
        if (isRecord(inner)) {
          for (const key of keys) if (key in inner) return inner;
        }
      } catch {
        /* 忽略：不是合法 JSON */
      }
    }
  }
  return null;
}

function validateStageA(value: unknown): { ok: true; value: StageAOut } | { ok: false; error: string } {
  const payload = pickPayload(value, STAGE_A_QUERY_KEYS);
  if (payload === null) return { ok: false, error: '顶层必须是对象且包含 queries' };
  const branchesRaw = payload.branches;
  const queriesRaw = payload[STAGE_A_QUERY_KEYS.find((key) => key in payload) ?? 'queries'];
  if (!Array.isArray(branchesRaw) || branchesRaw.length === 0) return { ok: false, error: 'branches 必须是非空数组' };
  if (!Array.isArray(queriesRaw) || queriesRaw.length === 0) return { ok: false, error: 'queries 必须是非空数组' };

  const branches = branchesRaw
    .filter(isRecord)
    .map((b, i) => ({ id: asString(b.id) || `b${i + 1}`, label: asString(b.label), rationale: asString(b.rationale) }))
    .filter((b) => b.label !== '');
  if (branches.length === 0) return { ok: false, error: 'branches 缺少 label' };

  const branchIds = new Set(branches.map((b) => b.id));
  const queries: StageAOut['queries'] = [];
  const seen = new Set<string>();
  for (const q of queriesRaw) {
    if (!isRecord(q)) continue;
    const text = asString(q.query);
    if (text === '') continue;
    const key = normalizeQuery(text);
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push({
      id: asString(q.id) || `q${queries.length + 1}`,
      branchId: branchIds.has(asString(q.branchId)) ? asString(q.branchId) : branches[0].id,
      query: text,
      source: asString(q.source) === 'page-reverse' ? 'page-reverse' : 'ai-semantic',
      informationNeed: asString(q.informationNeed),
      userQuestion: asString(q.userQuestion),
    });
  }
  if (queries.length === 0) return { ok: false, error: 'queries 无有效查询文本' };

  return { ok: true, value: { branches, queries } };
}

// ───────────────── 阶段二：相关性筛选 + 信息需求拆解 ─────────────────

const PROMPT_SCREEN_SYSTEM = `你是搜索意图审核员与信息架构师。对给定的候选查询逐条判断是否应由当前目标页面承接，并把每条查询拆解成若干"信息需求（information requirements）"。

对每条查询给出：
- topicRelevance：0–3（与页面主题的相关度）
- businessRelevance：0–3（与 B2B 业务/成交路径的相关度）
- searchIntent：一句话描述用户意图
- pageSuitability：一句话说明当前页面是否适合承接
- duplication：一句话说明是否与其他候选查询重复
- status 取值：
  · keep：由当前页面承接
  · exclude：与主题或业务无关 / 纯流量词
  · other-url：查询成立，但应由站点其他页面承接（如另一产品线、博客教程、报价页）
  · merge：与其他候选查询语义重复（mergedInto 填那条查询的 id）
  · needs-verification：无法确定，需人工确认
- 非 keep 必须给出 reason。

信息需求 informationRequirements：每条查询 2–6 条，必须由该查询动态推导（不同查询的要素应明显不同），每条一句话说明"用户需要什么信息才算被回答"。禁止套用固定清单。

输出单个 JSON 对象（必须紧凑：每条查询只写规定字段、每字段一行，不写解释性文字）：
{ "results": [ { "id": string, "screen": { "status": string, "reason": string, "topicRelevance": number, "businessRelevance": number, "searchIntent": string, "pageSuitability": string, "duplication": string, "mergedInto": string }, "informationRequirements": [ { "label": string, "why": string } ] } ] }

硬性要求：results 必须是**数组**，数组长度必须等于输入的候选查询数量（每条查询一个对象，id 与输入 id 完全一致）；禁止只输出其中一条。`;

interface StageBItem {
  id: string;
  screen: QueryScreen;
  requirements: { label: string; why: string }[];
}

const SCREEN_STATUSES: readonly ScreenStatus[] = ['keep', 'exclude', 'merge', 'other-url', 'needs-verification'];

function validateStageB(value: unknown): { ok: true; value: StageBItem[] } | { ok: false; error: string } {
  const payload = pickPayload(value, STAGE_B_RESULT_KEYS);
  const raw = payload === null ? null : payload[STAGE_B_RESULT_KEYS.find((key) => key in payload) ?? 'results'];
  // 模型偶尔只返回单个对象而不是数组：这里按单元素数组处理
  const list = Array.isArray(raw) ? raw : isRecord(raw) && 'id' in raw ? [raw] : null;
  if (list === null) return { ok: false, error: 'results 必须是数组' };
  const items: StageBItem[] = [];
  for (const raw of list) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.id);
    if (id === '') continue;
    const screenRaw = isRecord(raw.screen) ? raw.screen : {};
    const requirementsRaw = Array.isArray(raw.informationRequirements) ? raw.informationRequirements : [];
    const requirements = requirementsRaw
      .filter(isRecord)
      .map((r) => ({ label: asString(r.label), why: asString(r.why) }))
      .filter((r) => r.label !== '');
    items.push({
      id,
      screen: {
        status: asEnum<ScreenStatus>(screenRaw.status, SCREEN_STATUSES, 'needs-verification'),
        reason: asString(screenRaw.reason),
        topicRelevance: asNumber(screenRaw.topicRelevance, 0, 3, 0),
        businessRelevance: asNumber(screenRaw.businessRelevance, 0, 3, 0),
        searchIntent: asString(screenRaw.searchIntent),
        pageSuitability: asString(screenRaw.pageSuitability),
        duplication: asString(screenRaw.duplication),
        mergedInto: asString(screenRaw.mergedInto),
      },
      requirements,
    });
  }
  if (items.length === 0) return { ok: false, error: 'results 为空' };
  return { ok: true, value: items };
}

// ───────────────── 阶段三：证据映射 + 缺口诊断 ─────────────────

const PROMPT_DIAGNOSIS_SYSTEM = `你是页面内容缺口诊断员。你会收到若干条查询，每条查询包含它的信息需求清单，以及从目标页面检索到的候选证据块（id / type / headingPath / text）。

对每条查询的每个信息需求逐项判定，并引用真正回答它的证据块 id：
- covered：页面内容已充分回答该要素
- partial：有相关内容，但缺少关键要素
- missing：页面没有任何相关内容
- na：该要素与当前页面无关
- uncertain：证据不足，无法判断

硬性规则：
1. 仅仅出现关键词不算 covered——必须能指出真正回答了该要素的句子。
2. 缺少表格、数字、小标题不等于 missing——叙述性文字能回答问题就是 covered。
3. 只能引用给定的候选块 id，禁止编造证据或数字。
4. 判断为 partial / missing 时，在 note 里写清缺什么。
5. 不确定就标 uncertain，不要猜。
6. 覆盖判定与关键词出现次数无关。

查询整体 overall 取值：covered / partial / missing / other-url / na。
为 partial / missing 的要素生成 gaps：requirementLabel（缺哪个要素）、gapType（missing-information / missing-evidence / missing-specificity / insufficient-explanation）、existingEvidence（blockIds + quote）、suggestion（content 具体补什么、placement 放在哪个板块、otherUrlRecommended 是否建议由其他 URL 承接、otherUrlHint 承接页面类型）。禁止泛泛的"增加内容"、禁止与实际页面无关的 FAQ、禁止虚构技术参数或制造能力。

输出单个 JSON 对象（必须紧凑：每个需求与缺口只写规定字段，不写解释性文字）：
{ "results": [ { "id": string, "overall": string, "uncertain": boolean, "uncertainReason": string, "summary": string, "requirements": [ { "label": string, "status": string, "blockIds": [string], "note": string } ], "gaps": [ { "requirementLabel": string, "gapType": string, "existingEvidence": { "blockIds": [string], "quote": string }, "suggestion": { "content": string, "placement": string, "otherUrlRecommended": boolean, "otherUrlHint": string } } ] } ] }

硬性要求：results 必须是**数组**，数组长度必须等于输入的查询数量（每条查询一个对象，id 与输入 id 完全一致）；禁止只输出其中一条查询的结果。`;

interface StageCRequirement {
  label: string;
  status: RequirementStatus;
  blockIds: string[];
  note: string;
}

interface StageCGap {
  requirementLabel: string;
  gapType: GapType;
  blockIds: string[];
  quote: string;
  content: string;
  placement: string;
  otherUrlRecommended: boolean;
  otherUrlHint: string;
}

interface StageCItem {
  id: string;
  overall: DiagnosisStatus;
  uncertain: boolean;
  uncertainReason: string;
  summary: string;
  requirements: StageCRequirement[];
  gaps: StageCGap[];
}

const REQUIREMENT_STATUSES: readonly RequirementStatus[] = ['covered', 'partial', 'missing', 'na', 'uncertain'];
const DIAGNOSIS_STATUSES: readonly DiagnosisStatus[] = ['covered', 'partial', 'missing', 'other-url', 'na'];
const GAP_TYPES: readonly GapType[] = ['missing-information', 'missing-evidence', 'missing-specificity', 'insufficient-explanation'];

function validateStageC(value: unknown): { ok: true; value: StageCItem[] } | { ok: false; error: string } {
  const payload = pickPayload(value, STAGE_C_RESULT_KEYS);
  const raw = payload === null ? null : payload[STAGE_C_RESULT_KEYS.find((key) => key in payload) ?? 'results'];
  // 模型偶尔只返回单个对象而不是数组：这里按单元素数组处理
  const list = Array.isArray(raw) ? raw : isRecord(raw) && 'id' in raw ? [raw] : null;
  if (list === null) return { ok: false, error: 'results 必须是数组' };
  const items: StageCItem[] = [];
  for (const raw of list) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.id);
    if (id === '') continue;
    const requirementsRaw = Array.isArray(raw.requirements) ? raw.requirements : [];
    const requirements: StageCRequirement[] = requirementsRaw.filter(isRecord).map((r) => ({
      label: asString(r.label),
      status: asEnum<RequirementStatus>(r.status, REQUIREMENT_STATUSES, 'uncertain'),
      blockIds: asStringArray(r.blockIds, 6),
      note: asString(r.note),
    }));
    const gapsRaw = Array.isArray(raw.gaps) ? raw.gaps : [];
    const gaps: StageCGap[] = gapsRaw.filter(isRecord).map((g) => {
      const evidence = isRecord(g.existingEvidence) ? g.existingEvidence : {};
      const suggestion = isRecord(g.suggestion) ? g.suggestion : {};
      return {
        requirementLabel: asString(g.requirementLabel),
        gapType: asEnum<GapType>(g.gapType, GAP_TYPES, 'missing-information'),
        blockIds: asStringArray(evidence.blockIds, 6),
        quote: asString(evidence.quote),
        content: asString(suggestion.content),
        placement: asString(suggestion.placement),
        otherUrlRecommended: suggestion.otherUrlRecommended === true,
        otherUrlHint: asString(suggestion.otherUrlHint),
      };
    });
    const overallRaw = asString(raw.overall);
    const overall: DiagnosisStatus = (DIAGNOSIS_STATUSES as readonly string[]).includes(overallRaw)
      ? (overallRaw as DiagnosisStatus)
      : 'partial';
    const uncertain = raw.uncertain === true || overallRaw === 'uncertain';
    items.push({
      id,
      overall,
      uncertain,
      uncertainReason: asString(raw.uncertainReason),
      summary: asString(raw.summary),
      requirements,
      gaps,
    });
  }
  if (items.length === 0) return { ok: false, error: 'results 为空' };
  return { ok: true, value: items };
}

// ───────────────── 确定性强约束：去重 / 证据校验 / 优先级 ─────────────────

const SEED_EQUIVALENT_REASON = '与 Seed Query 等价，无独立信息需求';
const GAP_TYPE_WEIGHT: Record<GapType, number> = {
  'missing-information': 8,
  'missing-evidence': 6,
  'missing-specificity': 4,
  'insufficient-explanation': 2,
};

const emptyStats = (): FanoutStats => ({
  candidates: 0, valid: 0, covered: 0, partial: 0, missing: 0, otherUrl: 0, na: 0,
  uncertain: 0, excluded: 0, merged: 0, needsVerification: 0, gaps: 0,
});

/**
 * 用「信息需求逐项判定」重算查询整体状态，并做确定性后校验：
 * 引用的 Block ID 必须真实存在于页面证据索引中，否则剔除并标 uncertain；
 * covered 但无任何有效证据 → 降级 partial。全程不使用关键词出现次数。
 */
function buildDiagnosis(
  query: FanoutQuery,
  result: StageCItem | null,
  candidateIds: Set<string>,
  knownIds: Set<string>,
  blockById: Map<string, EvidenceBlock>,
): QueryDiagnosis {
  const requirements: InfoRequirement[] = query.infoRequirements.map((req) => ({
    ...req,
    status: 'uncertain' as RequirementStatus,
    evidenceBlockIds: [],
    note: '模型未判定该信息需求',
  }));

  if (result === null) {
    query.infoRequirements = requirements;
    return {
      status: 'partial',
      uncertain: true,
      uncertainReason: '模型未返回该查询的诊断结果',
      summary: '诊断未完成。',
      evidenceBlockIds: [],
      noEvidenceNote: '',
      gaps: [],
    };
  }

  let invalidCitations = 0;
  for (let i = 0; i < requirements.length; i += 1) {
    const req = requirements[i];
    const matched =
      result.requirements.find((r) => r.label.toLowerCase() === req.label.toLowerCase()) ?? result.requirements[i];
    if (matched === undefined) continue;
    const valid = matched.blockIds.filter((id) => knownIds.has(id));
    invalidCitations += matched.blockIds.length - valid.length;
    let status = matched.status;
    let note = matched.note;
    const outside = valid.filter((id) => !candidateIds.has(id));
    if (outside.length > 0) note = `${note === '' ? '' : `${note}；`}引用了本次检索候选之外的证据块（${outside.join(', ')}）`;
    if ((status === 'covered' || status === 'partial') && valid.length === 0) {
      status = 'uncertain';
      note = `${note === '' ? '' : `${note}；`}模型未给出可回溯的页面证据块，该判定作废`;
    }
    requirements[i] = { ...req, status, evidenceBlockIds: valid, note };
  }

  const evidenceBlockIds: string[] = [];
  for (const req of requirements) {
    for (const id of req.evidenceBlockIds) if (!evidenceBlockIds.includes(id)) evidenceBlockIds.push(id);
  }

  const judged = requirements.filter((r) => r.status !== 'na');
  const covered = judged.filter((r) => r.status === 'covered').length;
  const partialOrUncertain = judged.filter((r) => r.status === 'partial' || r.status === 'uncertain').length;
  // 判定口径：无 missing、无 uncertain，且子项 ≥3 时最多 1 项 partial，同样视为「核心信息需求充分满足」
  const missingCount = judged.filter((r) => r.status === 'missing').length;
  const uncertainCount = judged.filter((r) => r.status === 'uncertain').length;
  const nearCovered = missingCount === 0 && uncertainCount === 0 && judged.length >= 3 && partialOrUncertain <= 1;

  let status: DiagnosisStatus;
  if (result.overall === 'other-url' || result.overall === 'na') status = result.overall;
  else if (judged.length === 0) status = 'na';
  else if (covered === judged.length || nearCovered) status = 'covered';
  else if (covered > 0 || partialOrUncertain > 0) status = 'partial';
  else status = 'missing';

  let uncertain = result.uncertain || requirements.some((r) => r.status === 'uncertain') || invalidCitations > 0;
  let uncertainReason = result.uncertainReason;
  if (invalidCitations > 0) {
    const suffix = `模型引用了 ${invalidCitations} 个不存在的证据块 ID，已剔除`;
    uncertainReason = uncertainReason === '' ? suffix : `${uncertainReason}；${suffix}`;
  }
  if (uncertain && uncertainReason === '') uncertainReason = '模型自述证据不足，或部分信息需求无法判断';
  if (status === 'covered' && evidenceBlockIds.length === 0) {
    status = 'partial';
    uncertain = true;
    if (!uncertainReason.includes('无有效证据')) {
      uncertainReason = `${uncertainReason === '' ? '' : `${uncertainReason}；`}判定为 covered 但无有效证据块可回溯`;
    }
  }

  const noEvidenceNote =
    status === 'missing' && evidenceBlockIds.length === 0
      ? '页面证据索引中未检索到可回答该查询的内容块（候选块中亦无相关内容）'
      : '';

  const gaps: GapItem[] = [];
  for (const gap of result.gaps) {
    const relatedReq = requirements.find((r) => r.label.toLowerCase() === gap.requirementLabel.toLowerCase());
    if (relatedReq !== undefined && relatedReq.status === 'covered') continue;
    const blockIds = gap.blockIds.filter((id) => knownIds.has(id));
    const quote = gap.quote !== '' ? gap.quote : (blockById.get(blockIds[0] ?? '')?.text.slice(0, 160) ?? '');
    const base = status === 'missing' ? 30 : 20;
    const score = base + GAP_TYPE_WEIGHT[gap.gapType] + query.screen.businessRelevance * 2 + (gap.otherUrlRecommended ? -3 : 0);
    gaps.push({
      id: `${query.id}-gap${gaps.length + 1}`,
      queryId: query.id,
      query: query.query,
      requirementLabel: gap.requirementLabel === '' ? (relatedReq?.label ?? '未标注要素') : gap.requirementLabel,
      gapType: gap.gapType,
      existingEvidence: { blockIds, quote },
      suggestion: {
        content: gap.content,
        placement: gap.placement,
        otherUrlRecommended: gap.otherUrlRecommended,
        otherUrlHint: gap.otherUrlHint,
      },
      priorityLabel: score >= 36 ? 'high' : score >= 27 ? 'medium' : 'low',
      priorityScore: score,
    });
  }
  gaps.sort((a, b) => b.priorityScore - a.priorityScore);

  query.infoRequirements = requirements;
  return { status, uncertain, uncertainReason, summary: result.summary, evidenceBlockIds, noEvidenceNote, gaps };
}

const DIAGNOSIS_ORDER: Record<DiagnosisStatus, number> = { missing: 0, partial: 1, 'other-url': 2, covered: 3, na: 4 };
const SCREEN_ORDER: Record<ScreenStatus, number> = { keep: 0, 'needs-verification': 1, 'other-url': 2, merge: 3, exclude: 4 };

// ───────────────── 主流水线 ─────────────────

const TOTAL_BUDGET_MS = 90_000;
const DIAGNOSIS_CHUNK = 4;
const DIAGNOSIS_CONCURRENCY = 3;

export async function runFanout(input: FanoutInput): Promise<FanoutResult> {
  const startedAt = Date.now();
  const seedQuery = (input.keywords[0] ?? '').trim();
  const index = buildEvidenceIndex(input.html);
  const blockById = blockMap(index);
  const knownIds = new Set(index.blocks.map((block) => block.id));
  const aiCfg = resolveAiConfig(input.env);
  const model = describeAiConfig(aiCfg);
  const stageLog: StageLogEntry[] = [];
  const { items: suggest, note: suggestNote } = await fetchSuggestItems(seedQuery);

  const base = {
    seedQuery,
    targetUrl: input.finalUrl,
    profile: input.profile,
    needs: null as SearcherNeed | null,
    branches: [] as NeedBranch[],
    queries: [] as FanoutQuery[],
    excluded: [] as FanoutQuery[],
    stats: emptyStats(),
    evidence: { ...evidenceSummary(index), blocks: index.blocks },
    priorityGaps: [] as GapItem[],
    suggest,
    suggestNote,
    model,
    stageLog,
  };

  if (seedQuery === '') {
    return { ...base, status: 'unavailable', statusNote: '未提供目标关键词（Seed Query），AI 语义扇出未执行。' };
  }
  if (aiCfg === null) {
    return {
      ...base,
      status: 'unavailable',
      statusNote:
        '未配置模型服务端环境变量（AI_API_KEY），AI 语义扇出未执行。本次结果仅包含页面证据索引与 Google 真实联想，不含任何 AI 查询或缺口结论。',
    };
  }

  /** 上游过载（HTTP 529）或连接中断（fetch failed）属瞬时故障：同一请求重试一次，避免整批结果作废。 */
  const callAi = async <T>(request: ChatRequest, delayMs = 1_500): Promise<AiResult<T>> => {
    const first = await callAiJsonWithRepair<T>(aiCfg, request);
    if (first.ok || (first.code !== 'AI_HTTP' && first.code !== 'AI_TIMEOUT')) return first;
    const aborted = (): boolean => request.signal?.aborted === true;
    if (aborted()) return first;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (aborted()) return first;
    return callAiJsonWithRepair<T>(aiCfg, request);
  };

  // ── 阶段一 A：搜索者需求识别（独立调用，避免多段 JSON 混在一份输出里） ──
  const pageOverview = buildPageOverview(index);
  const stageNeeds = await callAi({
    system: PROMPT_NEEDS_SYSTEM,
    user: JSON.stringify({
      seedQuery,
      targetUrl: input.finalUrl,
      profile: input.profile,
      page: pageOverview,
    }),
    maxTokens: 2_000,
    temperature: 0.2,
    repairPrompt: '请输出完整的 needs 对象：roles / purposes / tasks / decisionStage / keyQuestions / informationNeeds 六个字段都要有。',
    validate: (value) => {
      const parsed = validateStageNeeds(value);
      return parsed.ok ? null : parsed.error;
    },
  });
  const parsedNeeds = stageNeeds.ok ? validateStageNeeds(stageNeeds.data) : null;
  if (parsedNeeds === null || !parsedNeeds.ok) {
    const message =
      stageNeeds.ok
        ? parsedNeeds !== null && !parsedNeeds.ok
          ? parsedNeeds.error
          : '未知错误'
        : `${stageNeeds.code}: ${stageNeeds.message}`;
    stageLog.push({ stage: '搜索者需求识别', ok: false, note: message });
    return { ...base, status: 'unavailable', statusNote: `AI 需求识别未完成：${message}` };
  }
  const needs = parsedNeeds.value;
  stageLog.push({
    stage: '搜索者需求识别',
    ok: true,
    note: `角色 ${needs.roles.length} 个 · 关键疑问 ${needs.keyQuestions.length} 条 · 信息需求 ${needs.informationNeeds.length} 条`,
  });

  // ── 阶段一 B：动态扇出（branches + queries） ──
  const stageA = await callAi({
    system: PROMPT_FANOUT_SYSTEM,
    user: JSON.stringify({
      seedQuery,
      targetUrl: input.finalUrl,
      profile: input.profile,
      needs: {
        roles: needs.roles,
        tasks: needs.tasks,
        keyQuestions: needs.keyQuestions,
        informationNeeds: needs.informationNeeds,
      },
      page: pageOverview,
    }),
    maxTokens: 8_000,
    temperature: 0.3,
    repairPrompt: '请补齐顶层字段 branches 与 queries（两者都要给出）后重新输出完整 JSON 对象。',
    validate: (value) => {
      const parsed = validateStageA(value);
      return parsed.ok ? null : parsed.error;
    },
  });
  if (!stageA.ok) {
    stageLog.push({ stage: '动态扇出', ok: false, note: `${stageA.code}: ${stageA.message}` });
    return { ...base, status: 'unavailable', statusNote: `AI 语义扇出未完成：${stageA.message}` };
  }
  const parsedA = validateStageA(stageA.data);
  if (!parsedA.ok) {
    stageLog.push({ stage: '动态扇出', ok: false, note: parsedA.error });
    return { ...base, status: 'unavailable', statusNote: `AI 语义扇出未完成：${parsedA.error}` };
  }
  const { branches, queries: candidatesA } = parsedA.value;
  stageLog.push({
    stage: '动态扇出',
    ok: true,
    note: `动态分支 ${branches.length} 个 · 候选查询 ${candidatesA.length} 条`,
  });

  // ── 确定性去重：拦截同义 / 换序 / 与 seed 等价的伪变体 ──
  const seedKey = normalizeQuery(seedQuery);
  const keptCandidates: typeof candidatesA = [];
  const earlyExcluded: { query: string; branchId: string; reason: string; mergedInto: string }[] = [];
  const tokenCache = new Map<string, string[]>();
  for (const candidate of candidatesA) {
    const tokens = tokenize(candidate.query);
    const norm = normalizeQuery(candidate.query);
    if (norm === seedKey || tokens.length === 0) {
      earlyExcluded.push({ query: candidate.query, branchId: candidate.branchId, reason: SEED_EQUIVALENT_REASON, mergedInto: '' });
      continue;
    }
    const dup = keptCandidates.find((k) => jaccard(tokenCache.get(k.id) ?? [], tokens) >= DUPLICATE_JACCARD);
    if (dup !== undefined) {
      earlyExcluded.push({
        query: candidate.query,
        branchId: candidate.branchId,
        reason: `与 ${dup.id}「${dup.query}」的词集合相似度过高（疑似同义/换序变体）`,
        mergedInto: dup.id,
      });
      continue;
    }
    tokenCache.set(candidate.id, tokens);
    keptCandidates.push(candidate);
  }
  stageLog.push({
    stage: '确定性去重',
    ok: true,
    note: `保留 ${keptCandidates.length} 条 · 早筛 ${earlyExcluded.length} 条（疑似同义/换序/与 seed 等价）`,
  });

  const branchLabelById = new Map(branches.map((b) => [b.id, b.label]));
  const earlyExcludedQueries: FanoutQuery[] = earlyExcluded.map((ex, i) => ({
    id: `ex${i + 1}`,
    query: ex.query,
    branchId: ex.branchId,
    branchLabel: branchLabelById.get(ex.branchId) ?? '未分类分支',
    source: 'ai-semantic',
    sourceRaw: 'ai-semantic:模型扇出',
    informationNeed: '',
    userQuestion: '',
    screen: {
      status: ex.mergedInto === '' ? 'exclude' : 'merge',
      reason: ex.reason,
      topicRelevance: 0,
      businessRelevance: 0,
      searchIntent: '',
      pageSuitability: '',
      duplication: ex.mergedInto === '' ? '' : `与 ${ex.mergedInto} 重复`,
      mergedInto: ex.mergedInto,
    },
    infoRequirements: [],
    diagnosis: null,
  }));

  // ── 阶段二：相关性筛选 + 信息需求拆解（分批，避免单次输出过长被截断） ──
  const SCREEN_CHUNK = 6;
  const screenChunks: typeof keptCandidates[] = [];
  for (let i = 0; i < keptCandidates.length; i += SCREEN_CHUNK) screenChunks.push(keptCandidates.slice(i, i + SCREEN_CHUNK));

  const screenedByCandidate = new Map<string, StageBItem>();
  let screenFailed = 0;
  for (const chunk of screenChunks) {
    const call = await callAi({
      system: PROMPT_SCREEN_SYSTEM,
      user: JSON.stringify({
        seedQuery,
        targetUrl: input.finalUrl,
        profile: input.profile,
        page: { title: index.title, h1: index.h1, headings: index.headings.slice(0, 20).map((h) => `H${h.level} ${h.text}`) },
        candidates: chunk.map((q) => ({
          id: q.id,
          query: q.query,
          branch: branchLabelById.get(q.branchId) ?? '',
          informationNeed: q.informationNeed,
        })),
      }),
      maxTokens: 6_000,
      temperature: 0.1,
      repairPrompt: '请为上面每一条候选查询都给出结果（id 必须与输入一致），并重新输出完整 JSON 数组。',
      validate: (value) => {
        const parsed = validateStageB(value);
        return parsed.ok ? null : parsed.error;
      },
    });
    const parsed = call.ok ? validateStageB(call.data) : null;
    if (parsed === null || !parsed.ok) {
      const message = call.ok
        ? parsed !== null && !parsed.ok
          ? parsed.error
          : '未知错误'
        : `${call.code}: ${call.message}`;
      screenFailed += chunk.length;
      stageLog.push({ stage: '相关性筛选 + 信息需求拆解', ok: false, note: `${chunk.length} 条未完成：${message}` });
      continue;
    }
    // 先按 id 对齐；模型若重命名 id，则按返回顺序补位
    const chunkIds = new Set(chunk.map((c) => c.id));
    const matched = parsed.value.filter((item) => chunkIds.has(item.id));
    const leftovers = parsed.value.filter((item) => !chunkIds.has(item.id));
    chunk.forEach((candidate, index) => {
      const hit = matched.find((item) => item.id === candidate.id) ?? leftovers[index];
      if (hit !== undefined) screenedByCandidate.set(candidate.id, hit);
    });
  }

  if (screenedByCandidate.size === 0) {
    const message = `全部 ${keptCandidates.length} 条候选未完成筛选`;
    stageLog.push({ stage: '相关性筛选 + 信息需求拆解', ok: false, note: message });
    const pending: FanoutQuery[] = keptCandidates.map((candidate) => ({
      id: candidate.id,
      query: candidate.query,
      branchId: candidate.branchId,
      branchLabel: branchLabelById.get(candidate.branchId) ?? '未分类分支',
      source: candidate.source,
      sourceRaw: candidate.source === 'page-reverse' ? 'page-reverse:页面内容反向发现' : 'ai-semantic:模型扇出',
      informationNeed: candidate.informationNeed,
      userQuestion: candidate.userQuestion,
      screen: {
        status: 'needs-verification',
        reason: '相关性筛选未执行，需人工确认',
        topicRelevance: 0,
        businessRelevance: 0,
        searchIntent: '',
        pageSuitability: '',
        duplication: '',
        mergedInto: '',
      },
      infoRequirements: [],
      diagnosis: null,
    }));
    const stats = countStats({ candidates: candidatesA.length, queries: pending, excluded: earlyExcludedQueries });
    return {
      ...base,
      needs,
      branches: branches.map((b) => ({ ...b, queryIds: candidatesA.filter((q) => q.branchId === b.id).map((q) => q.id) })),
      queries: pending,
      excluded: earlyExcludedQueries,
      stats,
      status: 'partial',
      statusNote: `相关性筛选与信息需求拆解未完成（${message}）：仅列出 AI 候选查询，未做任何覆盖判定。`,
    };
  }
  stageLog.push({
    stage: '相关性筛选 + 信息需求拆解',
    ok: screenFailed === 0,
    note: `已筛选 ${screenedByCandidate.size} / ${keptCandidates.length} 条候选查询${screenFailed > 0 ? `（${screenFailed} 条未完成）` : ''}`,
  });

  const queries: FanoutQuery[] = [];
  const excluded: FanoutQuery[] = [...earlyExcludedQueries];
  for (const candidate of keptCandidates) {
    const judged = screenedByCandidate.get(candidate.id);
    const screen: QueryScreen =
      judged?.screen ?? {
        status: 'needs-verification',
        reason: '模型未返回该查询的筛选结论',
        topicRelevance: 0,
        businessRelevance: 0,
        searchIntent: '',
        pageSuitability: '',
        duplication: '',
        mergedInto: '',
      };
    const requirements: InfoRequirement[] = (judged?.requirements ?? []).map((r, i) => ({
      id: `${candidate.id}-r${i + 1}`,
      label: r.label,
      why: r.why,
      status: 'uncertain' as RequirementStatus,
      evidenceBlockIds: [],
      note: '尚未诊断',
    }));
    if (screen.status === 'keep' && requirements.length === 0) {
      screen.status = 'needs-verification';
      screen.reason =
        screen.reason === '' ? '模型未给出信息需求拆解，无法进行覆盖诊断' : `${screen.reason}；模型未给出信息需求拆解`;
    }
    const item: FanoutQuery = {
      id: candidate.id,
      query: candidate.query,
      branchId: candidate.branchId,
      branchLabel: branchLabelById.get(candidate.branchId) ?? '未分类分支',
      source: candidate.source,
      sourceRaw: candidate.source === 'page-reverse' ? 'page-reverse:页面内容反向发现' : 'ai-semantic:模型扇出',
      informationNeed: candidate.informationNeed,
      userQuestion: candidate.userQuestion,
      screen,
      infoRequirements: requirements,
      diagnosis: null,
    };
    if (screen.status === 'exclude' || screen.status === 'merge') excluded.push(item);
    else queries.push(item);
  }

  // ── 阶段三：证据映射 + 缺口诊断（分批 + 总预算熔断） ──
  const keepQueries = queries.filter((q) => q.screen.status === 'keep');
  const budget = new AbortController();
  const budgetMs = Math.min(
    240_000,
    Math.max(10_000, Number.parseInt(String(input.env.AI_FANOUT_BUDGET_MS ?? ''), 10) || TOTAL_BUDGET_MS),
  );
  const remainingMs = (): number => budgetMs - (Date.now() - startedAt);
  const candidateIdsByQuery = new Map<string, Set<string>>();
  let diagnosisFailed = 0;

  const notExecuted = (reason: string): QueryDiagnosis => ({
    status: 'partial',
    uncertain: true,
    uncertainReason: reason,
    summary: '诊断未完成。',
    evidenceBlockIds: [],
    noEvidenceNote: '',
    gaps: [],
  });

  const runChunk = async (chunk: FanoutQuery[]): Promise<void> => {
    const payloadQueries = chunk.map((query) => {
      const labels = query.infoRequirements.map((r) => r.label);
      const candidates = retrieveCandidates(index, query.query, labels, 10);
      candidateIdsByQuery.set(query.id, new Set(candidates.map((b) => b.id)));
      return {
        id: query.id,
        query: query.query,
        informationRequirements: labels,
        candidates: toPromptBlocks(candidates),
      };
    });

    const call = await callAi({
      system: PROMPT_DIAGNOSIS_SYSTEM,
      user: JSON.stringify({
        targetUrl: input.finalUrl,
        profile: input.profile,
        pageTitle: index.title,
        pageH1: index.h1,
        queries: payloadQueries,
      }),
      maxTokens: 5_000,
      temperature: 0.1,
      signal: budget.signal,
      repairPrompt: '请为上面每一条查询都给出诊断（id 必须与输入一致），并重新输出完整 JSON 数组。',
      validate: (value) => {
        const parsed = validateStageC(value);
        return parsed.ok ? null : parsed.error;
      },
    });
    const parsed = call.ok ? validateStageC(call.data) : null;
    if (parsed === null || !parsed.ok) {
      const message = call.ok
        ? parsed !== null && !parsed.ok
          ? parsed.error
          : '未知错误'
        : `${call.code}: ${call.message}`;
      stageLog.push({
        stage: '证据映射 + 缺口诊断',
        ok: false,
        note: `${chunk.map((q) => q.id).join(',')} → ${message}`,
      });
      diagnosisFailed += chunk.length;
      for (const query of chunk) query.diagnosis = notExecuted(`诊断调用未完成（${message}）`);
      return;
    }
    const byId = new Map(parsed.value.map((item) => [item.id, item]));
    const alignedByOrder = parsed.value.length === chunk.length;
    for (const [index, query] of chunk.entries()) {
      const candidateIds = candidateIdsByQuery.get(query.id) ?? new Set<string>();
      const judged = byId.get(query.id) ?? (alignedByOrder ? parsed.value[index] : undefined);
      query.diagnosis = buildDiagnosis(query, judged ?? null, candidateIds, knownIds, blockById);
    }
  };

  const chunks: FanoutQuery[][] = [];
  for (let i = 0; i < keepQueries.length; i += DIAGNOSIS_CHUNK) chunks.push(keepQueries.slice(i, i + DIAGNOSIS_CHUNK));

  for (let i = 0; i < chunks.length; i += DIAGNOSIS_CONCURRENCY) {
    if (remainingMs() <= 5_000) {
      budget.abort();
      for (const chunk of chunks.slice(i)) {
        for (const query of chunk) {
          if (query.diagnosis === null) query.diagnosis = notExecuted('总时长预算耗尽，诊断未执行');
        }
      }
      stageLog.push({
        stage: '证据映射 + 缺口诊断',
        ok: false,
        note: `总时长预算（${budgetMs}ms）耗尽，剩余批次未执行`,
      });
      break;
    }
    await Promise.all(chunks.slice(i, i + DIAGNOSIS_CONCURRENCY).map((chunk) => runChunk(chunk)));
  }

  for (const query of keepQueries) {
    if (query.diagnosis === null) query.diagnosis = notExecuted('模型未返回该查询的诊断结果');
  }
  if (diagnosisFailed === 0) {
    stageLog.push({ stage: '证据映射 + 缺口诊断', ok: true, note: `已诊断 ${keepQueries.length} 条有效查询` });
  }

  const sortedQueries = [...queries].sort((a, b) => {
    const byScreen = SCREEN_ORDER[a.screen.status] - SCREEN_ORDER[b.screen.status];
    if (byScreen !== 0) return byScreen;
    const da = a.diagnosis === null ? 9 : DIAGNOSIS_ORDER[a.diagnosis.status];
    const db = b.diagnosis === null ? 9 : DIAGNOSIS_ORDER[b.diagnosis.status];
    return da - db;
  });
  const priorityGaps = keepQueries
    .flatMap((q) => q.diagnosis?.gaps ?? [])
    .sort((a, b) => b.priorityScore - a.priorityScore);
  const stats = countStats({ candidates: candidatesA.length, queries, excluded });
  const partial = diagnosisFailed > 0 || keepQueries.some((q) => q.diagnosis?.uncertain === true);

  return {
    ...base,
    needs,
    branches: branches.map((b) => ({
      ...b,
      queryIds: [...queries, ...excluded].filter((q) => q.branchId === b.id).map((q) => q.id),
    })),
    queries: sortedQueries,
    excluded,
    stats,
    priorityGaps,
    status: partial ? 'partial' : 'complete',
    statusNote: partial
      ? '部分查询的证据映射/缺口诊断未完成或存在 Uncertain（见阶段日志与各查询标注）；未完成部分未给出覆盖结论。'
      : `AI 扇出完成：${stats.valid} 条有效查询 · ${branches.length} 个动态需求分支 · 缺口 ${stats.gaps} 项。`,
  };
}

/** 统计汇总：只统计 AI 扇出通道，Google Suggest 不计入 */
function countStats(input: {
  candidates: number;
  queries: readonly FanoutQuery[];
  excluded: readonly FanoutQuery[];
}): FanoutStats {
  const stats = emptyStats();
  stats.candidates = input.candidates;
  for (const query of input.queries) {
    const status = query.screen.status;
    if (status === 'keep') {
      stats.valid += 1;
      const diagnosis = query.diagnosis;
      if (diagnosis !== null) {
        if (diagnosis.status === 'covered') stats.covered += 1;
        else if (diagnosis.status === 'partial') stats.partial += 1;
        else if (diagnosis.status === 'missing') stats.missing += 1;
        else if (diagnosis.status === 'other-url') stats.otherUrl += 1;
        else stats.na += 1;
        if (diagnosis.uncertain) stats.uncertain += 1;
        stats.gaps += diagnosis.gaps.length;
      }
    } else if (status === 'needs-verification') stats.needsVerification += 1;
    else if (status === 'other-url') stats.otherUrl += 1;
  }
  for (const query of input.excluded) {
    if (query.screen.status === 'merge') stats.merged += 1;
    else stats.excluded += 1;
  }
  return stats;
}
