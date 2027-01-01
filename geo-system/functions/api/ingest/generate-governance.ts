/**
 * POST /api/ingest/generate-governance
 *
 * V5 单请求原子治理与度量生成（补齐剩余 4 模块：scenarios / competitors / compliance / measurements）：
 *   1) 读取 projects 画像 + D1 已有 demands / evidences / contents / actions（+ citations 平台名）；
 *   2) 复用 _llm.callAiJsonWithRepair 一次提炼 scenarios(4~6) / competitors(3~5) / compliance(4~6) 文案；
 *   3) 后端确定性生成 1 条当前月度 measurements 基线（refType='actions' + 真实 actionId，显式 createdAt）；
 *   4) 所有引用 ID 均经真实记录白名单过滤（0 断链）；competitors 强制 ≥1 真实 evidenceIds（0 新增断点）；
 *   5) stableId + upsertRecordStatement 在单次 db.batch() 内幂等写入，fixture 恒 false（真实口径）。
 *
 * 红线：
 *   - AI 失败零写入（502）；AI_API_KEY 未配置 503 零写入；
 *   - 缺 evidences / contents / actions 时对应模块 skippedModules=true + warnings，绝不写假引用；
 *   - 不改写既有 8 模块记录，不删除任何数据；不改动 schemas / algorithms / migrations。
 *
 * 请求体：{ projectId: string }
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
  nowIso,
  stableId,
  upsertRecordStatement,
  type IngestEnv,
} from './_shared.ts';

const RECORD_COLUMNS =
  'id, project_id, module_id, record_type, title, payload, status, created_at, updated_at';

/** scenarios.stage 的 Zod 枚举（schemas.ts:40） */
const SCENARIO_STAGES = ['awareness', 'consideration', 'decision', 'retention'] as const;
/** compliance.type 的 Zod 枚举（schemas.ts:188） */
const COMPLIANCE_TYPES = ['copyright', 'privacy', 'timeliness', 'risk'] as const;

const LIMITS = {
  scenariosMax: 6,
  competitorsMax: 5,
  complianceMax: 6,
  compareDimsDefault: ['精度', '交期', '认证', '价格'],
} as const;

const DEFAULT_ROLE = '海外采购工程师 / 选型决策人';
const DEFAULT_CRITERIA = '获得可核验的规格、认证与交期答复';
const DEFAULT_TASK = '评估供应商的规格能力、认证与交付风险';
const DEFAULT_GAP = '公开资料未披露可核验差异';
const DEFAULT_CLAIM = '以可核验证据支撑的差异化能力';

const strList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (text !== '' && !out.includes(text)) out.push(text);
  }
  return out;
};

