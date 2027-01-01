/**
 * POST /api/ingest/generate-action
 *
 * V4 单条原子生成（商业转化承接）：读取 D1 中该 content、其关联 citations（判定 cited === true）、
 * 关联 demands / evidences 与 projects 品牌信息 →
 *   1) 实时探测站点真实询盘着陆页（/rfq/ → /quote/ → /request-a-quote/ → /contact/ → /inquiry/ → /contact-us/），
 *      命中即作为 actions.landingUrl（URL 不交给 AI 生成，避免死链 CTA）；全部未命中回退 {origin}/contact/ 并写 warnings；
 *   2) 复用 _llm.callAiJsonWithRepair，基于该 content 的 blocks / demands / evidences 生成定制 CTA、转化事件
 *      与 5 步 rfqFunnel（status 一律 todo，不虚构履约数据）；
 *   3) 确定性规整 metric（四项 null）、slaHours=24、period=YYYY-MM，以 stableId + upsertRecordStatement
 *      幂等写入 actions（contentIds = [contentId]）。
 *
 * 幂等：ID = stableId('actions', content.url, contentId) → act-xxxxxxxxxx，
 *       配合 ON CONFLICT (project_id, module_id, id) DO UPDATE（保留 created_at）。
 *
 * 红线：
 *   - 仅对 citations.cited === true 的内容生成；未引用内容返回 skipped:true 且零写入；
 *   - fetchProbe 内置 checkHost（SSRF 校验），候选地址恒定同源，不做站外探测；
 *   - slaHours 恒为 24（正数）→ 不新增 rfq-without-sla 断点；actions 不参与其余断点判定；
 *   - AI 失败零写入；不改写 contents / citations / 其他既有 actions。
 *
 * 请求体：{ projectId: string, contentId: string }
 */
import {
  ApiError,
  dbOf,
  handle,
  json,
  readJson,
  requireProject,
  requireWrite,
  serializeRecord,
  touchProject,
  type ApiContext,
  type ModuleRecordRow,
} from '../_lib.ts';
import {
  asString,
  callAiJsonWithRepair,
  isRecord,
  resolveAiConfig,
} from '../../on-page-seo-tools/_llm.ts';
import {
  fetchProbe,
  nowIso,
  originOf,
  stableId,
  upsertRecordStatement,
  type IngestEnv,
} from './_shared.ts';

const RECORD_COLUMNS =
  'id, project_id, module_id, record_type, title, payload, status, created_at, updated_at';

/** 询盘着陆页候选路径（顺序即优先级，恒定同源，由 fetchProbe 逐条真实探测） */
const LANDING_CANDIDATES = [
  '/rfq/',
  '/quote/',
  '/request-a-quote/',
  '/contact/',
  '/inquiry/',
  '/contact-us/',
] as const;

/** 询盘漏斗固定 5 步（stage 顺序不可变；status 一律 todo —— 无真实履约数据不虚构 done / active） */
const FUNNEL_STAGES = ['entry', 'qualify', 'quote', 'sample', 'deal'] as const;
type FunnelStage = (typeof FUNNEL_STAGES)[number];

const FUNNEL_FALLBACK: Record<FunnelStage, { label: string; metric: string; note: string }> = {
  entry: { label: '询盘入口', metric: 'CTA 点击', note: '正文结论块下方 CTA → 询盘着陆页' },
  qualify: { label: '质量分级', metric: '有效 RFQ 占比', note: '按图纸 / MOQ / 认证三项前置过滤零售询价' },
  quote: { label: '响应报价', metric: '24h 核价单', note: '首次响应时效 24 小时，含标准对照与交期' },
  sample: { label: '打样验证', metric: '首件 + 材质报告', note: '客户确认图纸后启动打样' },
  deal: { label: '成交复购', metric: '订单 / 复购率', note: '成交后进入扩单跟踪' },
};

const SLA_HOURS = 24;
const EVENT_RE = /^[a-z][a-z0-9_]{2,39}$/;
const DEFAULT_EVENT = 'rfq_submit';
const DEFAULT_CTA = 'Submit drawings for a 24-hour quotation';
const DEFAULT_ATTRIBUTION = 'AI 引用 + 自然搜索（自动配置）';

