/**
 * POST /api/ingest/extract-page
 *
 * 单页原子处理：复用 _fetch.fetchTargetPage 取页 → _evidence.buildEvidenceIndex 建块级证据
 * → _llm.callAiJsonWithRepair 单次结构化提炼 → 过 src/lib/schemas.ts 校验 → D1 单事务幂等写入
 * entities / evidences / contents / demands / intents 五模块，并互写 evidenceIds / entityIds /
 * demandIds / intentIds，入库即连成完整 DAG 链路。
 *
 * 幂等：ID = `${prefix}-${sha256(finalUrl|module|业务键).slice(0,10)}`，配合
 * ON CONFLICT (project_id, module_id, id) DO UPDATE，重复抓取不产生重复数据。
 *
 * 请求体：{ projectId: string, url: string, market?: string }
 */
import {
  ApiError,
  dbOf,
  handle,
  json,
  readJson,
  requireProject,
  requireWrite,
  touchProject,
  type ApiContext,
  type D1PreparedStatement,
} from '../_lib.ts';
import { fetchTargetPage } from '../../on-page-seo-tools/_fetch.ts';
import { buildEvidenceIndex, type EvidenceBlock, type EvidenceIndex } from '../../on-page-seo-tools/_evidence.ts';
import { asEnum, asString, asStringArray, callAiJsonWithRepair, isRecord, resolveAiConfig } from '../../on-page-seo-tools/_llm.ts';
import {
  fetchText,
  normalizeKey,
  nowIso,
  stableId,
  upsertRecordStatement,
  type IngestEnv,
} from './_shared.ts';

const ENTITY_TYPES = ['brand', 'author', 'org', 'product'] as const;
const DEMAND_TYPES = ['keyword', 'longtail', 'prompt', 'question'] as const;
const INTENT_TYPES = ['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative'] as const;
const BLOCK_TYPES = ['answer', 'faq', 'table', 'steps', 'definition'] as const;

const MAX = { entities: 6, evidences: 10, demands: 8, intents: 8, contentBlocks: 8 } as const;

const PROMPT_SYSTEM = `你是 B2B 供应链独立站的 GEO 数据提炼员。你会收到一个真实页面的标题、大纲与内容块（带 block id）。
请只依据页面内容产出结构化记录，禁止编造页面没有的数字、认证或客户。

只输出一个 JSON 对象，只能包含这五个顶层字段（entities / evidences / contents / demands / intents）：
{
  "entities": [ { "name": string, "type": "brand|author|org|product", "aliases": [string], "credentials": [string], "sameAs": [string], "description": string } ],
  "evidences": [ { "claim": string, "data": string, "subject": string, "source": string, "blockIds": [string] } ],
  "contents": { "title": string, "blocks": [ { "type": "answer|faq|table|steps|definition", "summary": string } ], "schemaTypes": [string], "boundary": string },
  "demands": [ { "keyword": string, "type": "keyword|longtail|prompt|question", "title": string, "text": string, "market": string } ],
  "intents": [ { "title": string, "intentType": "informational|navigational|transactional|comparative|operational|generative", "task": string, "contentForm": string, "satisfactionCriteria": string, "demandIndex": number } ]
}

硬性规则：
1. evidences 的 blockIds 只能引用给定的 block id；页面没有可引用的块时 blockIds 填 []。
2. entities 只填页面明确出现的组织 / 品牌 / 产品 / 作者，name 必须是页面原文名称。
3. contents 描述本页作为可被 AI 引用内容的形态：blocks 是页面内容块的类型化摘要（最多 8 条）。
4. demands 是真实买家可能会搜的说法（英文优先），最多 8 条，type 按长短尾 / 问法区分。
5. intents 必须通过 demandIndex 指向 demands 数组下标（从 0 开始），最多 8 条。
6. 所有字符串用页面语言原文；不要输出 markdown、不要写解释文字，字段能省则省以保证输出紧凑。`;

interface Overview {
  title: string;
  h1: string;
  headings: string[];
  blocks: { id: string; type: string; headingPath: string[]; text: string }[];
}

function buildOverview(index: EvidenceIndex): Overview {
  const blocks: Overview['blocks'] = [];
  let used = 0;
  for (const block of index.blocks.slice(0, 60)) {
    const text = block.text.length > 300 ? `${block.text.slice(0, 300)}…` : block.text;
    if (used + text.length > 7_000) break;
    used += text.length;
    blocks.push({ id: block.id, type: block.type, headingPath: block.headingPath.slice(-2), text });
  }
  return {
    title: index.title,
    h1: index.h1,
    headings: index.headings.slice(0, 30).map((h) => `H${h.level} ${h.text}`),
    blocks,
  };
}

