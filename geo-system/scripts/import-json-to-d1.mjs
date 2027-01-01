/**
 * 显式导入：把 data/<模块>/*.json 导入指定项目的 D1（module_records）。
 *
 * 用法：node scripts/import-json-to-d1.mjs --project <projectId> [--module demands] [--include-fixtures] [--remote]
 *   --project          必填，目标项目 id（不存在时先创建占位项目行）
 *   --module           可选，仅导入指定模块
 *   --include-fixtures 默认跳过 fixture: true 的演示数据；加此参数才导入演示数据
 *   --remote           默认写本地 D1（--local）；加此参数写生产库（需自备 Cloudflare 授权）
 *
 * 约束：源 JSON 文件只读不改；payload 完整保留模块特有字段；id 用文件名（业务 id，前缀语义不变）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES } from '../src/lib/validate-rules.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA = join(ROOT, 'data');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : '';
};

const projectId = value('--project');
const onlyModule = value('--module');
const includeFixtures = flag('--include-fixtures');
const remote = flag('--remote');

if (!projectId) {
  console.error('[import] 缺少必填参数：--project <projectId>');
  process.exit(1);
}

const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;

const statements = [];
statements.push(`INSERT OR IGNORE INTO projects (id, name) VALUES (${quote(projectId)}, ${quote(projectId)});`);

let imported = 0;
let skippedFixture = 0;
const perModule = {};

for (const moduleId of Object.keys(RULES)) {
  if (onlyModule && moduleId !== onlyModule) continue;
  const dir = join(DATA, moduleId);
  if (!existsSync(dir)) continue;
  const files = readdirSync(dir).filter((file) => file.endsWith('.json'));
  for (const file of files) {
    const id = file.replace(/\.json$/, '');
    let payload;
    try {
      payload = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (error) {
      console.error(`[import] 跳过 ${moduleId}/${file}：JSON 解析失败（${error.message}）`);
      continue;
    }
    if (payload?.fixture === true && !includeFixtures) {
      skippedFixture += 1;
      continue;
    }
    const title = typeof payload.title === 'string' && payload.title !== ''
      ? payload.title
      : typeof payload.name === 'string'
        ? payload.name
        : '';
    const recordType = typeof payload.type === 'string' ? payload.type : '';
    const status = typeof payload.status === 'string' ? payload.status : '';
    statements.push(
      `INSERT OR REPLACE INTO module_records (id, project_id, module_id, record_type, title, payload, status) VALUES (` +
        `${quote(id)}, ${quote(projectId)}, ${quote(moduleId)}, ${quote(recordType)}, ${quote(title)}, ${quote(JSON.stringify(payload))}, ${quote(status)});`,
    );
    imported += 1;
    perModule[moduleId] = (perModule[moduleId] ?? 0) + 1;
  }
}

if (imported === 0) {
  console.log(`[import] 无可导入记录（跳过演示数据 ${skippedFixture} 条；如需导入请加 --include-fixtures）`);
  process.exit(0);
}

const workDir = mkdtempSync(join(tmpdir(), 'geo-import-'));
const sqlFile = join(workDir, 'import.sql');
writeFileSync(sqlFile, `${statements.join('\n')}\n`, 'utf8');

const wranglerArgs = ['wrangler', 'd1', 'execute', 'DB', remote ? '--remote' : '--local', '--file', sqlFile];
const result = spawnSync('npx', wranglerArgs, { cwd: ROOT, shell: true, stdio: 'inherit' });

if (result.status !== 0) {
  console.error(`[import] wrangler 执行失败（退出码 ${result.status ?? 'unknown'}）；SQL 文件保留在 ${sqlFile}`);
  process.exit(1);
}

console.log(`[import] 已导入 ${imported} 条到项目 ${projectId}${remote ? '（生产库）' : '（本地 D1）'}`);
for (const [key, count] of Object.entries(perModule)) console.log(`[import]   ${key}: ${count} 条`);
if (skippedFixture > 0) console.log(`[import] 已跳过演示数据 ${skippedFixture} 条（fixture: true）`);
