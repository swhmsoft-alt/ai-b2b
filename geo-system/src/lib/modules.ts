/** 模块注册表：看板唯一的模块定义来源，新增模块只在此追加 + run loader 的 switch。 */

export interface ColumnDef {
  key: string;
  label: string;
}

export interface ModuleDef {
  /** 集合名，同时作为路由段 /m/<key>/ */
  key: string;
  /** 中文模块名 */
  label: string;
  /** 对应 GEO 链路层的编号（01–12 + 横切 C） */
  layer: string;
  /** 数据文件 id 前缀 */
  prefix: string;
  columns: ColumnDef[];
}

export const MODULES: Record<string, ModuleDef> = {
  scenarios: {
    key: 'scenarios',
    label: '场景 · 用户身份与任务',
    layer: '01',
    prefix: 'sce',
    columns: [
      { key: 'role', label: '角色' },
      { key: 'stage', label: '旅程阶段' },
      { key: 'task', label: '任务' },
      { key: 'constraints', label: '约束' },
      { key: 'market', label: '市场' },
    ],
  },
  demands: {
    key: 'demands',
    label: '需求 · 关键词 / 提示词 / 真实问法',
    layer: '02',
    prefix: 'dem',
    columns: [
      { key: 'keyword', label: '关键词' },
      { key: 'type', label: '类型' },
      { key: 'text', label: '真实问法' },
      { key: 'market', label: '市场' },
      { key: 'scenarioIds', label: '关联场景' },
      { key: 'source', label: '来源' },
      { key: 'volume', label: '量级' },
    ],
  },
  intents: {
    key: 'intents',
    label: '意图 · 分析与满足',
    layer: '03',
    prefix: 'int',
    columns: [
      { key: 'intentType', label: '意图类型' },
      { key: 'task', label: '任务' },
      { key: 'contentForm', label: '内容形态' },
      { key: 'demandIds', label: '关联需求' },
      { key: 'status', label: '状态' },
    ],
  },
  competitors: {
    key: 'competitors',
    label: '竞争 · 差异化主张',
    layer: '04',
    prefix: 'cmp',
    columns: [
      { key: 'competitor', label: '竞品' },
      { key: 'gap', label: '缺口' },
      { key: 'ourClaim', label: '差异化主张' },
      { key: 'compareDims', label: '对比维度' },
      { key: 'demandIds', label: '关联需求' },
    ],
  },
  evidences: {
    key: 'evidences',
    label: '事实 · 证据链',
    layer: '05',
    prefix: 'evi',
    columns: [
      { key: 'claim', label: '关键结论' },
      { key: 'source', label: '来源' },
      { key: 'subject', label: '主体' },
      { key: 'publishedAt', label: '发布' },
      { key: 'url', label: '链接' },
      { key: 'conflicts', label: '冲突处理' },
    ],
  },
  entities: {
    key: 'entities',
    label: '实体 · 权威一致性',
    layer: '06',
    prefix: 'ent',
    columns: [
      { key: 'name', label: '名称' },
      { key: 'type', label: '类型' },
      { key: 'credentials', label: '资质' },
      { key: 'sameAs', label: '跨平台一致' },
      { key: 'verifiedAt', label: '核验时间' },
    ],
  },
  contents: {
    key: 'contents',
    label: '内容 · 结构化与可提取',
    layer: '07',
    prefix: 'cnt',
    columns: [
      { key: 'title', label: '标题' },
      { key: 'url', label: '目标路径' },
      { key: 'status', label: '状态' },
      { key: 'schemaTypes', label: 'Schema' },
      { key: 'evidenceIds', label: '证据' },
      { key: 'updatedAt', label: '更新' },
    ],
  },
  indexations: {
    key: 'indexations',
    label: '索引 · 技术可发现',
    layer: '08',
    prefix: 'idx',
    columns: [
      { key: 'channel', label: '渠道' },
      { key: 'status', label: '状态' },
      { key: 'checkAt', label: '检查时间' },
      { key: 'contentIds', label: '内容' },
      { key: 'issues', label: '异常' },
    ],
  },
  citations: {
    key: 'citations',
    label: '引用 · 分发与推荐',
    layer: '09',
    prefix: 'cit',
    columns: [
      { key: 'platform', label: '平台' },
      { key: 'query', label: '提问' },
      { key: 'cited', label: '被引用' },
      { key: 'fidelity', label: '保真度' },
      { key: 'checkAt', label: '检查时间' },
      { key: 'contentIds', label: '内容' },
    ],
  },
  actions: {
    key: 'actions',
    label: '行为 · 转化与留存',
    layer: '10',
    prefix: 'act',
    columns: [
      { key: 'cta', label: 'CTA' },
      { key: 'event', label: '转化事件' },
      { key: 'metric', label: '指标' },
      { key: 'period', label: '周期' },
      { key: 'contentIds', label: '内容' },
    ],
  },
  measurements: {
    key: 'measurements',
    label: '测量 · 实验与反馈',
    layer: '11',
    prefix: 'msr',
    columns: [
      { key: 'refType', label: '对象类型' },
      { key: 'refId', label: '对象' },
      { key: 'hypothesis', label: '假设' },
      { key: 'result', label: '结果' },
      { key: 'decision', label: '决策' },
      { key: 'createdAt', label: '时间' },
    ],
  },
  compliance: {
    key: 'compliance',
    label: '合规 · 横切治理',
    layer: 'C',
    prefix: 'cpl',
    columns: [
      { key: 'type', label: '类型' },
      { key: 'status', label: '状态' },
      { key: 'refType', label: '对象类型' },
      { key: 'refId', label: '对象' },
      { key: 'note', label: '备注' },
      { key: 'reviewedAt', label: '复核时间' },
    ],
  },
};