/** 结构化校验：顶层五字段齐全且类型正确，总条目大于 0（不通过则触发 _llm 的一次修正重试） */
function validateExtract(value: unknown): string | null {
  if (!isRecord(value)) return '顶层必须是 JSON 对象';
  const entities = value.entities;
  const evidences = value.evidences;
  const contents = value.contents;
  const demands = value.demands;
  const intents = value.intents;
  if (!Array.isArray(entities)) return 'entities 必须是数组';
  if (!Array.isArray(evidences)) return 'evidences 必须是数组';
  if (!isRecord(contents)) return 'contents 必须是对象';
  if (!Array.isArray(demands)) return 'demands 必须是数组';
  if (!Array.isArray(intents)) return 'intents 必须是数组';
  const total = entities.length + evidences.length + demands.length + intents.length;
  if (total === 0) return '五个字段全部为空，至少需要 evidences 或 entities';
  return null;
}

// ───────────────────────── 页面日期兜底 ─────────────────────────

const dateOf = (html: string, pattern: RegExp): string => {
  const match = pattern.exec(html);
  if (match === null) return '';
  const parsed = new Date(match[1].trim());
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
};

/** 页面发布 / 更新时间（缺失由调用方回退到抓取日） */
function pageDates(html: string): { publishedAt: string; updatedAt: string } {
  const publishedAt =
    dateOf(html, /<meta[^>]+(?:property|name)\s*=\s*["']article:published_time["'][^>]*content\s*=\s*["']([^"']+)["']/i) ||
    dateOf(html, /"datePublished"\s*:\s*"([^"]+)"/i);
  const updatedAt =
    dateOf(
      html,
      /<meta[^>]+(?:property|name)\s*=\s*["'](?:article:modified_time|og:updated_time)["'][^>]*content\s*=\s*["']([^"']+)["']/i,
    ) || dateOf(html, /"dateModified"\s*:\s*"([^"]+)"/i);
  return { publishedAt, updatedAt };
}

// ───────────────────────── 主入口 ─────────────────────────

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const body = await readJson(context.request);
    const projectId = asString(body.projectId);
    const targetUrl = asString(body.url);
    if (projectId === '') throw new ApiError(400, 'projectId 必填');
    if (targetUrl === '') throw new ApiError(400, 'url 必填');
    await requireProject(db, projectId);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(/^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`);
    } catch {
      throw new ApiError(400, `url 非法：${targetUrl}`);
    }
    const pathInput = `${parsedUrl.pathname}${parsedUrl.search}`;

    // 取页：主路径复用 V1 的 fetchTargetPage（同口径安全限制）；
    // 失败时用 fetchText 按原始 URL 兜底（fetchTargetPage 会把路径统一补尾斜杠，部分站点原文 URL 才能命中）
    let html = '';
    let finalUrl = '';
    const page = await fetchTargetPage(parsedUrl.origin, pathInput);
    if (page.ok) {
      html = page.html;
      finalUrl = page.finalUrl;
    } else {
      const fallback = await fetchText(targetUrl, { timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024 });
      if (!fallback.ok) {
        throw new ApiError(502, `页面抓取失败（${page.code}/${fallback.code}）：${page.message}`);
      }
      html = fallback.text;
      finalUrl = fallback.finalUrl;
    }

    const index = buildEvidenceIndex(html);
    const blockById = new Map(index.blocks.map((block): [string, EvidenceBlock] => [block.id, block]));

    const env = context.env as IngestEnv;
    const aiCfg = resolveAiConfig(env);
    if (aiCfg === null) {
      throw new ApiError(503, 'AI_API_KEY 未配置：无法提炼结构化记录（未写入任何数据）');
    }

    const ai = await callAiJsonWithRepair<Record<string, unknown>>(aiCfg, {
      system: PROMPT_SYSTEM,
      user: JSON.stringify({
        url: finalUrl,
        market: asString(body.market),
        page: buildOverview(index),
      }),
      maxTokens: 6_000,
      temperature: 0.2,
      repairPrompt:
        '请补齐 entities / evidences / contents / demands / intents 五个顶层字段（数组 / 对象类型不可省略）后重新输出完整 JSON 对象。',
      validate: (value) => validateExtract(value),
    });
    if (!ai.ok) {
      throw new ApiError(502, `AI 提炼失败（${ai.code}）：${ai.message}`);
    }
    const data = ai.data;
    const warnings: string[] = [];
    const now = nowIso();
    const today = now.slice(0, 10);
    const dates = pageDates(html);
    const publishedAt = dates.publishedAt === '' ? today : dates.publishedAt;
    const updatedAt = dates.updatedAt === '' ? today : dates.updatedAt;
    const market = asString(body.market);

    const statements: D1PreparedStatement[] = [];
    const contentId = await stableId('contents', finalUrl, 'page');

    // ── entities：页面明确出现的品牌 / 组织 / 产品 / 作者 ──
    const entities: {
      id: string;
      name: string;
      type: string;
      aliases: string[];
      credentials: string[];
      sameAs: string[];
      description: string;
    }[] = [];
    const entitySeen = new Set<string>();
    const entitiesRaw = Array.isArray(data.entities) ? data.entities.filter(isRecord) : [];
    for (const raw of entitiesRaw) {
      if (entities.length >= MAX.entities) break;
      const name = asString(raw.name);
      if (name === '') continue;
      const type = asEnum(raw.type, ENTITY_TYPES, 'org');
      const key = normalizeKey(`${name}|${type}`);
      if (key === '' || entitySeen.has(key)) continue;
      entitySeen.add(key);
      entities.push({
        id: await stableId('entities', finalUrl, key),
        name: name.slice(0, 120),
        type,
        aliases: asStringArray(raw.aliases, 6),
        credentials: asStringArray(raw.credentials, 6),
        sameAs: asStringArray(raw.sameAs, 4),
        description: asString(raw.description).slice(0, 300),
      });
    }
    const entityIds = entities.map((entity) => entity.id);

    // ── evidences：结论 + 可回溯的真实页面块（block id 必须存在于本次证据索引） ──
    const evidences: { id: string; claim: string; data: string; subject: string; source: string }[] = [];
    const evidenceSeen = new Set<string>();
    const evidencesRaw = Array.isArray(data.evidences) ? data.evidences.filter(isRecord) : [];
    for (const raw of evidencesRaw) {
      if (evidences.length >= MAX.evidences) break;
      const claim = asString(raw.claim);
      if (claim === '') continue;
      const key = normalizeKey(claim);
      if (key === '' || evidenceSeen.has(key)) continue;
      evidenceSeen.add(key);
      const cited = asStringArray(raw.blockIds, 4).filter((id) => blockById.has(id));
      if (cited.length === 0) {
        warnings.push(`证据「${claim.slice(0, 60)}」未引用有效证据块，已按页面正文入库`);
      }
      const first = cited.length > 0 ? blockById.get(cited[0]) : undefined;
      const heading = first !== undefined && first.headingPath.length > 0
        ? first.headingPath[first.headingPath.length - 1]
        : '';
      const sourceLabel = first === undefined ? 'page' : `${first.type}${heading === '' ? '' : `:${heading}`}`;
      evidences.push({
        id: await stableId('evidences', finalUrl, claim),
        claim: claim.slice(0, 300),
        data: asString(raw.data).slice(0, 300),
        subject: asString(raw.subject) || (index.title || index.h1 || finalUrl).slice(0, 120),
        source: asString(raw.source) || sourceLabel,
      });
    }
    const evidenceIds = evidences.map((evidence) => evidence.id);

    // ── demands：真实买家搜索说法 ──
    const demands: { id: string; keyword: string; type: string; title: string; text: string }[] = [];
    const demandSeen = new Set<string>();
    const demandsRaw = Array.isArray(data.demands) ? data.demands.filter(isRecord) : [];
    for (const raw of demandsRaw) {
      if (demands.length >= MAX.demands) break;
      const keyword = asString(raw.keyword) || asString(raw.title);
      if (keyword === '') continue;
      const key = normalizeKey(keyword);
      if (key === '' || demandSeen.has(key)) continue;
      demandSeen.add(key);
      demands.push({
        id: await stableId('demands', finalUrl, key),
        keyword: keyword.slice(0, 160),
        type: asEnum(raw.type, DEMAND_TYPES, 'keyword'),
        title: (asString(raw.title) || keyword).slice(0, 160),
        text: (asString(raw.text) || keyword).slice(0, 400),
      });
    }
    const demandIds = demands.map((demand) => demand.id);

    // ── intents：分析意图，通过 demandIndex 挂到本页 demands ──
    const intents: {
      id: string;
      title: string;
      intentType: string;
      task: string;
      contentForm: string;
      satisfactionCriteria: string;
      demandIds: string[];
    }[] = [];
    const intentSeen = new Set<string>();
    const intentsRaw = Array.isArray(data.intents) ? data.intents.filter(isRecord) : [];
    for (const raw of intentsRaw) {
      if (intents.length >= MAX.intents) break;
      const title = asString(raw.title) || asString(raw.task);
      if (title === '') continue;
      const key = normalizeKey(title);
      if (key === '' || intentSeen.has(key)) continue;
      intentSeen.add(key);
      const rawIndex =
        typeof raw.demandIndex === 'number' ? raw.demandIndex : Number.parseInt(String(raw.demandIndex ?? ''), 10);
      const linked =
        Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < demandIds.length ? [demandIds[rawIndex]] : [];
      intents.push({
        id: await stableId('intents', finalUrl, key),
        title: title.slice(0, 160),
        intentType: asEnum(raw.intentType, INTENT_TYPES, 'informational'),
        task: asString(raw.task).slice(0, 300),
        contentForm: asString(raw.contentForm).slice(0, 200),
        satisfactionCriteria: asString(raw.satisfactionCriteria).slice(0, 300),
        demandIds: linked,
      });
    }
    const intentIds = intents.map((intent) => intent.id);

    // ── contents：本页作为可被 AI 引用内容的形态 ──
    const contentRaw = isRecord(data.contents) ? data.contents : {};
    const contentBlocks = (Array.isArray(contentRaw.blocks) ? contentRaw.blocks.filter(isRecord) : [])
      .map((block) => ({
        type: asEnum(block.type, BLOCK_TYPES, 'answer'),
        summary: asString(block.summary).slice(0, 300),
      }))
      .filter((block) => block.summary !== '')
      .slice(0, MAX.contentBlocks);
    const contentTitle = (asString(contentRaw.title) || index.title || index.h1 || finalUrl).slice(0, 160);
    const contentBoundary = asString(contentRaw.boundary) || '自动抓取入库，未经人工复核';
    const contentSchemaTypes = asStringArray(contentRaw.schemaTypes, 8);

    // ── 入库语句（全部过 schemas.ts 校验；ID 确定性 + ON CONFLICT 覆盖 → 幂等） ──
    for (const entity of entities) {
      statements.push(
        upsertRecordStatement(db, {
          projectId,
          module: 'entities',
          id: entity.id,
          now,
          payload: {
            name: entity.name,
            type: entity.type,
            aliases: entity.aliases,
            credentials: entity.credentials,
            sameAs: entity.sameAs,
            description: entity.description,
            verifiedAt: null,
            corroborationSources: [finalUrl],
            fixture: false,
          },
        }),
      );
    }

    for (const evidence of evidences) {
      statements.push(
        upsertRecordStatement(db, {
          projectId,
          module: 'evidences',
          id: evidence.id,
          now,
          payload: {
            title: evidence.claim.slice(0, 120),
            claim: evidence.claim,
            source: evidence.source,
            data: evidence.data,
            publishedAt,
            updatedAt,
            validUntil: null,
            subject: evidence.subject,
            url: finalUrl,
            conflicts: '',
            entityIds,
            contentIds: [contentId],
            fixture: false,
          },
        }),
      );
    }

    statements.push(
      upsertRecordStatement(db, {
        projectId,
        module: 'contents',
        id: contentId,
        now,
        payload: {
          title: contentTitle,
          demandIds,
          intentIds,
          entityIds,
          evidenceIds,
          url: finalUrl,
          blocks: contentBlocks,
          schemaTypes: contentSchemaTypes,
          updatedAt,
          boundary: contentBoundary,
          status: 'draft',
          fixture: false,
        },
      }),
    );

    for (const demand of demands) {
      statements.push(
        upsertRecordStatement(db, {
          projectId,
          module: 'demands',
          id: demand.id,
          now,
          payload: {
            title: demand.title,
            scenarioIds: [],
            keyword: demand.keyword,
            type: demand.type,
            text: demand.text,
            market,
            source: `auto-ingest:${finalUrl}`,
            volume: null,
            fixture: false,
          },
        }),
      );
    }

    for (const intent of intents) {
      statements.push(
        upsertRecordStatement(db, {
          projectId,
          module: 'intents',
          id: intent.id,
          now,
          payload: {
            title: intent.title,
            demandIds: intent.demandIds,
            intentType: intent.intentType,
            task: intent.task,
            contentForm: intent.contentForm,
            satisfactionCriteria: intent.satisfactionCriteria,
            status: 'draft',
            fixture: false,
          },
        }),
      );
    }

    // 单事务写入：任一记录校验 / 写入失败整体回滚，避免半条链路入库
    await db.batch(statements);
    await touchProject(db, projectId);

    return json({
      ok: true,
      url: targetUrl,
      finalUrl,
      contentId,
      counts: {
        entities: entities.length,
        evidences: evidences.length,
        contents: 1,
        demands: demands.length,
        intents: intents.length,
      },
      evidenceBlocks: index.blocks.length,
      warnings,
    });
  });
}

