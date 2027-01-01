import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'zod';
import {
  actionsSchema,
  citationsSchema,
  complianceSchema,
  competitorsSchema,
  contentsSchema,
  demandsSchema,
  entitiesSchema,
  evidencesSchema,
  indexationsSchema,
  intentsSchema,
  measurementsSchema,
  scenariosSchema,
} from './lib/schemas';

/**
 * 12 模块 schema 已抽离至 src/lib/schemas.ts（唯一来源，构建期与 functions/api 共用）。
 * 每个模块：data/<模块>/*.json，一个文件一条记录，文件名即 id；fixture = true 表示演示数据。
 */
const demands = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/demands' }),
  schema: demandsSchema,
});

const scenarios = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/scenarios' }),
  schema: scenariosSchema,
});

const intents = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/intents' }),
  schema: intentsSchema,
});

const competitors = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/competitors' }),
  schema: competitorsSchema,
});

const entities = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/entities' }),
  schema: entitiesSchema,
});

const evidences = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/evidences' }),
  schema: evidencesSchema,
});

const contents = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/contents' }),
  schema: contentsSchema,
});

const indexations = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/indexations' }),
  schema: indexationsSchema,
});

const citations = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/citations' }),
  schema: citationsSchema,
});

const actions = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/actions' }),
  schema: actionsSchema,
});

const measurements = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/measurements' }),
  schema: measurementsSchema,
});

const compliance = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './data/compliance' }),
  schema: complianceSchema,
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