export const MODULE_ORDER = Object.keys(MODULES);

/**
 * 模块商业展示文案（仅展示用，不参与路由与数据读取）
 * title / enTitle：卡片头部与面包屑的双语主标题
 * short：泳道胶囊、关联卡片的紧凑短名
 * crumb：兼容旧面包屑（保留）
 * pitch：一句话业务解释（纯中文，避免卡片折行）
 */
export interface ModuleCopy {
  title: string;
  enTitle: string;
  short: string;
  crumb: string;
  pitch: string;
}

export const MODULE_COPY: Record<string, ModuleCopy> = {
  scenarios: {
    title: '采购角色与场景',
    enTitle: 'Buyer Persona & Scenario',
    short: '场景身份',
    crumb: '采购角色与场景',
    pitch: '定义海外采购商在 AI 搜索中的真实身份与采购任务。',
  },
  demands: {
    title: 'AI 真实提问库',
    enTitle: 'AI Prompt & Query Bank',
    short: '采购需求',
    crumb: 'AI 真实提问库',
    pitch: '把关键词、AI 提示词与客户真实问法沉淀成可检索的需求库。',
  },
  intents: {
    title: '高意向商机分级',
    enTitle: 'Commercial Intent Matching',
    short: '搜索意图',
    crumb: '搜索意图分析',
    pitch: '判断每个需求背后的意图类型，并匹配对应的内容形态。',
  },
  competitors: {
    title: '竞品差异化壁垒',
    enTitle: 'Competitive Differentiation',
    short: '竞争差异化',
    crumb: '竞争与差异化',
    pitch: '找出竞品缺口，提炼为什么买家该选你而不是别人。',
  },
  evidences: {
    title: '工厂硬实力证据链',
    enTitle: 'Verifiable Fact & Evidence',
    short: '事实证据',
    crumb: '事实证据链',
    pitch: '为每条关键结论配齐来源、数据、时间、主体、链接与冲突处理。',
  },
  entities: {
    title: '全网实体与站外佐证',
    enTitle: 'Entity & External Corroboration',
    short: '实体权威',
    crumb: '实体权威档案',
    pitch: '打通官网与第三方认证库、行业名录、社媒的交叉核验，消除 AI 幻觉风控，赢得推荐信任。',
  },
  contents: {
    title: 'AI 友好型内容基建',
    enTitle: 'AI-Extractable Content',
    short: '结构化内容',
    crumb: '结构化内容库',
    pitch: '把结论前置、FAQ、表格与结构化数据写成可被摘走的内容。',
  },
  indexations: {
    title: '搜索引擎与 AI 准入',
    enTitle: 'Search & AI Indexing',
    short: '索引收录',
    crumb: '收录与索引监测',
    pitch: '确认内容能被搜索引擎与 AI 爬虫找到、抓到、读懂。',
  },
  citations: {
    title: 'AI 选型推荐与引用',
    enTitle: 'AI Recommendation & Citation',
    short: 'AI 引用',
    crumb: 'AI 引用监测',
    pitch: '区分“普通科普引用”与“采购短名单首推”，追踪品牌在 AI 选型回答中的推荐顺位。',
  },
  actions: {
    title: '高价值询盘转化',
    enTitle: 'RFQ & Lead Conversion',
    short: '转化行为',
    crumb: '转化与行为路径',
    pitch: '承接 AI 引用带来的访问，设计 CTA、落地页与复访路径。',
  },
  measurements: {
    title: 'AI 获客归因与调优',
    enTitle: 'Attribution & Experiment',
    short: '测量实验',
    crumb: '实验与效果归因',
    pitch: '用 A/B 实验与反馈定位哪一环失效，驱动内容刷新。',
  },
  compliance: {
    title: '跨国合规与风控',
    enTitle: 'Cross-Border Compliance',
    short: '合规治理',
    crumb: '合规与风险复核',
    pitch: '复核版权、隐私、时效与风险，保证链路可持续运行。',
  },
};
