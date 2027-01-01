/**
 * POST /api/ingest/verify-content
 *
 * V3 单条原子检测（收录 + 引用）：读取 D1 中该 content 及其关联 demands / evidences / project 品牌信息 →
 *   1) 真实探测页面（HTTP 状态码 / meta robots / X-Robots-Tag / canonical / JSON-LD）+ robots.txt 对主流
 *      AI 爬虫（GPTBot / OAI-SearchBot / ClaudeBot / PerplexityBot / Googlebot）的放行状态
 *      → 自动生成并幂等写入 indexations（contentIds 关联该 content）；
 *   2) 复用 _llm.callAiJsonWithRepair，基于该 content 关联的真实 demands / evidences 做一轮
 *      AI 选型推荐基线诊断 → 自动生成并幂等写入 citations（contentIds / demandIds 关联）。
 *
 * 幂等：ID = `stableId(module, content.url, 业务键)`，配合 ON CONFLICT (project_id, module_id, id) DO UPDATE。
 *
 * 红线：
 *   - indexations.status 只按真实探测结果写入，绝不伪造 indexed；
 *   - 推荐位（inShortlist / position ∈ {first, listed}）必须有真实 evi-* 证据回链，否则降级为非推荐位；
 *   - 不改写 contents / actions：cited=true 且 actions 无关联时仅在 warnings 提示补齐转化动作。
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
  type D1PreparedStatement,
  type ModuleRecordRow,
} from '../_lib.ts';
import {
  asEnum,
  asString,
  asStringArray,
  callAiJsonWithRepair,
  isRecord,
  resolveAiConfig,
} from '../../on-page-seo-tools/_llm.ts';
import {
  checkAiCrawlers,
  fetchProbe,
  fetchText,
  nowIso,
  stableId,
  upsertRecordStatement,
  type IngestEnv,
} from './_shared.ts';

const FIDELITY = ['exact', 'partial', 'distorted'] as const;
const POSITIONS = ['first', 'listed', 'neutral', 'distorted'] as const;
const SENTIMENTS = ['positive', 'neutral', 'negative'] as const;

type Fidelity = (typeof FIDELITY)[number];
type Position = (typeof POSITIONS)[number];
type IndexStatus = 'indexed' | 'not_indexed' | 'blocked';

const RECORD_COLUMNS =
  'id, project_id, module_id, record_type, title, payload, status, created_at, updated_at';

const strList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((item) => String(item)) : [];

/** canonical 与终态 URL 的宽松比对：忽略协议与尾部斜杠差异 */
function normalizeForCompare(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.hostname.toLowerCase()}${path}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

const PROMPT_SYSTEM = `你是 B2B 供应链独立站的 AI 引用可见度基线诊断员。你会收到某品牌官网一个已入库页面（content）的标题、可摘录块摘要与关联的真实采购需求（demands）、事实证据（evidences）。
请模拟主流 AI 搜索 / 对话平台在回答该采购需求时，对「该品牌 / 该页面」的引用与推荐表现，只输出一个 JSON 对象，禁止编造页面没有的数字、认证或客户：

{
  "platform": string,              // 诊断平台标识，如 "chatgpt-search" / "perplexity"
  "query": string,                 // 采用的采购问法，优先用 demands 中的原文
  "cited": boolean,                // 回答是否引用了本页内容
  "snippet": string,               // 被引用时的摘录要点（≤120 字）；未引用填空串
  "fidelity": "exact|partial|distorted",
  "position": "first|listed|neutral|distorted",
  "sentiment": "positive|neutral|negative",
  "recommendedCount": number,      // 回答里推荐该品牌的次数（0 = 仅作科普背景板）
  "inShortlist": boolean,          // 是否进入商业推荐短名单
  "competitors": [string],         // 同类竞品名称，最多 4 条
  "recommendationReason": string,  // 推荐或未推荐的理由（≤120 字）
  "evidenceIds": [string]          // 支撑推荐的证据 id，只能取自给定 evidences 的 id，不得编造
}

硬性规则：
1. evidenceIds 只能引用给定 evidences 中的 id；没有可用证据必须填空数组 []。
2. cited=false 时 position 填 "neutral"、inShortlist 填 false、recommendedCount 填 0、snippet 填空串。
3. 不要输出 markdown、不要写任何解释文字。`;

