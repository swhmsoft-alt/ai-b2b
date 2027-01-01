/**
 * 12 模块纯 Zod schema（唯一来源）。
 * 约束：只允许 `import { z } from 'zod'`，禁止依赖 `astro:*` / node:fs，
 * 以便 content.config.ts（构建期）与 functions/api/**（Worker 运行时）双向复用。
 * 字段定义与原 content.config.ts 内嵌 schema 逐字等价，仅做抽离。
 */
import { z } from 'zod';

/** 演示数据标记：fixture = true 表示演示数据，仅用于跑通链路，指标默认排除。 */
export const fixture = z.boolean().default(false);

export const refTypeEnum = z.enum([
  'scenarios',
  'demands',
  'intents',
  'competitors',
  'entities',
  'evidences',
  'contents',
  'indexations',
  'citations',
  'actions',
]);

export const demandsSchema = z.object({
  title: z.string(),
  scenarioIds: z.array(z.string()).default([]),
  keyword: z.string(),
  type: z.enum(['keyword', 'longtail', 'prompt', 'question']),
  text: z.string(),
  market: z.string(),
  source: z.string(),
  volume: z.number().nullable().default(null),
  fixture,
}).catchall(z.unknown());

export const scenariosSchema = z.object({
  title: z.string(),
  role: z.string(),
  stage: z.enum(['awareness', 'consideration', 'decision', 'retention']),
  task: z.string(),
  constraints: z.array(z.string()).default([]),
  successCriteria: z.string(),
  market: z.string(),
  fixture,
}).catchall(z.unknown());

export const intentsSchema = z.object({
  title: z.string(),
  demandIds: z.array(z.string()).default([]),
  intentType: z.enum(['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative']),
  task: z.string(),
  contentForm: z.string(),
  satisfactionCriteria: z.string(),
  status: z.enum(['draft', 'active', 'done']).default('draft'),
  fixture,
}).catchall(z.unknown());

export const competitorsSchema = z.object({
  title: z.string(),
  demandIds: z.array(z.string()).default([]),
  competitor: z.string(),
  gap: z.string(),
  ourClaim: z.string(),
  compareDims: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
  fixture,
}).catchall(z.unknown());

export const entitiesSchema = z.object({
  name: z.string(),
  type: z.enum(['brand', 'author', 'org', 'product']),
  aliases: z.array(z.string()).default([]),
  credentials: z.array(z.string()).default([]),
  sameAs: z.array(z.string()).default([]),
  description: z.string(),
  verifiedAt: z.string().nullable().default(null),
  corroborationSources: z.array(z.string()).optional(),
  fixture,
}).catchall(z.unknown());

export const evidencesSchema = z.object({
  title: z.string(),
  claim: z.string(),
  source: z.string(),
  data: z.string(),
  publishedAt: z.string(),
  updatedAt: z.string(),
  validUntil: z.string().nullable().default(null),
  subject: z.string(),
  url: z.string(),
  conflicts: z.string().default(''),
  entityIds: z.array(z.string()).default([]),
  contentIds: z.array(z.string()).default([]),
  fixture,
}).catchall(z.unknown());

export const contentsSchema = z.object({
  title: z.string(),
  demandIds: z.array(z.string()).default([]),
  intentIds: z.array(z.string()).default([]),
  entityIds: z.array(z.string()).default([]),
  evidenceIds: z.array(z.string()).default([]),
  url: z.string(),
  blocks: z
    .array(
      z.object({
        type: z.enum(['answer', 'faq', 'table', 'steps', 'definition']),
        summary: z.string(),
      }),
    )
    .default([]),
  schemaTypes: z.array(z.string()).default([]),
  updatedAt: z.string(),
  boundary: z.string(),
  status: z.enum(['draft', 'review', 'published']).default('draft'),
  fixture,
}).catchall(z.unknown());