const strList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => String(item)) : [];

const PROMPT_SYSTEM = `你是 B2B 工业品独立站的高转化询盘路径架构师。你会收到某品牌官网一个已入库页面（content）的标题、可摘录块摘要、关联的真实采购需求（demands）、事实证据（evidences）与该站点真实存在的询盘着陆页地址（landingUrl）。请为该页面定制询盘承接动作，只输出一个 JSON 对象，禁止编造页面没有的数字、认证、客户或承诺：
{
  "cta": string,          // 英文行动号召，≤ 40 字符，动词开头，与页面主题强相关（如 "Get a 24-hour CNC quote"）
  "event": string,        // 转化事件名，snake_case，[a-z0-9_] 3-40 字符（如 rfq_submit / quote_request）
  "attribution": string,  // 归因口径说明，≤ 60 字（如 "AI 引用 + 自然搜索"）
  "funnel": [             // 必须严格 5 项，stage 依次为 entry / qualify / quote / sample / deal
    { "stage": "entry",   "label": string, "metric": string, "note": string },
    { "stage": "qualify", "label": string, "metric": string, "note": string },
    { "stage": "quote",   "label": string, "metric": string, "note": string },
    { "stage": "sample",  "label": string, "metric": string, "note": string },
    { "stage": "deal",    "label": string, "metric": string, "note": string }
  ]
}
硬性规则：
1. 不要输出 url / landingUrl / slaHours / status 字段（由系统按真实探测与 SLA 24h 固定写入）。
2. funnel 必须恰好 5 项且 stage 顺序不可变；每项 label / metric / note 必填，note ≤ 60 字（中文）。
3. 不得虚构转化数据（不要说已有多少询盘 / 成交）。
4. 不要输出 markdown、不要写任何解释文字。`;

/** 结构化校验：必须为对象 + cta 非空字符串 + funnel 为长度 5 的数组（不通过则触发 _llm 一次修正重试） */
function validateConversion(value: unknown): string | null {
  if (!isRecord(value)) return '顶层必须是 JSON 对象';
  if (asString(value.cta) === '') return 'cta 必须是非空字符串';
  if (!Array.isArray(value.funnel) || value.funnel.length !== 5) return 'funnel 必须是长度 5 的数组';
  return null;
}

type FunnelStep = { stage: string; label: string; status: string; metric: string; note: string };

/** 把 AI 的 funnel 对齐成固定 5 步结构（缺项用固定骨架补齐，status 强制 todo） */
function normalizeFunnel(raw: unknown): FunnelStep[] {
  const byStage = new Map<string, Record<string, unknown>>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!isRecord(item)) continue;
      const stage = asString(item.stage).toLowerCase().replace(/\s+/g, '');
      if (stage === '' || byStage.has(stage)) continue;
      byStage.set(stage, item);
    }
  }
  return FUNNEL_STAGES.map((stage): FunnelStep => {
    const found = byStage.get(stage);
    const fallback = FUNNEL_FALLBACK[stage];
    const label = found === undefined ? '' : asString(found.label);
    const metric = found === undefined ? '' : asString(found.metric);
    const note = found === undefined ? '' : asString(found.note);
    return {
      stage,
      label: label.slice(0, 60) || fallback.label,
      status: 'todo',
      metric: metric.slice(0, 80) || fallback.metric,
      note: note.slice(0, 200) || fallback.note,
    };
  });
}

/** 全站询盘着陆页真实探测：命中首个 2xx/3xx（fetchProbe 已内置 checkHost，仅探测同源候选路径） */
async function detectLandingPage(origin: string): Promise<{ landingUrl: string; probed: boolean }> {
  for (const candidate of LANDING_CANDIDATES) {
    let url: string;
    try {
      const built = new URL(candidate, origin);
      if (built.origin !== origin) continue;
      url = built.toString();
    } catch {
      continue;
    }
    const probe = await fetchProbe(url, { timeoutMs: 6_000, maxBytes: 512 * 1024 });
    if (probe.ok && probe.httpStatus < 400) return { landingUrl: url, probed: true };
  }
  return { landingUrl: `${origin}/contact/`, probed: false };
}

