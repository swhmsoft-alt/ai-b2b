/**
 * 确定性校验（prebuild 自动执行，不联网、不依赖大模型）。
 * 规则全部来自下方 RULES 声明；新增模块只需追加一条规则。
 * errors  → 阻止构建；warnings（断链 / 断点 / 完整率）→ 只报告。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA = join(ROOT, 'data');

const STAGES = ['awareness', 'consideration', 'decision', 'retention'];
const DEMAND_TYPES = ['keyword', 'longtail', 'prompt', 'question'];
const INTENT_TYPES = ['informational', 'navigational', 'transactional', 'comparative', 'operational', 'generative'];
const REF_TYPES = [
  'scenarios', 'demands', 'intents', 'competitors', 'entities',
  'evidences', 'contents', 'indexations', 'citations', 'actions',
];
const SIX = ['source', 'data', 'publishedAt', 'subject', 'url', 'conflicts'];

const RULES = {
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

let errors = 0;
let warnings = 0;
const issueList = [];
const kindOf = (msg) =>
  msg.startsWith('断链')
    ? 'broken-ref'
    : msg.startsWith('断点')
      ? 'gap'
      : msg.startsWith('六要素')
        ? 'six-element'
        : 'field';
const log = (level, where, msg) => {
  console.log(`[validate] ${level === 'error' ? 'ERROR' : 'WARN '} ${where}: ${msg}`);
  issueList.push({ level, kind: kindOf(msg), where, message: msg });
  if (level === 'error') errors += 1;
  else warnings += 1;
};

/** 第一遍：读取全部模块，建立 id 索引 */
const store = {};
const all = [];
for (const mod of Object.keys(RULES)) {
  const dir = join(DATA, mod);
  store[mod] = new Map();
  if (!existsSync(dir)) {
    log('error', mod, `数据目录缺失：data/${mod}`);
    continue;
  }
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const id = file.replace(/\.json$/, '');
    let data;
    try {
      data = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (err) {
      log('error', `${mod}/${file}`, `JSON 解析失败：${err.message}`);
      continue;
    }
    store[mod].set(id, data);
    all.push({ mod, id, data });
  }
}

/** 第二遍：字段与引用校验 */
let fixtureCount = 0;
for (const { mod, id, data } of all) {
  const rules = RULES[mod];
  const where = `${mod}/${id}`;

  if (!id.startsWith(`${rules.prefix}-`)) {
    log('error', where, `id 前缀必须是 ${rules.prefix}-`);
  }

  for (const key of rules.strs ?? []) {
    if (typeof data[key] !== 'string' || data[key].trim() === '') {
      log('error', where, `缺必填字段 ${key}（非空字符串）`);
    }
  }

  for (const [key, allowed] of Object.entries(rules.enums ?? {})) {
    if (!allowed.includes(data[key])) {
      log('error', where, `字段 ${key} 必须是 ${allowed.join(' / ')} 之一`);
    }
  }

  for (const [key, allowed] of Object.entries(rules.optEnums ?? {})) {
    if (data[key] !== undefined && !allowed.includes(data[key])) {
      log('error', where, `字段 ${key} 必须是 ${allowed.join(' / ')} 之一`);
    }
  }

  for (const key of rules.arrs ?? []) {
    if (!Array.isArray(data[key])) {
      log('error', where, `字段 ${key} 必须是数组`);
    }
  }

  for (const key of rules.bools ?? []) {
    if (typeof data[key] !== 'boolean') {
      log('error', where, `字段 ${key} 必须是布尔值`);
    }
  }

  for (const [field, target] of Object.entries(rules.refs ?? {})) {
    const list = Array.isArray(data[field]) ? data[field] : [];
    for (const rid of list) {
      if (!store[target].has(rid)) {
        log('warn', where, `断链：${field} 指向不存在的 ${target}/${rid}`);
      }
    }
  }

  if (data.refType && data.refId) {
    const target = store[data.refType];
    if (target && !target.has(data.refId)) {
      log('warn', where, `断链：refId 指向不存在的 ${data.refType}/${data.refId}`);
    }
  }

  if (data.fixture === true) fixtureCount += 1;
}

