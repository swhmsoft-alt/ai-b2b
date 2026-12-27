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