// ───────────────────────── 主入口 ─────────────────────────

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const body = await readJson(context.request);
    const projectId = asString(body.projectId);
    const contentId = asString(body.contentId);
    if (projectId === '') throw new ApiError(400, 'projectId 必填');
    if (contentId === '') throw new ApiError(400, 'contentId 必填');
    const project = await requireProject(db, projectId);

    const contentRow = await db
      .prepare(
        `SELECT ${RECORD_COLUMNS} FROM module_records
         WHERE project_id = ?1 AND module_id = 'contents' AND id = ?2`,
      )
      .bind(projectId, contentId)
      .first<ModuleRecordRow>();
    if (contentRow === null) throw new ApiError(404, `内容记录不存在：${contentId}`);
    const content = serializeRecord(contentRow);

    const targetUrl = asString(content.url);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      throw new ApiError(422, `该 content 的 url 非法：${targetUrl === '' ? '(空)' : targetUrl}`);
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new ApiError(422, `该 content 的 url 只允许 http(s)：${targetUrl}`);
    }

    // ── 关联记录：citations（判定是否被引用）+ demands / evidences（AI 上下文） ──
    const relatedResult = await db
      .prepare(
        `SELECT ${RECORD_COLUMNS} FROM module_records
         WHERE project_id = ?1 AND module_id IN ('citations', 'demands', 'evidences')`,
      )
      .bind(projectId)
      .all<ModuleRecordRow>();
    const related = (relatedResult.results ?? []).map(serializeRecord);
    const ofModule = (moduleId: string): Record<string, unknown>[] =>
      related.filter((row) => asString(row.moduleId) === moduleId);

    const allDemands = ofModule('demands');
    const allEvidences = ofModule('evidences');
    const warnings: string[] = [];

    // conversion-leak 判定口径与 detectBreakpoints 完全一致：citations.cited === true 且 contentIds 含该 content
    const citedCitations = ofModule('citations').filter(
      (row) => row.cited === true && strList(row.contentIds).includes(contentId),
    );
    if (citedCitations.length === 0) {
      return json({
        ok: true,
        contentId,
        cited: false,
        skipped: true,
        reason: 'not-cited',
        warnings: ['该内容在 citations 中无 cited=true 记录：不生成 actions（避免为无引用内容写入转化动作）'],
      });
    }

    const env = context.env as IngestEnv;
    const aiCfg = resolveAiConfig(env);
    if (aiCfg === null) {
      throw new ApiError(503, 'AI_API_KEY 未配置：无法生成 RFQ 承接配置（未写入任何数据）');
    }

    const contentTitle = asString(content.title) || parsedUrl.pathname || targetUrl;
    const contentDemandIds = strList(content.demandIds);
    const contentEvidenceIds = strList(content.evidenceIds);
    const demandIdSet = new Set(contentDemandIds);
    const evidenceIdSet = new Set(contentEvidenceIds);
    let demands = allDemands.filter((row) => demandIdSet.has(asString(row.id)));
    if (demands.length === 0 && allDemands.length > 0) {
      demands = allDemands.slice(0, 8);
      warnings.push('该 content 未关联 demands：已回退使用项目内需求作为 CTA 生成上下文');
    }
    let evidences = allEvidences.filter((row) => evidenceIdSet.has(asString(row.id)));
    if (evidences.length === 0 && allEvidences.length > 0) {
      evidences = allEvidences.slice(0, 10);
    }

    // ── 真实着陆页探测（同源候选路径，逐条 fetchProbe；URL 不交给 AI 生成） ──
    const origin = originOf(asString(project.website_url) || targetUrl) ?? parsedUrl.origin;
    const landing = await detectLandingPage(origin);
    const landingUrl = landing.landingUrl;
    if (!landing.probed) {
      warnings.push(
        `未探测到 /rfq/ · /quote/ · /request-a-quote/ · /contact/ 等着陆页：landingUrl 已回退为 ${landingUrl}，请确认该页真实存在`,
      );
    }

    const contentBlocks = (Array.isArray(content.blocks) ? content.blocks.filter(isRecord) : [])
      .map((block) => ({ type: asString(block.type), summary: asString(block.summary) }))
      .filter((block) => block.summary !== '')
      .slice(0, 8);
    const demandItems = demands.slice(0, 8).map((row) => ({
      id: asString(row.id),
      keyword: asString(row.keyword),
      type: asString(row.type),
      text: asString(row.text),
    }));
    const evidenceItems = evidences.slice(0, 10).map((row) => ({
      id: asString(row.id),
      claim: asString(row.claim),
      data: asString(row.data),
      source: asString(row.source),
    }));
    const citedQueries = citedCitations.slice(0, 3).map((row) => ({
      platform: asString(row.platform),
      query: asString(row.query),
    }));
    const brand = asString(project.brand_name) || asString(project.name) || parsedUrl.hostname;

    // ── AI 生成：定制 CTA / event / attribution / 5 步 rfqFunnel ──
    const ai = await callAiJsonWithRepair<Record<string, unknown>>(aiCfg, {
      system: PROMPT_SYSTEM,
      user: JSON.stringify({
        brand,
        site: origin,
        market: asString(project.target_markets),
        business: asString(project.business_description),
        landingUrl,
        slaHours: SLA_HOURS,
        page: {
          title: contentTitle,
          url: targetUrl,
          blocks: contentBlocks,
          schemaTypes: strList(content.schemaTypes),
        },
        demands: demandItems,
        evidences: evidenceItems,
        citedQueries,
      }),
      maxTokens: 2_000,
      temperature: 0.2,
      repairPrompt:
        '请重新输出一个完整 JSON 对象：必须同时包含 cta（非空字符串）/ event / attribution / funnel（恰好 5 项，stage 依次 entry、qualify、quote、sample、deal，每项含 label / metric / note），不要写任何解释文字。',
      validate: (value) => validateConversion(value),
    });
    if (!ai.ok) {
      throw new ApiError(502, `AI 转化配置生成失败（${ai.code}）：${ai.message}（未写入任何数据）`);
    }
    const diag = ai.data;

    // ── 确定性规整：所有 Zod 必填项在此闭合，AI 只提供文案 ──
    const now = nowIso();
    const cta = asString(diag.cta).slice(0, 80) || DEFAULT_CTA;
    const eventRaw = asString(diag.event).toLowerCase().replace(/\s+/g, '_');
    const event = EVENT_RE.test(eventRaw) ? eventRaw : DEFAULT_EVENT;
    const attribution = asString(diag.attribution).slice(0, 120) || DEFAULT_ATTRIBUTION;
    const rfqFunnel = normalizeFunnel(diag.funnel);
    const period = now.slice(0, 7);
    const title = `${contentTitle} · RFQ 询盘承接`.slice(0, 160);

    const actionId = await stableId('actions', targetUrl, contentId);
    const payload = {
      title,
      contentIds: [contentId],
      cta,
      landingUrl,
      event,
      attribution,
      // metric 是 actionsSchema 中唯一无 default 的必填对象字段：四项显式 null（不虚构转化数据）
      metric: { ctr: null, dwell: null, conv: null, repeat: null },
      period,
      slaHours: SLA_HOURS,
      rfqFunnel,
      fixture: false,
      // 溯源字段（schemas 的 catchall 放行，与 verify-content 写 indexations / citations 同口径）
      source: 'generate-action',
      contentId,
      pageUrl: targetUrl,
      landingProbed: landing.probed,
    };

    await db.batch([
      upsertRecordStatement(db, { projectId, module: 'actions', id: actionId, now, payload }),
    ]);
    await touchProject(db, projectId);

    return json({
      ok: true,
      contentId,
      cited: true,
      skipped: false,
      action: {
        id: actionId,
        title,
        cta,
        landingUrl,
        event,
        attribution,
        period,
        slaHours: SLA_HOURS,
        rfqFunnel,
        landingProbed: landing.probed,
      },
      warnings,
    });
  });
}