export const indexationsSchema = z.object({
  title: z.string(),
  contentIds: z.array(z.string()).default([]),
  channel: z.string(),
  checkAt: z.string(),
  status: z.enum(['indexed', 'not_indexed', 'blocked']),
  issues: z.array(z.string()).default([]),
  fixture,
}).catchall(z.unknown());

export const citationsSchema = z.object({
  title: z.string(),
  contentIds: z.array(z.string()).default([]),
  platform: z.string(),
  query: z.string(),
  cited: z.boolean(),
  snippet: z.string().default(''),
  checkAt: z.string(),
  fidelity: z.enum(['exact', 'partial', 'distorted']).default('exact'),
  position: z.enum(['first', 'listed', 'neutral', 'distorted']).optional(),
  sentiment: z.enum(['positive', 'neutral', 'negative']).optional(),
  recommendedCount: z.number().optional(),
  inShortlist: z.boolean().optional(),
  competitors: z.array(z.string()).default([]),
  recommendationReason: z.string().optional(),
  evidenceRefs: z.array(z.string()).default([]),
  fixture,
}).catchall(z.unknown());

export const actionsSchema = z.object({
  title: z.string(),
  contentIds: z.array(z.string()).default([]),
  cta: z.string(),
  landingUrl: z.string(),
  event: z.string(),
  attribution: z.string().default(''),
  metric: z.object({
    ctr: z.number().nullable().default(null),
    dwell: z.number().nullable().default(null),
    conv: z.number().nullable().default(null),
    repeat: z.number().nullable().default(null),
  }),
  period: z.string(),
  slaHours: z.number().optional(),
  rfqFunnel: z.array(z.object({ stage: z.string(), label: z.string(), status: z.string(), metric: z.string().optional(), note: z.string().optional() })).default([]),
  fixture,
}).catchall(z.unknown());

export const measurementsSchema = z.object({
  title: z.string(),
  refType: refTypeEnum,
  refId: z.string(),
  hypothesis: z.string(),
  variantA: z.string(),
  variantB: z.string(),
  result: z.string(),
  decision: z.string(),
  createdAt: z.string(),
  attributionModel: z.string().optional(),
  trackedEngines: z.array(z.string()).optional(),
  abTestStatus: z.string().optional(),
  fixture,
}).catchall(z.unknown());

export const complianceSchema = z.object({
  title: z.string(),
  refType: refTypeEnum,
  refId: z.string(),
  type: z.enum(['copyright', 'privacy', 'timeliness', 'risk']),
  status: z.enum(['pass', 'warn', 'fail']),
  note: z.string().default(''),
  expiryAlertDays: z.number().optional(),
  hallucinationCheck: z.string().optional(),
  exportCompliance: z.array(z.string()).optional(),
  reviewedAt: z.string(),
  fixture,
}).catchall(z.unknown());

/**
 * 模块 key 白名单。顺序必须与 migrations/0001_init.sql 中 module_records.module_id
 * 的 CHECK 列表一致（数据库层白名单与本数组为双保险，改动需同步迁移）。
 */
export const MODULE_KEYS = [
  'scenarios', 'demands', 'intents', 'competitors', 'entities', 'evidences',
  'contents', 'indexations', 'citations', 'actions', 'measurements', 'compliance',
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export const MODULE_SCHEMAS: Record<ModuleKey, z.ZodType> = {
  scenarios: scenariosSchema,
  demands: demandsSchema,
  intents: intentsSchema,
  competitors: competitorsSchema,
  entities: entitiesSchema,
  evidences: evidencesSchema,
  contents: contentsSchema,
  indexations: indexationsSchema,
  citations: citationsSchema,
  actions: actionsSchema,
  measurements: measurementsSchema,
  compliance: complianceSchema,
};

/** 模块 key 白名单判定（供 API 与脚本复用） */
export const isModuleKey = (value: string): value is ModuleKey =>
  (MODULE_KEYS as readonly string[]).includes(value);

