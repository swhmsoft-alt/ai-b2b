/**
 * 12 模块表单字段元数据（唯一来源：src/lib/schemas.ts 的 12 个 Zod schema）。
 * 约束：只描述字段名 / 控件类型 / 枚举选项，不重复任何校验规则（校验仍由 API 侧 Zod 执行）。
 * 各模块保留自有字段，不做统一阉割；需保留 JSON 结构的字段（contents.blocks、actions.metric、
 * actions.rfqFunnel）以 json 控件编辑。
 */

export type FieldKind = 'text' | 'textarea' | 'number' | 'list' | 'select' | 'checkbox' | 'json';

export interface FieldDef {
  key: string;
  kind: FieldKind;
  options?: string[];
  /** zod optional / 非必填：留空则不提交该字段（checkbox 空 = 不提交） */
  optional?: boolean;
}

export interface ModuleFormDef {
  labelField: string;
  fields: FieldDef[];
}

/** 与 schemas.ts 的 refTypeEnum 一致（measurements / compliance 的 refType） */
export const REF_TYPE_OPTIONS = [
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
];

export const FORM_FIELDS: Record<string, ModuleFormDef> = {
  scenarios: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'role', kind: 'text' },
      { key: 'stage', kind: 'select', options: ['awareness', 'consideration', 'decision', 'retention'] },
      { key: 'task', kind: 'textarea' },
      { key: 'constraints', kind: 'list' },
      { key: 'successCriteria', kind: 'textarea' },
      { key: 'market', kind: 'text' },
    ],
  },
  demands: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'keyword', kind: 'text' },
      { key: 'type', kind: 'select', options: ['keyword', 'longtail', 'prompt', 'question'] },
      { key: 'text', kind: 'textarea' },
      { key: 'market', kind: 'text' },
      { key: 'source', kind: 'text' },
      { key: 'volume', kind: 'number' },
      { key: 'scenarioIds', kind: 'list' },
    ],
  },
  intents: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'demandIds', kind: 'list' },
      {
        key: 'intentType',
        kind: 'select',
        options: ['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative'],
      },
      { key: 'task', kind: 'textarea' },
      { key: 'contentForm', kind: 'text' },
      { key: 'satisfactionCriteria', kind: 'textarea' },
      { key: 'status', kind: 'select', options: ['draft', 'active', 'done'] },
    ],
  },
  competitors: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'demandIds', kind: 'list' },
      { key: 'competitor', kind: 'text' },
      { key: 'gap', kind: 'textarea' },
      { key: 'ourClaim', kind: 'textarea' },
      { key: 'compareDims', kind: 'list' },
      { key: 'evidenceIds', kind: 'list' },
    ],
  },
  entities: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'name', kind: 'text' },
      { key: 'type', kind: 'select', options: ['brand', 'author', 'org', 'product'] },
      { key: 'aliases', kind: 'list' },
      { key: 'credentials', kind: 'list' },
      { key: 'sameAs', kind: 'list' },
      { key: 'description', kind: 'textarea' },
      { key: 'verifiedAt', kind: 'text' },
      { key: 'corroborationSources', kind: 'list', optional: true },
    ],
  },
  evidences: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'claim', kind: 'textarea' },
      { key: 'source', kind: 'text' },
      { key: 'data', kind: 'textarea' },
      { key: 'publishedAt', kind: 'text' },
      { key: 'updatedAt', kind: 'text' },
      { key: 'validUntil', kind: 'text' },
      { key: 'subject', kind: 'text' },
      { key: 'url', kind: 'text' },
      { key: 'conflicts', kind: 'textarea' },
      { key: 'entityIds', kind: 'list' },
      { key: 'contentIds', kind: 'list' },
    ],
  },
  contents: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'demandIds', kind: 'list' },
      { key: 'intentIds', kind: 'list' },
      { key: 'entityIds', kind: 'list' },
      { key: 'evidenceIds', kind: 'list' },
      { key: 'url', kind: 'text' },
      { key: 'blocks', kind: 'json' },
      { key: 'schemaTypes', kind: 'list' },
      { key: 'updatedAt', kind: 'text' },
      { key: 'boundary', kind: 'textarea' },
      { key: 'status', kind: 'select', options: ['draft', 'review', 'published'] },
    ],
  },
  indexations: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'contentIds', kind: 'list' },
      { key: 'channel', kind: 'text' },
      { key: 'checkAt', kind: 'text' },
      { key: 'status', kind: 'select', options: ['indexed', 'not_indexed', 'blocked'] },
      { key: 'issues', kind: 'list' },
    ],
  },
  citations: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'contentIds', kind: 'list' },
      { key: 'platform', kind: 'text' },
      { key: 'query', kind: 'textarea' },
      { key: 'cited', kind: 'checkbox' },
      { key: 'snippet', kind: 'textarea' },
      { key: 'checkAt', kind: 'text' },
      { key: 'fidelity', kind: 'select', options: ['exact', 'partial', 'distorted'] },
      { key: 'position', kind: 'select', options: ['first', 'listed', 'neutral', 'distorted'], optional: true },
      { key: 'sentiment', kind: 'select', options: ['positive', 'neutral', 'negative'], optional: true },
      { key: 'recommendedCount', kind: 'number', optional: true },
      { key: 'inShortlist', kind: 'checkbox', optional: true },
      { key: 'competitors', kind: 'list' },
      { key: 'recommendationReason', kind: 'textarea', optional: true },
      { key: 'evidenceRefs', kind: 'list' },
    ],
  },
  actions: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'contentIds', kind: 'list' },
      { key: 'cta', kind: 'text' },
      { key: 'landingUrl', kind: 'text' },
      { key: 'event', kind: 'text' },
      { key: 'attribution', kind: 'text' },
      { key: 'metric', kind: 'json' },
      { key: 'period', kind: 'text' },
      { key: 'slaHours', kind: 'number', optional: true },
      { key: 'rfqFunnel', kind: 'json' },
    ],
  },
  measurements: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'refType', kind: 'select', options: REF_TYPE_OPTIONS },
      { key: 'refId', kind: 'text' },
      { key: 'hypothesis', kind: 'textarea' },
      { key: 'variantA', kind: 'textarea' },
      { key: 'variantB', kind: 'textarea' },
      { key: 'result', kind: 'textarea' },
      { key: 'decision', kind: 'textarea' },
      { key: 'createdAt', kind: 'text' },
      { key: 'attributionModel', kind: 'text', optional: true },
      { key: 'trackedEngines', kind: 'list', optional: true },
      { key: 'abTestStatus', kind: 'select', options: ['planned', 'running', 'concluded', 'paused'], optional: true },
    ],
  },
  compliance: {
    labelField: 'title',
    fields: [
      { key: 'title', kind: 'text' },
      { key: 'refType', kind: 'select', options: REF_TYPE_OPTIONS },
      { key: 'refId', kind: 'text' },
      { key: 'type', kind: 'select', options: ['copyright', 'privacy', 'timeliness', 'risk'] },
      { key: 'status', kind: 'select', options: ['pass', 'warn', 'fail'] },
      { key: 'note', kind: 'textarea' },
      { key: 'expiryAlertDays', kind: 'number', optional: true },
      { key: 'hallucinationCheck', kind: 'select', options: ['pass', 'warn', 'fail'], optional: true },
      { key: 'exportCompliance', kind: 'list', optional: true },
      { key: 'reviewedAt', kind: 'text' },
    ],
  },
};

