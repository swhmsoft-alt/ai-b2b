#!/usr/bin/env node
/**
 * scripts/package.mjs — 打包本工具（源码 + 开发文档 + 测试 + 锁文件）为可复刻 zip
 *
 * 用法：npm run package
 * 产物：dist-package/seo-audit-tool-v<version>.zip
 *       dist-package/MANIFEST.txt · PACKAGE_INFO.json · *.zip.sha256
 * 排除：node_modules/ dist/ .astro/ .vite/ dist-package/ 、*.log、.tmp*、.env*、*.pid
 * 零依赖：内置 store 方式 zip 写入（不引入新依赖）
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'dist-package');
const ZIP_PREFIX = 'seo-audit';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.astro', '.vite', 'dist-package']);
const SKIP_FILE = [/\.log$/i, /^\.tmp/i, /^\.env/i, /\.pid$/i, /^\.DS_Store$/];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(abs, out);
    } else {
      if (SKIP_FILE.some((re) => re.test(entry.name))) continue;
      out.push({ abs, rel: relative(ROOT, abs).replace(/\\/g, '/') });
    }
  }
  return out;
}

// ── 内置 zip（store，无压缩） ───────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = (CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
}
function dosDateTime(date) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f);
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}
function buildZip(entries) {
  const { time, day } = dosDateTime(new Date());
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(day, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

// ── 主流程 ────────────────────────────────────────────────────────────────
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const files = walk(ROOT).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
const entries = [];
const manifestLines = [];
let totalBytes = 0;

for (const file of files) {
  const data = readFileSync(file.abs);
  totalBytes += data.length;
  manifestLines.push(`${sha256(data)}  ${String(data.length).padStart(8)}  ${file.rel}`);
  entries.push({ name: `${ZIP_PREFIX}/${file.rel}`, data });
}

const packagedAt = new Date().toISOString();
const info = {
  name: pkg.name,
  version: pkg.version,
  scoringVersion: '2.0',
  engines: pkg.engines ?? null,
  packagedAt,
  fileCount: files.length,
  totalBytes,
  zipFormat: 'store (no compression), UTF-8 names',
  zipPrefix: ZIP_PREFIX,
  entries: files.map((f) => f.rel),
  excluded: ['node_modules/', 'dist/', '.astro/', '.vite/', 'dist-package/', '*.log', '.tmp*', '.env*', '*.pid'],
};

const manifest = [
  `# MANIFEST — ${pkg.name} v${pkg.version}（内部 On Page SEO 体检工具 · 自含子项目）`,
  `# packagedAt: ${packagedAt}`,
  `# files: ${files.length} · bytes: ${totalBytes}`,
  '# format: sha256  bytes  relative-path',
  '',
  ...manifestLines,
  '',
].join('\n');

entries.push({ name: `${ZIP_PREFIX}/MANIFEST.txt`, data: Buffer.from(manifest, 'utf8') });
entries.push({ name: `${ZIP_PREFIX}/PACKAGE_INFO.json`, data: Buffer.from(`${JSON.stringify(info, null, 2)}\n`, 'utf8') });

const zipName = `seo-audit-tool-v${pkg.version}.zip`;
const zipPath = join(OUT_DIR, zipName);
if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });

const zipBuffer = buildZip(entries);
writeFileSync(zipPath, zipBuffer);
const zipHash = sha256(zipBuffer);
writeFileSync(`${zipPath}.sha256`, `${zipHash}  ${zipName}\n`);
writeFileSync(join(OUT_DIR, 'MANIFEST.txt'), manifest);
writeFileSync(
  join(OUT_DIR, 'PACKAGE_INFO.json'),
  `${JSON.stringify({ ...info, zip: zipName, zipBytes: zipBuffer.length, zipSha256: zipHash }, null, 2)}\n`,
);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log('Package built');
console.log(`  version : ${pkg.version}`);
console.log(`  files   : ${files.length} (+ MANIFEST.txt + PACKAGE_INFO.json)`);
console.log(`  source  : ${kb(totalBytes)}`);
console.log(`  zip     : ${zipPath}`);
console.log(`  zip size: ${kb(zipBuffer.length)}`);
console.log(`  sha256  : ${zipHash}`);

