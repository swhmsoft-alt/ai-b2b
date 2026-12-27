/**
 * 详情页字段的商业语义映射（纯展示层，不改变数据结构与校验规则）。
 * 未覆盖的字段自动回退为英文字段名，保证 12 个模块都能完整展示。
 */

export const FIELD_LABELS: Record<string, string> = {
  task: '核心采购任务',
  constraints: '准入与合规门槛',
  successCriteria: '成单与验收标准',
  role: '决策角色',
  market: '目标市场',
  stage: '所处采购阶段',
  keyword: '核心关键词',
  type: '类型',
  text: '客户真实问法',
  source: '来源',
  volume: '搜索 / 提问量',
  intentType: '意图类型',
  contentForm: '匹配内容形态',
  satisfactionCriteria: '满足标准',
  status: '状态',
  competitor: '对标竞品',
  gap: '竞品缺口',
  ourClaim: '我方差异化主张',
  compareDims: '对比维度',
  claim: '关键结论',
  data: '数据与口径',
  publishedAt: '发布时间',
  updatedAt: '更新时间',
  validUntil: '有效期至',
  subject: '发布主体',
  url: '可验证链接',
  conflicts: '多源冲突处理',
  name: '实体名称',
  aliases: '别名',
  credentials: '资质与证书',
  sameAs: '跨平台一致链接',
  corroborationSources: '站外交叉背书锚点',
  description: '实体说明',
  verifiedAt: '核验时间',
  blocks: '可摘录内容块',
  schemaTypes: '结构化数据类型',
  boundary: '适用边界声明',
  channel: '收录渠道',
  checkAt: '检查时间',
  issues: '异常与问题',
  platform: 'AI 平台',
  query: '实际提问',
  cited: '是否被引用',
  snippet: '被摘录片段',
  fidelity: '摘录保真度',
  cta: '行动号召',
  landingUrl: '落地页',
  event: '转化事件',
  attribution: '归因方式',
  metric: '转化指标',
  period: '统计周期',
  refType: '关联对象类型',
  refId: '关联对象',
  hypothesis: '实验假设',
  variantA: '变体 A',
  variantB: '变体 B',
  result: '实验结果',
  decision: '决策',
  createdAt: '创建时间',
  note: '备注',
  reviewedAt: '复核时间',
  attributionModel: '归因模型',
  trackedEngines: '监测引擎',
  abTestStatus: '实验迭代状态',
  expiryAlertDays: '事实过期预警周期（天）',
  hallucinationCheck: 'AI 幻觉巡检状态',
  exportCompliance: '出口与隐私合规核查',
  prefix: 'ID 前缀',
};

/** 字段英文商业标签（与 FIELD_LABELS 一一对应，用于「中文 · English」双语标签） */
export const FIELD_LABELS_EN: Record<string, string> = {
  task: 'Core Procurement Task',
  constraints: 'Qualification Constraints',
  successCriteria: 'Acceptance Criteria',
  role: 'Decision Role',
  market: 'Target Market',
  stage: 'Buying Stage',
  keyword: 'Core Keyword',
  type: 'Demand Type',
  text: 'Verbatim Buyer Query',
  source: 'Source',
  volume: 'Search / Prompt Volume',
  intentType: 'Intent Type',
  contentForm: 'Content Format',
  satisfactionCriteria: 'Satisfaction Criteria',
  status: 'Status',
  competitor: 'Benchmark Competitor',
  gap: 'Competitor Gap',
  ourClaim: 'Our Differentiation',
  compareDims: 'Comparison Dimensions',
  claim: 'Key Claim',
  data: 'Data & Methodology',
  publishedAt: 'Published At',
  updatedAt: 'Updated At',
  validUntil: 'Valid Until',
  subject: 'Issuing Entity',
  url: 'Verifiable Link',
  conflicts: 'Conflict Handling',
  name: 'Entity Name',
  aliases: 'Aliases',
  credentials: 'Credentials & Certificates',
  sameAs: 'Same-As Profiles',
  corroborationSources: 'External Corroboration Anchors',
  description: 'Entity Description',
  verifiedAt: 'Verified At',
  blocks: 'Extractable Blocks',
  schemaTypes: 'Schema Types',
  boundary: 'Scope & Boundary',
  channel: 'Indexing Channel',
  checkAt: 'Checked At',
  issues: 'Issues',
  platform: 'AI Platform',
  query: 'Actual Prompt',
  cited: 'Cited',
  snippet: 'Extracted Snippet',
  fidelity: 'Citation Fidelity',
  cta: 'Call to Action',
  landingUrl: 'Landing Page',
  event: 'Conversion Event',
  attribution: 'Attribution Model',
  metric: 'Conversion Metrics',
  period: 'Reporting Period',
  refType: 'Linked Object Type',
  refId: 'Linked Object',
  hypothesis: 'Hypothesis',
  variantA: 'Variant A',
  variantB: 'Variant B',
  result: 'Result',
  decision: 'Decision',
  createdAt: 'Created At',
  note: 'Note',
  reviewedAt: 'Reviewed At',
  attributionModel: 'Attribution Model',
  trackedEngines: 'Tracked AI Engines',
  abTestStatus: 'A/B Test Status',
  expiryAlertDays: 'Expiry Alert Cycle (Days)',
  hallucinationCheck: 'Hallucination Check',
  exportCompliance: 'Export & Privacy Compliance',
  prefix: 'ID Prefix',
};