/** 记录 → 表单草稿（全部归一为字符串；checkbox 三态 ''|'true'|'false'） */
export const recordToDraft = (
  def: ModuleFormDef,
  record?: Record<string, unknown> | null,
): Record<string, string> => {
  const draft: Record<string, string> = {};
  for (const field of def.fields) {
    const value = record ? record[field.key] : undefined;
    if (field.kind === 'checkbox') {
      draft[field.key] = typeof value === 'boolean' ? (value ? 'true' : 'false') : '';
    } else if (field.kind === 'list') {
      draft[field.key] = Array.isArray(value) ? value.map((v) => String(v)).join(', ') : '';
    } else if (field.kind === 'json') {
      draft[field.key] = value === undefined || value === null ? '' : JSON.stringify(value, null, 2);
    } else if (field.kind === 'number') {
      draft[field.key] = typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
    } else if (field.kind === 'select') {
      if (typeof value === 'string' && value) draft[field.key] = value;
      else draft[field.key] = field.optional ? '' : (field.options?.[0] ?? '');
    } else {
      draft[field.key] = typeof value === 'string' ? value : '';
    }
  }
  return draft;
};

/** 表单草稿 → 提交 payload（fixture 固定 false；空的可选字段不提交，交给 schema 默认值） */
export const draftToPayload = (def: ModuleFormDef, draft: Record<string, string>): Record<string, unknown> => {
  const payload: Record<string, unknown> = { fixture: false };
  for (const field of def.fields) {
    const raw = (draft[field.key] ?? '').trim();
    if (field.kind === 'checkbox') {
      if (raw === 'true') payload[field.key] = true;
      else if (raw === 'false') payload[field.key] = false;
      else if (!field.optional) payload[field.key] = false;
      continue;
    }
    if (field.kind === 'list') {
      payload[field.key] = raw === '' ? [] : raw.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
      continue;
    }
    if (field.kind === 'number') {
      if (raw === '') {
        if (!field.optional) payload[field.key] = null;
        continue;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(`字段 ${field.key} 不是合法数字`);
      payload[field.key] = parsed;
      continue;
    }
    if (field.kind === 'json') {
      if (raw === '') {
        if (!field.optional) payload[field.key] = field.key === 'metric' ? {} : [];
        continue;
      }
      try {
        payload[field.key] = JSON.parse(raw);
      } catch {
        throw new Error(`字段 ${field.key} 不是合法 JSON`);
      }
      continue;
    }
    if (field.kind === 'select') {
      if (raw === '') {
        if (!field.optional) payload[field.key] = field.options?.[0] ?? '';
        continue;
      }
      payload[field.key] = raw;
      continue;
    }
    if (raw === '' && field.optional) continue;
    payload[field.key] = raw;
  }
  return payload;
};
