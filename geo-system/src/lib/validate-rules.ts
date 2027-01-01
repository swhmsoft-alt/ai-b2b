/**
 * 校验规则（纯数据，无 node:fs 依赖）。
 * 由 scripts/validate.mjs 抽离，Node 脚本与 functions/api 共用，逻辑不复制。
 * 注意：本文件会被 Node 直接以 .ts 载入（type stripping），只能使用可擦除的类型语法，
 * 禁止 enum / namespace / 装饰器。
 */
export const STAGES = ['awareness', 'consideration', 'decision', 'retention'] as const;
export const DEMAND_TYPES = ['keyword', 'longtail', 'prompt', 'question'] as const;
export const INTENT_TYPES = ['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative'] as const;
export const REF_TYPES = [
  'scenarios', 'demands', 'intents', 'competitors', 'entities',
  'evidences', 'contents', 'indexations', 'citations', 'actions',
] as const;

/** 证据六要素 */
export const SIX = ['source', 'data', 'publishedAt', 'subject', 'url', 'conflicts'];

export interface ValidationRule {
  prefix: string;
  strs?: readonly string[];
  enums?: Record<string, readonly string[]>;
  optEnums?: Record<string, readonly string[]>;
  arrs?: readonly string[];
  refs?: Record<string, string>;
  bools?: readonly string[];
}

export const RULES: Record<string, ValidationRule> = {
  scenarios: { prefix: 'sce', strs: ['title', 'role', 'task', 'successCriteria', 'market'], enums: { stage: STAGES }, arrs: ['constraints'] },
  demands: { prefix: 'dem', strs: ['title', 'keyword', 'text', 'market', 'source'], enums: { type: DEMAND_TYPES }, arrs: ['scenarioIds'], refs: { scenarioIds: 'scenarios' } },
  intents: { prefix: 'int', strs: ['title', 'task', 'contentForm', 'satisfactionCriteria'], enums: { intentType: INTENT_TYPES, status: ['draft', 'active', 'done'] }, arrs: ['demandIds'], refs: { demandIds: 'demands' } },
  competitors: { prefix: 'cmp', strs: ['title', 'competitor', 'gap', 'ourClaim'], arrs: ['demandIds', 'compareDims', 'evidenceIds'], refs: { demandIds: 'demands', evidenceIds: 'evidences' } },
  entities: { prefix: 'ent', strs: ['name', 'description'], enums: { type: ['brand', 'author', 'org', 'product'] }, arrs: ['aliases', 'credentials', 'sameAs', 'corroborationSources'] },
  evidences: { prefix: 'evi', strs: ['title', 'claim', 'source', 'data', 'publishedAt', 'updatedAt', 'subject', 'url'], arrs: ['entityIds', 'contentIds'], refs: { entityIds: 'entities', contentIds: 'contents' } },
  contents: { prefix: 'cnt', strs: ['title', 'url', 'updatedAt', 'boundary'], enums: { status: ['draft', 'review', 'published'] }, arrs: ['demandIds', 'intentIds', 'evidenceIds', 'schemaTypes', 'blocks'], refs: { demandIds: 'demands', intentIds: 'intents', evidenceIds: 'evidences' } },
  indexations: { prefix: 'idx', strs: ['title', 'channel', 'checkAt'], enums: { status: ['indexed', 'not_indexed', 'blocked'] }, arrs: ['contentIds', 'issues'], refs: { contentIds: 'contents' } },
  citations: { prefix: 'cit', strs: ['title', 'platform', 'query', 'checkAt'], enums: { fidelity: ['exact', 'partial', 'distorted'] }, optEnums: { position: ['first', 'listed', 'neutral', 'distorted'], sentiment: ['positive', 'neutral', 'negative'] }, arrs: ['contentIds', 'competitors', 'evidenceRefs'], refs: { contentIds: 'contents', evidenceRefs: 'evidences' }, bools: ['cited'] },
  actions: { prefix: 'act', strs: ['title', 'cta', 'landingUrl', 'event', 'period'], arrs: ['contentIds', 'rfqFunnel'], refs: { contentIds: 'contents' } },
  measurements: { prefix: 'msr', strs: ['title', 'refId', 'hypothesis', 'variantA', 'variantB', 'result', 'decision', 'createdAt'], enums: { refType: REF_TYPES } },
  compliance: { prefix: 'cpl', strs: ['title', 'refId', 'reviewedAt'], enums: { refType: REF_TYPES, type: ['copyright', 'privacy', 'timeliness', 'risk'], status: ['pass', 'warn', 'fail'] } },
};