/** 结构化校验：必须是对象且 cited 为布尔值（不通过则触发 _llm 的一次修正重试） */
function validateDiagnosis(value: unknown): string | null {
  if (!isRecord(value)) return '顶层必须是 JSON 对象';
  if (typeof value.cited !== 'boolean') return 'cited 必须是布尔值';
  return null;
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

    const env = context.env as IngestEnv;
    const aiCfg = resolveAiConfig(env);
    if (aiCfg === null) {
      throw new ApiError(503, 'AI_API_KEY 未配置：无法生成引用基线诊断（未写入任何数据）');
    }

    const warnings: string[] = [];

    // ── 关联记录：demands / evidences / actions ──
    const relatedResult = await db
      .prepare(
        `SELECT ${RECORD_COLUMNS} FROM module_records
         WHERE project_id = ?1 AND module_id IN ('demands', 'evidences', 'actions')`,
      )
      .bind(projectId)
      .all<ModuleRecordRow>();
    const related = (relatedResult.results ?? []).map(serializeRecord);
    const ofModule = (moduleId: string): Record<string, unknown>[] =>
      related.filter((row) => asString(row.moduleId) === moduleId);

    const allDemands = ofModule('demands');
    const allEvidences = ofModule('evidences');
    const allActions = ofModule('actions');

    const contentDemandIds = strList(content.demandIds);
    const contentEvidenceIds = strList(content.evidenceIds);
    const demandIdSet = new Set(contentDemandIds);
    const evidenceIdSet = new Set(contentEvidenceIds);

    let demands = allDemands.filter((row) => demandIdSet.has(asString(row.id)));
    if (demands.length === 0 && allDemands.length > 0) {
      demands = allDemands.slice(0, 8);
      warnings.push('该 content 未关联 demands：已回退使用项目内需求做诊断（建议补齐 contents.demandIds）');
    }
    let evidences = allEvidences.filter((row) => evidenceIdSet.has(asString(row.id)));
    if (evidences.length === 0 && allEvidences.length > 0) {
      evidences = allEvidences.slice(0, 10);
      warnings.push('该 content 未关联 evidences：已回退使用项目内证据（建议补齐 contents.evidenceIds）');
    }
    if (contentEvidenceIds.length === 0) {
      warnings.push('contents.evidenceIds 为空：unsubstantiated-claim(high) 断点仍会存在，需后续补写 contents');
    }
    if (strList(content.schemaTypes).length === 0) {
      warnings.push('contents.schemaTypes 为空：crawl-deadend(medium) 断点仍会存在，需后续补写 contents');
    }

    // ── indexations 自动检测：HTTP 状态 / robots 声明 / canonical / JSON-LD + robots.txt ──
    const probe = await fetchProbe(targetUrl, { timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024 });

    const issues: string[] = [];
    let indexStatus: IndexStatus = 'indexed';
    const demote = (next: IndexStatus): void => {
      if (indexStatus === 'not_indexed') return;
      if (next === 'not_indexed') indexStatus = 'not_indexed';
      else if (next === 'blocked') indexStatus = 'blocked';
    };

    if (!probe.ok) {
      demote('not_indexed');
      issues.push(`抓取失败（${probe.code}）：${probe.message}`);
    } else {
      if (probe.httpStatus < 200 || probe.httpStatus >= 300) {
        demote('not_indexed');
        issues.push(`HTTP ${probe.httpStatus}`);
      }
      const noindexDecl = [probe.metaRobots, probe.xRobotsTag].filter((value) => value !== '');
      if (noindexDecl.some((value) => /(noindex|none)/i.test(value))) {
        demote('blocked');
        issues.push(`noindex 声明：${noindexDecl.join(' | ')}`);
      }
      if (probe.canonical !== '') {
        let canonicalAbs = probe.canonical;
        try {
          canonicalAbs = new URL(probe.canonical, probe.finalUrl).toString();
        } catch {
          canonicalAbs = probe.canonical;
        }
        if (normalizeForCompare(canonicalAbs) !== normalizeForCompare(probe.finalUrl)) {
          issues.push(`canonical 指向他页：${canonicalAbs}（收录主体非本页）`);
        }
      }
      if (probe.jsonLdTypes.length === 0) {
        issues.push('页面无 JSON-LD 结构声明（application/ld+json）');
      }
    }

    const robotsRes = await fetchText(`${parsedUrl.origin}/robots.txt`, {
      accept: 'text/plain',
      timeoutMs: 5_000,
      maxBytes: 256 * 1024,
    });
    if (!robotsRes.ok) {
      issues.push(`robots.txt 不可读（${robotsRes.code}）：AI 爬虫放行按默认处理`);
    }
    const pagePath = `${parsedUrl.pathname}${parsedUrl.search}`;
    const aiBots = checkAiCrawlers(robotsRes.ok ? robotsRes.text : null, pagePath);
    const blockedBots = aiBots.filter((verdict) => !verdict.allowed);
    if (blockedBots.length > 0) {
      demote('blocked');
      for (const verdict of blockedBots) {
        issues.push(`robots.txt 禁止 ${verdict.bot}（${verdict.rule}）`);
      }
    }

    // ── citations 自动生成：AI 选型推荐基线诊断 ──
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
    const brand = asString(project.brand_name) || asString(project.name) || parsedUrl.hostname;
    const contentTitle = asString(content.title) || parsedUrl.pathname || targetUrl;

    const ai = await callAiJsonWithRepair<Record<string, unknown>>(aiCfg, {
      system: PROMPT_SYSTEM,
      user: JSON.stringify({
        brand,
        site: asString(project.website_url) || parsedUrl.origin,
        market: asString(project.target_markets),
        business: asString(project.business_description),
        page: {
          title: contentTitle,
          url: targetUrl,
          blocks: contentBlocks,
          schemaTypes: strList(content.schemaTypes),
        },
        demands: demandItems,
        evidences: evidenceItems,
      }),
      maxTokens: 2_000,
      temperature: 0.2,
      repairPrompt:
        '请重新输出一个完整 JSON 对象：必须包含 platform / query / cited（布尔值）/ position / inShortlist / recommendedCount / evidenceIds 字段，不要写任何解释文字。',
      validate: (value) => validateDiagnosis(value),
    });
    if (!ai.ok) {
      throw new ApiError(502, `AI 引用基线诊断失败（${ai.code}）：${ai.message}（未写入任何数据）`);
    }
    const diag = ai.data;

    // ── 规整：证据回链严格校验，推荐位必须有真实 evi-* 支撑 ──
    const platform = (asString(diag.platform) || 'ai-baseline').slice(0, 60);
    const query = (
      asString(diag.query) ||
      demandItems[0]?.text ||
      demandItems[0]?.keyword ||
      contentTitle
    ).slice(0, 200);
    const cited = diag.cited === true;
    const fidelity = asEnum<Fidelity>(diag.fidelity, FIDELITY, 'exact');
    const sentiment = asEnum(diag.sentiment, SENTIMENTS, 'neutral');
    let position = asEnum<Position>(diag.position, POSITIONS, 'neutral');
    let inShortlist = diag.inShortlist === true;

    const realEvidenceIds = evidences.map((row) => asString(row.id)).filter((id) => id !== '');
    let evidenceRefs = asStringArray(diag.evidenceIds, 8).filter((id) => realEvidenceIds.includes(id));
    if (evidenceRefs.length === 0 && realEvidenceIds.length > 0) {
      evidenceRefs = realEvidenceIds.slice(0, 8);
      warnings.push('AI 未给出可用 evidenceIds：evidenceRefs 已回填为该 content 的真实关联证据 id');
    }
    if (!cited) {
      position = 'neutral';
      inShortlist = false;
    }
    const wantsRecommendation = inShortlist || position === 'first' || position === 'listed';
    if (wantsRecommendation && evidenceRefs.length === 0) {
      position = 'neutral';
      inShortlist = false;
      warnings.push('无真实证据回链：已降级为非推荐位（避免 recommendation-without-evidence 断点）');
    }
    const rawRecommended =
      typeof diag.recommendedCount === 'number' && Number.isFinite(diag.recommendedCount)
        ? Math.max(0, Math.round(diag.recommendedCount))
        : 0;
    let recommendedCount = cited ? rawRecommended : 0;
    if (cited && (inShortlist || position === 'first' || position === 'listed')) {
      recommendedCount = Math.max(rawRecommended, 1);
    }

    const snippet = asString(diag.snippet).slice(0, 300);
    const competitors = asStringArray(diag.competitors, 6).map((name) => name.slice(0, 80));
    const recommendationReason = asString(diag.recommendationReason).slice(0, 300);

    // conversion-leak 预警：只提示，不伪造 actions
    const hasAction = allActions.some((row) => strList(row.contentIds).includes(contentId));
    if (cited && !hasAction) {
      warnings.push(
        '该内容被判定为已引用，但 actions 中没有关联 CTA / 落地页：conversion-leak(high) 断点会新增，请在 actions 补齐 contentIds / cta / landingUrl / event / period / slaHours',
      );
    }

    // ── 幂等写入：indexations + citations 单事务 ──
    const now = nowIso();
    const indexationId = await stableId('indexations', targetUrl, 'crawl-probe');
    const citationId = await stableId('citations', targetUrl, `${platform}|${query}`);

    const statements: D1PreparedStatement[] = [
      upsertRecordStatement(db, {
        projectId,
        module: 'indexations',
        id: indexationId,
        now,
        payload: {
          title: `${contentTitle} · 收录检测`.slice(0, 160),
          contentIds: [contentId],
          channel: 'http-probe',
          checkAt: now,
          status: indexStatus,
          issues,
          fixture: false,
          url: targetUrl,
          finalUrl: probe.ok ? probe.finalUrl : targetUrl,
          httpStatus: probe.httpStatus,
          canonical: probe.ok ? probe.canonical : '',
          robotsMeta: probe.ok ? probe.metaRobots : '',
          xRobotsTag: probe.ok ? probe.xRobotsTag : '',
          jsonLdTypes: probe.ok ? probe.jsonLdTypes : [],
          aiBots,
          robotsTxt: robotsRes.ok ? 'read' : 'unavailable',
        },
      }),
      upsertRecordStatement(db, {
        projectId,
        module: 'citations',
        id: citationId,
        now,
        payload: {
          title: `${brand} · ${platform} 引用基线`.slice(0, 160),
          contentIds: [contentId],
          platform,
          query,
          cited,
          snippet,
          checkAt: now,
          fidelity,
          position,
          sentiment,
          recommendedCount,
          inShortlist,
          competitors,
          recommendationReason,
          evidenceRefs,
          fixture: false,
          demandIds: demandItems.map((item) => item.id).filter((id) => id !== ''),
          simulated: true,
          brandName: brand,
          source: 'verify-content',
          pageUrl: targetUrl,
        },
      }),
    ];

    await db.batch(statements);
    await touchProject(db, projectId);

    return json({
      ok: true,
      contentId,
      indexation: { id: indexationId, status: indexStatus, issues, aiBots },
      citation: {
        id: citationId,
        platform,
        query,
        cited,
        position,
        inShortlist,
        recommendedCount,
        evidenceRefs,
      },
      warnings,
    });
  });
}