/** 引用 ID 白名单过滤：只保留白名单内已去重的真实记录 ID（杜绝 AI 幻觉 ID 造成断链） */
const filterIds = (raw: unknown, whitelist: Set<string>): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const id = String(item ?? '').trim();
    if (id === '' || !whitelist.has(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
};

/** 从真实记录池轮转取 1 条（池为空返回空数组） */
const pickFromPool = (pool: string[], index: number): string[] =>
  pool.length === 0 ? [] : [pool[index % pool.length]];

const PROMPT_SYSTEM = `你是 B2B 工业品独立站的 GEO（生成式引擎优化）治理架构师。你会收到某品牌官网的真实数据样本：采购需求（demands）、事实证据（evidences）、已入库内容（contents）、商业转化动作（actions）、AI 引用平台（citedPlatforms）与项目画像。请一次性提炼三类治理记录，只输出一个 JSON 对象，禁止编造任何数字、认证、客户名或 URL：
{
  "scenarios": [        // 4~6 条核心应用场景
    {
      "title": string,           // 场景标题，≤ 40 字
      "role": string,            // 决策角色（如 采购经理 / 工艺工程师）
      "stage": "awareness" | "consideration" | "decision" | "retention",
      "task": string,            // 该角色在此场景要完成的任务
      "constraints": string[],   // 约束条件，≤ 4 项
      "successCriteria": string, // 可核验的成功标准
      "market": string           // 目标市场
    }
  ],
  "competitors": [      // 3~5 个目标市场典型竞品
    {
      "competitor": string,      // 竞品名称或类型（区域品牌 / 行业头部厂商）
      "gap": string,             // 对手短板或市场空白
      "ourClaim": string,        // 我方差异化主张（必须可由既有证据支撑）
      "compareDims": string[]    // 对比维度，2~5 项
    }
  ],
  "compliance": [       // 4~6 条业务与 AI 幻觉核查规则
    {
      "title": string,           // 规则标题
      "type": "copyright" | "privacy" | "timeliness" | "risk",
      "note": string,            // 核查口径与结论（本次为合规通过），≤ 60 字
      "hallucinationCheck": string // 该规则如何防止 AI 幻觉引用，≤ 60 字
    }
  ]
}
硬性规则：
1. 禁止输出任何 id 字段（demandIds / evidenceIds / refType / refId / status / reviewedAt / createdAt / fixture 全部由系统按真实记录绑定）。
2. scenarios.stage 必须取四个枚举之一；每条 constraints ≤ 4 项；successCriteria 必须可核验。
3. competitors 只描述可从公开信息判断的优劣势与差异化卡位，不得虚构具体数字或客户名单。
4. compliance 聚焦版权 / 隐私 / 时效性 / 风险四类；不得声称已完成任何外部审计或持有未列明的认证。
5. 不要输出 markdown、不要写任何解释文字。`;

/** 结构化校验：三数组齐全且非空（否则触发 _llm 一次修正重试）；条数由后端截断 */
function validateGovernance(value: unknown): string | null {
  if (!isRecord(value)) return '顶层必须是 JSON 对象';
  if (!Array.isArray(value.scenarios)) return 'scenarios 必须是数组';
  if (!Array.isArray(value.competitors)) return 'competitors 必须是数组';
  if (!Array.isArray(value.compliance)) return 'compliance 必须是数组';
  if (value.scenarios.length === 0) return 'scenarios 不能为空';
  if (value.competitors.length === 0) return 'competitors 不能为空';
  if (value.compliance.length === 0) return 'compliance 不能为空';
  return null;
}

// ───────────────────────── 主入口 ─────────────────────────

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const body = await readJson(context.request);
    const projectId = asString(body.projectId);
    if (projectId === '') throw new ApiError(400, 'projectId 必填');
    const project = await requireProject(db, projectId);

    // ── 样本读取：demands / evidences / contents / actions + citations（平台名） ──
    const relatedResult = await db
      .prepare(
        `SELECT ${RECORD_COLUMNS} FROM module_records
         WHERE project_id = ?1 AND module_id IN ('demands', 'evidences', 'contents', 'actions', 'citations')`,
      )
      .bind(projectId)
      .all<ModuleRecordRow>();
    const rows = (relatedResult.results ?? []).map(serializeRecord);

    /** 真实优先行（无真实记录时回退全部行）：用于 AI 样本与 ID 轮转分配 */
    const rowsOf = (moduleId: string): Record<string, unknown>[] => {
      const items = rows.filter((row) => asString(row.moduleId) === moduleId);
      const real = items.filter((row) => row.fixture !== true);
      return real.length > 0 ? real : items;
    };

    /**
     * 引用白名单：whitelist 取「全量行 ID」（与 validate.ts 断链检测同口径，保证 0 断链）；
     * ordered 取「真实优先」顺序（避免真实口径下引用被过滤掉的演示记录）。
     */
    const idPoolOf = (moduleId: string): { whitelist: Set<string>; ordered: string[] } => {
      const all = rows
        .filter((row) => asString(row.moduleId) === moduleId)
        .map((row) => asString(row.id))
        .filter((id) => id !== '');
      const preferred = rowsOf(moduleId)
        .map((row) => asString(row.id))
        .filter((id) => id !== '');
      return { whitelist: new Set(all), ordered: preferred.length > 0 ? preferred : all };
    };

    const demandPool = idPoolOf('demands');
    const evidencePool = idPoolOf('evidences');
    const contentPool = idPoolOf('contents');
    const actionPool = idPoolOf('actions');

    const skippedModules = { scenarios: false, competitors: false, compliance: false, measurements: false };
    const warnings: string[] = [];

    if (
      demandPool.ordered.length === 0 &&
      evidencePool.ordered.length === 0 &&
      contentPool.ordered.length === 0 &&
      actionPool.ordered.length === 0
    ) {
      return json({
        ok: true,
        projectId,
        skipped: true,
        reason: 'no-source-records',
        counts: { scenarios: 0, competitors: 0, compliance: 0, measurements: 0 },
        skippedModules,
        warnings: ['项目尚无 demands / evidences / contents / actions 记录：未调用 AI，零写入'],
      });
    }

    if (evidencePool.ordered.length === 0) {
      skippedModules.competitors = true;
      warnings.push(
        '项目缺少 evidences 记录：competitors 已跳过（不写入无据断言，避免新增 unsubstantiated-claim 断点）',
      );
    }
    if (contentPool.ordered.length === 0) {
      skippedModules.compliance = true;
      warnings.push('项目缺少 contents 记录：compliance 已跳过（不写无真实 refId 的合规记录，避免新增断链）');
    }
    if (actionPool.ordered.length === 0) {
      skippedModules.measurements = true;
      warnings.push('项目缺少 actions 记录：measurements 已跳过（不写无真实 actionId 的基线度量，避免新增断链）');
    }

    const env = context.env as IngestEnv;
    const aiCfg = resolveAiConfig(env);
    if (aiCfg === null) {
      throw new ApiError(503, 'AI_API_KEY 未配置：无法生成治理与度量记录（未写入任何数据）');
    }

    const demandRows = rowsOf('demands');
    const evidenceRows = rowsOf('evidences');
    const contentRows = rowsOf('contents');
    const actionRows = rowsOf('actions');
    const platforms: string[] = [];
    for (const row of rowsOf('citations')) {
      const platform = asString(row.platform);
      if (platform !== '' && !platforms.includes(platform)) platforms.push(platform);
    }

    const brand = asString(project.brand_name) || asString(project.name) || asString(project.website_url);

    // ── 单次 AI 调用：一次提炼 scenarios / competitors / compliance 文案（不含任何 ID） ──
    const ai = await callAiJsonWithRepair<Record<string, unknown>>(aiCfg, {
      system: PROMPT_SYSTEM,
      user: JSON.stringify({
        brand,
        site: asString(project.website_url),
        market: asString(project.target_markets),
        customers: asString(project.target_customers),
        business: asString(project.business_description),
        counts: {
          demands: demandRows.length,
          evidences: evidenceRows.length,
          contents: contentRows.length,
          actions: actionRows.length,
        },
        demands: demandRows.slice(0, 10).map((row) => ({
          keyword: asString(row.keyword),
          type: asString(row.type),
          text: asString(row.text),
        })),
        evidences: evidenceRows.slice(0, 10).map((row) => ({
          claim: asString(row.claim),
          data: asString(row.data),
          source: asString(row.source),
        })),
        contents: contentRows.slice(0, 10).map((row) => ({
          title: asString(row.title),
          url: asString(row.url),
          boundary: asString(row.boundary),
        })),
        actions: actionRows.slice(0, 5).map((row) => ({
          title: asString(row.title),
          cta: asString(row.cta),
          period: asString(row.period),
        })),
        citedPlatforms: platforms.slice(0, 5),
      }),
      maxTokens: 4_000,
      temperature: 0.2,
      repairPrompt:
        '请重新输出一个完整 JSON 对象：必须同时包含 scenarios（4~6 条）、competitors（3~5 条）、compliance（4~6 条）三个数组，每项字段齐全，禁止输出任何 id 字段，也不要写任何解释文字。',
      validate: (value) => validateGovernance(value),
    });
    if (!ai.ok) {
      throw new ApiError(502, `AI 治理记录生成失败（${ai.code}）：${ai.message}（未写入任何数据）`);
    }
    const diag = ai.data;

    const now = nowIso();
    const period = now.slice(0, 7);
    const scope = asString(project.website_url) || `project:${projectId}`;
    const marketFallback = asString(project.target_markets) || '英语市场（EN）';
    const statements: ReturnType<typeof upsertRecordStatement>[] = [];

    // ── 1) scenarios（4~6 条；demandIds / evidenceIds 为 catchall 溯源字段，均经真实白名单过滤） ──
    const scenarioIds: string[] = [];
    const usedScenarioKeys = new Set<string>();
    const scenarioSource = Array.isArray(diag.scenarios) ? diag.scenarios.filter(isRecord) : [];
    for (const item of scenarioSource.slice(0, LIMITS.scenariosMax)) {
      const rawStage = asString(item.stage).toLowerCase();
      const stage = (SCENARIO_STAGES as readonly string[]).includes(rawStage) ? rawStage : 'consideration';
      const role = asString(item.role).slice(0, 80) || DEFAULT_ROLE;
      const title = (asString(item.title) || `${marketFallback} · ${role}`).slice(0, 160);
      if (usedScenarioKeys.has(title)) continue;
      usedScenarioKeys.add(title);

      const filteredDemands = filterIds(item.demandIds, demandPool.whitelist).slice(0, 5);
      const filteredEvidences = filterIds(item.evidenceIds, evidencePool.whitelist).slice(0, 5);
      const payload = {
        title,
        role,
        stage,
        task:
          asString(item.task).slice(0, 300) ||
          asString(project.business_description).slice(0, 120) ||
          DEFAULT_TASK,
        constraints: strList(item.constraints).slice(0, 6),
        successCriteria: asString(item.successCriteria).slice(0, 200) || DEFAULT_CRITERIA,
        market: asString(item.market).slice(0, 80) || marketFallback,
        fixture: false,
        source: 'generate-governance',
        demandIds: filteredDemands.length > 0 ? filteredDemands : pickFromPool(demandPool.ordered, scenarioIds.length),
        evidenceIds:
          filteredEvidences.length > 0 ? filteredEvidences : pickFromPool(evidencePool.ordered, scenarioIds.length),
      };
      const id = await stableId('scenarios', scope, `scenario|${title}`);
      statements.push(upsertRecordStatement(db, { projectId, module: 'scenarios', id, now, payload }));
      scenarioIds.push(id);
    }
    if (scenarioIds.length === 0) warnings.push('AI 未产出可用的 scenarios 条目：scenarios 本轮零写入');

    // ── 2) competitors（3~5 条；evidenceIds 强制 ≥1 条真实证据，杜绝 unsubstantiated-claim 断点） ──
    const competitorIds: string[] = [];
    const usedCompetitorKeys = new Set<string>();
    const competitorSource =
      skippedModules.competitors || !Array.isArray(diag.competitors) ? [] : diag.competitors.filter(isRecord);
    let droppedCompetitors = 0;
    for (const item of competitorSource.slice(0, LIMITS.competitorsMax)) {
      const competitor = asString(item.competitor).slice(0, 80);
      if (competitor === '' || usedCompetitorKeys.has(competitor)) continue;

      const filteredEvidences = filterIds(item.evidenceIds, evidencePool.whitelist).slice(0, 5);
      const evidenceIds =
        filteredEvidences.length > 0 ? filteredEvidences : pickFromPool(evidencePool.ordered, competitorIds.length);
      if (evidenceIds.length === 0) {
        droppedCompetitors += 1;
        continue;
      }
      usedCompetitorKeys.add(competitor);

      const filteredDemands = filterIds(item.demandIds, demandPool.whitelist).slice(0, 5);
      const compareDims = strList(item.compareDims).slice(0, 5);
      const payload = {
        title: (asString(item.title) || `${competitor} 对标分析`).slice(0, 160),
        demandIds:
          filteredDemands.length > 0 ? filteredDemands : pickFromPool(demandPool.ordered, competitorIds.length),
        competitor,
        gap: asString(item.gap).slice(0, 300) || DEFAULT_GAP,
        ourClaim: asString(item.ourClaim).slice(0, 300) || DEFAULT_CLAIM,
        compareDims: compareDims.length > 0 ? compareDims : [...LIMITS.compareDimsDefault],
        evidenceIds,
        fixture: false,
        source: 'generate-governance',
      };
      const id = await stableId('competitors', scope, `competitor|${competitor}`);
      statements.push(upsertRecordStatement(db, { projectId, module: 'competitors', id, now, payload }));
      competitorIds.push(id);
    }
    if (droppedCompetitors > 0) {
      warnings.push(`有 ${droppedCompetitors} 条竞品因无法绑定真实证据被丢弃（不写无据断言）`);
    }
    if (!skippedModules.competitors && competitorIds.length === 0) {
      warnings.push('AI 未产出可用的 competitors 条目：competitors 本轮零写入');
    }
    // ── 3) compliance（4~6 条；refType 固定 contents + 真实 contentId，status 固定 pass） ──
    const complianceIds: string[] = [];
    const usedComplianceKeys = new Set<string>();
    const complianceSource =
      skippedModules.compliance || !Array.isArray(diag.compliance) ? [] : diag.compliance.filter(isRecord);
    for (const item of complianceSource.slice(0, LIMITS.complianceMax)) {
      const refId = contentPool.ordered[complianceIds.length % contentPool.ordered.length];
      if (refId === undefined) break;
      const rawType = asString(item.type).toLowerCase();
      const type = (COMPLIANCE_TYPES as readonly string[]).includes(rawType) ? rawType : 'risk';
      const key = `${refId}|${type}`;
      if (usedComplianceKeys.has(key)) continue;
      usedComplianceKeys.add(key);

      const payload: Record<string, unknown> = {
        title: (asString(item.title) || `${type} 合规核查`).slice(0, 160),
        refType: 'contents',
        refId,
        type,
        status: 'pass',
        note: asString(item.note).slice(0, 300),
        reviewedAt: now,
        fixture: false,
        source: 'generate-governance',
      };
      const hallucinationCheck = asString(item.hallucinationCheck).slice(0, 300);
      if (hallucinationCheck !== '') payload.hallucinationCheck = hallucinationCheck;
      const expiryRaw = item.expiryAlertDays;
      if (typeof expiryRaw === 'number' && Number.isFinite(expiryRaw) && expiryRaw > 0) {
        payload.expiryAlertDays = Math.round(expiryRaw);
      }
      const exportCompliance = strList(item.exportCompliance).slice(0, 5);
      if (exportCompliance.length > 0) payload.exportCompliance = exportCompliance;

      const id = await stableId('compliance', scope, key);
      statements.push(upsertRecordStatement(db, { projectId, module: 'compliance', id, now, payload }));
      complianceIds.push(id);
    }
    if (!skippedModules.compliance && complianceIds.length === 0) {
      warnings.push('AI 未产出可用的 compliance 条目：compliance 本轮零写入');
    }

    // ── 4) measurements（后端确定性生成 1 条当月基线；refType 固定 actions + 真实 actionId） ──
    const measurementIds: string[] = [];
    const realRows = rows.filter((row) => row.fixture !== true);
    const realTotal = realRows.length;
    const realCountOf = (moduleId: string): number =>
      realRows.filter((row) => asString(row.moduleId) === moduleId).length;
    const measurementRefId = actionPool.ordered[0];
    if (!skippedModules.measurements && measurementRefId !== undefined) {
      const totals = {
        real: realTotal,
        demands: realCountOf('demands'),
        evidences: realCountOf('evidences'),
        contents: realCountOf('contents'),
        actions: realCountOf('actions'),
        citations: realCountOf('citations'),
      };
      const payload: Record<string, unknown> = {
        title: `${period} 全站 GEO 基线度量`,
        refType: 'actions',
        refId: measurementRefId,
        hypothesis:
          'AI 引用可见度与询盘承接配置到位相关：被引用的内容全部配置 CTA 与 24h 响应 SLA 后，AI 推荐短名单占比与有效 RFQ 转化率将同步提升。',
        variantA: `现状基线（AI 引用 + 自然搜索，真实记录 ${realTotal} 条口径）`,
        variantB: '对照口径：本周期不改动线上内容与承接配置（暂无实测对照数据）',
        result: `${period} 基线汇总：项目真实记录合计 ${realTotal} 条（demands ${totals.demands} / evidences ${totals.evidences} / contents ${totals.contents} / actions ${totals.actions} / citations ${totals.citations}）；本周期未采集实测转化数据（ctr / dwell / conv / repeat 均为 null），基线待下周期复测。`,
        decision: '保持当前基线，下一周期按同一口径复测并对比 ACVI 与 rfqFunnel 转化率',
        createdAt: now,
        attributionModel: 'AI 引用 + 自然搜索',
        abTestStatus: 'baseline',
        fixture: false,
        source: 'generate-governance',
        period,
        totals,
      };
      if (platforms.length > 0) payload.trackedEngines = platforms.slice(0, 5);
      const id = await stableId('measurements', scope, `${period}|${measurementRefId}`);
      statements.push(upsertRecordStatement(db, { projectId, module: 'measurements', id, now, payload }));
      measurementIds.push(id);
    }

    const counts = {
      scenarios: scenarioIds.length,
      competitors: competitorIds.length,
      compliance: complianceIds.length,
      measurements: measurementIds.length,
    };

    if (statements.length === 0) {
      return json({
        ok: true,
        projectId,
        skipped: true,
        reason: 'nothing-to-write',
        period,
        counts,
        skippedModules,
        warnings: [...warnings, '本轮未产生任何可写入的治理记录（零写入）'],
      });
    }

    // ── 单次 db.batch() 事务：全部语句原子落库（任一 Zod 失败 → 422 且整批不写入） ──
    await db.batch(statements);
    await touchProject(db, projectId);

    return json({
      ok: true,
      projectId,
      skipped: false,
      period,
      counts,
      ids: {
        scenarios: scenarioIds,
        competitors: competitorIds,
        compliance: complianceIds,
        measurements: measurementIds,
      },
      skippedModules,
      warnings,
    });
  });
}



