import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/**
 * 阶段 1：只注册 demands 单模块（金丝雀）。
 * 每个模块：data/<模块>/*.json，一个文件一条记录，文件名即 id。
 * fixture = true 表示演示数据，仅用于跑通链路，指标默认排除。
 */
const fixture = z.boolean().default(false);

const demands = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/demands' }),
  schema: z.object({
    title: z.string(),
    scenarioIds: z.array(z.string()).default([]),
    keyword: z.string(),
    type: z.enum(['keyword', 'longtail', 'prompt', 'question']),
    text: z.string(),
    market: z.string(),
    source: z.string(),
    volume: z.number().nullable().default(null),
    fixture,
  }).catchall(z.unknown()),
});

const scenarios = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/scenarios' }),
  schema: z.object({
    title: z.string(),
    role: z.string(),
    stage: z.enum(['awareness', 'consideration', 'decision', 'retention']),
    task: z.string(),
    constraints: z.array(z.string()).default([]),
    successCriteria: z.string(),
    market: z.string(),
    fixture,
  }).catchall(z.unknown()),
});

const intents = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/intents' }),
  schema: z.object({
    title: z.string(),
    demandIds: z.array(z.string()).default([]),
    intentType: z.enum(['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative']),
    task: z.string(),
    contentForm: z.string(),
    satisfactionCriteria: z.string(),
    status: z.enum(['draft', 'active', 'done']).default('draft'),
    fixture,
  }).catchall(z.unknown()),
});

const competitors = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/competitors' }),
  schema: z.object({
    title: z.string(),
    demandIds: z.array(z.string()).default([]),
    competitor: z.string(),
    gap: z.string(),
    ourClaim: z.string(),
    compareDims: z.array(z.string()).default([]),
    evidenceIds: z.array(z.string()).default([]),
    fixture,
  }).catchall(z.unknown()),
});

const entities = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/entities' }),
  schema: z.object({
    name: z.string(),
    type: z.enum(['brand', 'author', 'org', 'product']),
    aliases: z.array(z.string()).default([]),
    credentials: z.array(z.string()).default([]),
    sameAs: z.array(z.string()).default([]),
    description: z.string(),
    verifiedAt: z.string().nullable().default(null),
    corroborationSources: z.array(z.string()).optional(),
    fixture,
  }).catchall(z.unknown()),
});

const evidences = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/evidences' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const contents = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/contents' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const indexations = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/indexations' }),
  schema: z.object({
    title: z.string(),
    contentIds: z.array(z.string()).default([]),
    channel: z.string(),
    checkAt: z.string(),
    status: z.enum(['indexed', 'not_indexed', 'blocked']),
    issues: z.array(z.string()).default([]),
    fixture,
  }).catchall(z.unknown()),
});

const citations = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/citations' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const actions = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/actions' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const refTypeEnum = z.enum([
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

const measurements = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/measurements' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const compliance = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/compliance' }),
  schema: z.object({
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
  }).catchall(z.unknown()),
});

const docs = defineCollection({
  loader: glob({ pattern: '*.md', base: './docs' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    order: z.number(),
    audience: z.string(),
  }),
});

export const collections = {
  docs,
  scenarios,
  demands,
  intents,
  competitors,
  entities,
  evidences,
  contents,
  indexations,
  citations,
  actions,
  measurements,
  compliance,
};
