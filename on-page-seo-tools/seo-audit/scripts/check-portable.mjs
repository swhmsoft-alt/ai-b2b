#!/usr/bin/env node
/**
 * scripts/check-portable.mjs — 可移植性自检（复刻到其它 Astro SSG 项目前必须通过）
 *
 * 检查：
 *   1. 必需文件 / 目录结构存在
 *   2. 代码里没有宿主引用（@/ @lib/ @config/ @layouts/ @components/ @assets/ @utils/）
 *   3. 代码里没有写死的绝对路径（c:\Users / /Users/ /home/）
 *   4. 域名只允许出现在 config/sites.ts、config/sites.example.ts、tests/*
 *   5. astro.config.mjs 仍是 output:'server' + @astrojs/node（工具独立运行的前提）
 *   6. src/pages 下只有 1 个页面，且没有 api / 动态路由
 *   7. package.json 必需脚本与 engines 已声明
 *
 * 退出码：0 = 通过；1 = 有阻断项
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

const REQUIRED_FILES = [
  'package.json',
  'package-lock.json',
  'astro.config.mjs',
  'tsconfig.json',
  'vitest.config.ts',
  'README.md',
  'docs/SPEC.md',
  'docs/PORTING.md',
  'docs/IMPLEMENTATION_PLAN.md',
  'config/sites.ts',
  'config/sites.example.ts',
  'config/seo-rules.ts',
  'config/keyword-rules.ts',
  'scripts/audit-cli.ts',
  'scripts/package.mjs',
  'src/pages/index.astro',
  'src/styles/global.css',
];

const REQUIRED_SCRIPTS = ['typecheck', 'test', 'build', 'audit', 'check:portable', 'package'];

const SKIP_DIRS = new Set(['node_modules', 'dist', '.astro', '.vite', 'dist-package']);
const CODE_EXT = new Set(['.ts', '.mjs', '.js', '.astro', '.css']);
/** 允许出现被审域名的地方（配置白名单 + 中性模板 + 测试夹具 + 文档） */
const DOMAIN_ALLOW = [/^config\/sites\.ts$/, /^config\/sites\.example\.ts$/, /^tests\//, /^docs\//, /^README\.md$/];
const DOMAINS = /bozemetal|custommachineknives/i;
const HOST_ALIAS = /from\s+['"]@(lib|config|layouts|components|assets|utils)\//;
const HOST_ALIAS_AT = /from\s+['"]@\//;
const ABS_PATH = /[A-Za-z]:\\Users\\|\/Users\/|\/home\/[a-z]+\//;

const problems = [];
const warnings = [];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(join(dir, entry.name), out);
    } else {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

// 1. 必需文件
for (const rel of REQUIRED_FILES) {
  if (!existsSync(join(ROOT, rel))) problems.push(`缺少必需文件：${rel}`);
}

// 2-4. 逐文件扫描
const files = walk(ROOT);
for (const abs of files) {
  const rel = relative(ROOT, abs).replace(/\\/g, '/');
  // 自检脚本自身包含规则字面量（绝对路径/域名模式），跳过扫描
  if (rel === 'scripts/check-portable.mjs') continue;
  const ext = extname(abs);
  const isDoc = /^(docs\/|README\.md$)/.test(rel);
  if (!isDoc && !CODE_EXT.has(ext) && !/(package\.json|tsconfig\.json|vitest\.config\.ts|astro\.config\.mjs)$/.test(rel)) continue;
  if (!isDoc && ext === '.css') continue;
  const text = readFileSync(abs, 'utf8');

  if (CODE_EXT.has(ext) && rel.startsWith('src')) {
    if (HOST_ALIAS.test(text) || HOST_ALIAS_AT.test(text)) problems.push(`${rel}：出现宿主路径别名（@lib/ @config/ @/ 等）`);
  }
  if (CODE_EXT.has(ext)) {
    if (ABS_PATH.test(text)) problems.push(`${rel}：出现写死的绝对路径`);
  }
  if (!DOMAIN_ALLOW.some((re) => re.test(rel))) {
    if (DOMAINS.test(text)) problems.push(`${rel}：出现被审域名（只允许在 config/sites.ts / sites.example.ts / tests / docs / README）`);
  }
}

// 5. astro.config
const astroCfg = readFileSync(join(ROOT, 'astro.config.mjs'), 'utf8');
if (!/output:\s*['"]server['"]/.test(astroCfg)) problems.push("astro.config.mjs：缺少 output: 'server'");
if (!/@astrojs\/node/.test(astroCfg)) problems.push('astro.config.mjs：缺少 @astrojs/node 适配器');

// 6. 页面数量
const pagesDir = join(ROOT, 'src', 'pages');
const pageFiles = walk(pagesDir).map((f) => relative(pagesDir, f).replace(/\\/g, '/'));
if (pageFiles.length !== 1) problems.push(`src/pages 应只有 1 个页面，实际 ${pageFiles.length}：${pageFiles.join(', ')}`);
if (pageFiles.some((f) => /api\/|\[.*\]/.test(f))) problems.push(`src/pages 出现 api 或动态路由：${pageFiles.join(', ')}`);

// 7. package.json
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
for (const script of REQUIRED_SCRIPTS) {
  if (pkg.scripts === undefined || pkg.scripts[script] === undefined) problems.push(`package.json：缺少脚本 ${script}`);
}
if (pkg.engines === undefined || pkg.engines.node === undefined) warnings.push('package.json：建议声明 engines.node');

// 报告
console.log('Portability check');
console.log(`  root     : ${ROOT}`);
console.log(`  scanned  : ${files.length} files`);
console.log(`  version  : ${pkg.version}`);
for (const w of warnings) console.log(`  ⚠ warn   : ${w}`);
for (const p of problems) console.log(`  ✗ error  : ${p}`);
if (problems.length === 0) {
  console.log('  ✔ portable — 可以打包 / 复刻');
  process.exit(0);
}
console.log(`  ✗ ${problems.length} 个阻断项`);
process.exit(1);