/**
 * 真实 / 演示隔离：
 * 存在任意 fixture !== true 的真实记录时，六要素完整率与断点检测仅基于真实数据统计（屏蔽演示沙盘数据）；
 * 真实记录为 0 条时回退演示数据。字段 / 枚举 / 断链校验保持全量，保证引用完整性。
 */
const realCount = all.length - fixtureCount;
const useReal = realCount > 0;
const inScope = (data) => (useReal ? data.fixture !== true : true);
const scopedEntries = (mod) => [...store[mod].entries()].map(([id, data]) => ({ id, data })).filter((x) => inScope(x.data));
const scopedAll = all.filter((x) => inScope(x.data));
const scopeInfo = { mode: useReal ? 'real' : 'fixture', real: realCount, fixture: fixtureCount };

/** 证据六要素完整率（按口径隔离） */
let sixTotal = 0;
const scopedEvidences = scopedEntries('evidences');
for (const { data: ev } of scopedEvidences) {
  const present = SIX.filter((k) => typeof ev[k] === 'string' && ev[k].trim() !== '');
  sixTotal += present.length;
  if (present.length < SIX.length) {
    log('warn', `evidences/${ev.title ?? '?'}`, `六要素不完整：缺 ${SIX.filter((k) => !present.includes(k)).join(' / ')}`);
  }
}
const sixAvg = scopedEvidences.length ? (sixTotal / scopedEvidences.length).toFixed(2) : '0.00';

/** 断点检测：某环节无人承接 / 无下游记录（按口径隔离） */
const referencedBy = (mod, field) =>
  new Set(
    scopedAll
      .filter((x) => x.mod === mod)
      .flatMap((x) => (Array.isArray(x.data[field]) ? x.data[field] : [])),
  );

const demandToIntent = referencedBy('intents', 'demandIds');
const contentToIndex = referencedBy('indexations', 'contentIds');
const contentToCite = referencedBy('citations', 'contentIds');
for (const { id } of scopedEntries('demands')) {
  if (!demandToIntent.has(id)) log('warn', `demands/${id}`, '断点：没有任何 intent 承接该需求');
}
for (const { id, data: c } of scopedEntries('contents')) {
  if (!Array.isArray(c.evidenceIds) || c.evidenceIds.length === 0) {
    log('warn', `contents/${id}`, '断点：没有任何证据支撑');
  }
  if (!contentToIndex.has(id)) log('warn', `contents/${id}`, '断点：没有任何索引检查记录');
  if (!contentToCite.has(id)) log('warn', `contents/${id}`, '断点：没有任何引用检查记录');
}
/** 模块统计 */
for (const mod of Object.keys(RULES)) {
  const total = store[mod]?.size ?? 0;
  console.log(`[validate] ${mod}: ${total} 条`);
}
console.log(`[validate] 全链路：${all.length} 条（演示 ${fixtureCount} / 真实 ${all.length - fixtureCount}）`);
console.log(`[validate] 证据六要素完整率：平均 ${sixAvg} / 6`);
console.log(`[validate] 结果：${errors} 个错误，${warnings} 个警告`);

/** 写出看板消费的产物（src/generated 为派生目录，已 gitignore） */
const generated = {
  generatedAt: new Date().toISOString(),
  totals: {
    records: all.length,
    fixture: fixtureCount,
    real: all.length - fixtureCount,
    errors,
    warnings,
  },
  sixElement: { average: Number(sixAvg) },
  scope: scopeInfo,
  modules: Object.keys(RULES).map((mod) => ({ key: mod, count: store[mod]?.size ?? 0 })),
  issues: issueList,
};
const outDir = join(ROOT, 'src', 'generated');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'gaps.json'), JSON.stringify(generated, null, 2));

if (errors > 0) {
  console.error('[validate] 校验失败，已阻止构建。');
  process.exit(1);
}
console.log('[validate] OK');