export const labelEnOf = (key: string): string => FIELD_LABELS_EN[key] ?? '';

/** 枚举值翻译：以「模块.字段」为主键（同名 status 在不同模块含义不同），字段名为回退 */
export const ENUM_LABELS: Record<string, Record<string, string>> = {
  'scenarios.stage': {
    awareness: '需求萌发期',
    consideration: '方案评估与选型期',
    decision: '供应商决策期',
    retention: '复购与扩单期',
  },
  'demands.type': { keyword: '关键词', longtail: '长尾词', prompt: 'AI 提示词', question: '真实问法' },
  'intents.intentType': {
    informational: '信息查询',
    navigational: '品牌导航',
    transactional: '交易采购',
    comparative: '方案比较',
    operational: '操作指导',
    generative: '生成式任务',
  },
  'intents.status': { draft: '草稿', active: '进行中', done: '已完成' },
  'contents.status': { draft: '草稿', review: '评审中', published: '已发布' },
  'indexations.status': { indexed: '已收录', not_indexed: '未被收录', blocked: '抓取受阻' },
  'citations.fidelity': { exact: '原文一致', partial: '部分一致', distorted: '存在失真' },
  'entities.type': { brand: '品牌', author: '作者', org: '机构', product: '产品' },
  'compliance.type': { copyright: '版权', privacy: '隐私', timeliness: '时效', risk: '风险' },
  'compliance.status': { pass: '通过', warn: '需关注', fail: '未通过' },
  'measurements.abTestStatus': { planned: '待启动', running: '进行中', concluded: '已结论', paused: '已暂停' },
  'compliance.hallucinationCheck': { pass: '巡检通过', warn: '需复核', fail: '发现幻觉' },
};

/** 转化指标的中文名 */
export const METRIC_LABELS: Record<string, string> = {
  ctr: '点击率 CTR',
  dwell: '停留时长',
  conv: '转化率',
  repeat: '复访率',
};

/** 左栏主内容（叙述型长文本 / 结构化块） */
export const PRIMARY_FIELDS: string[] = [
  'task',
  'constraints',
  'successCriteria',
  'text',
  'claim',
  'source',
  'data',
  'conflicts',
  'boundary',
  'description',
  'gap',
  'ourClaim',
  'hypothesis',
  'result',
  'decision',
  'variantA',
  'variantB',
  'note',
  'satisfactionCriteria',
  'contentForm',
  'query',
  'snippet',
  'cta',
  'attribution',
  'attributionModel',
  'abTestStatus',
  'hallucinationCheck',
  'blocks',
  'metric',
  'corroborationSources',
];

/** 右栏买家画像摘要卡（短字段） */
export const SIDEBAR_FIELDS: string[] = [
  'role',
  'market',
  'stage',
  'type',
  'intentType',
  'status',
  'name',
  'competitor',
  'subject',
  'url',
  'channel',
  'platform',
  'cited',
  'fidelity',
  'period',
  'event',
  'landingUrl',
  'volume',
  'keyword',
  'refType',
  'publishedAt',
  'updatedAt',
  'validUntil',
  'verifiedAt',
  'checkAt',
  'reviewedAt',
  'createdAt',
];

/** 引用字段：不在正文平铺，统一进入底部「关联业务链路」 */
export const RELATION_FIELDS: string[] = [
  'scenarioIds',
  'demandIds',
  'intentIds',
  'evidenceIds',
  'entityIds',
  'contentIds',
  'refId',
];

/** 字符串字段按中英文逗号切分标签的白名单（数组字段自动标签化） */
export const PILL_FIELDS: string[] = [
  'constraints',
  'compareDims',
  'credentials',
  'aliases',
  'issues',
  'schemaTypes',
];

export const labelOf = (key: string): string => FIELD_LABELS[key] ?? key;

export const enumLabel = (moduleKey: string, field: string, value: string): string =>
  ENUM_LABELS[`${moduleKey}.${field}`]?.[value] ?? ENUM_LABELS[field]?.[value] ?? value;

export const isRelationField = (key: string): boolean => RELATION_FIELDS.includes(key);

export const splitPills = (value: string): string[] =>
  value
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** 字段值 → 可读文本（枚举翻译 / 数组拼接 / 布尔转是·否） */
export const valueText = (moduleKey: string, key: string, value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'string') return enumLabel(moduleKey, key, value);
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    return value.length
      ? value
          .map((v) => (typeof v === 'string' ? enumLabel(moduleKey, key, v) : String(v)))
          .join('、')
      : '—';
  }
  return JSON.stringify(value);
};

/** 是否应渲染为标签组：数组字段，或逗号切分白名单中的字符串字段 */
export const isPillField = (key: string, value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : typeof value === 'string' && PILL_FIELDS.includes(key);

/** 标签组内容（字符串按中英文逗号切分） */
export const pillItems = (moduleKey: string, key: string, value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((v) => (typeof v === 'string' ? enumLabel(moduleKey, key, v) : String(v)))
      .filter(Boolean);
  }
  if (typeof value === 'string' && PILL_FIELDS.includes(key)) {
    return splitPills(value).map((s) => enumLabel(moduleKey, key, s));
  }
  return [];
};
