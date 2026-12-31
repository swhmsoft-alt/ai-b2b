/**
 * Query Fan-Out 验收自测（本地脚本，不进构建/不部署）
 *
 * 用法（在 geo-system/ 目录）：
 *   node scripts/fanout-selftest.ts                 # 只跑无模型路径（unavailable/证据索引/Google Suggest）
 *   node scripts/fanout-selftest.ts --live          # 读取本机 ~/.mmx/config.json 的密钥调用真实模型
 *
 * 环境变量：AI_API_KEY / AI_BASE_URL / AI_MODEL / AI_TIMEOUT_MS / AI_MAX_OUTPUT_TOKENS
 * 输出：scripts/fanout-selftest-result.json（含三个 seed 的查询树差异与缺口诊断结论）
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runFanout } from '../functions/on-page-seo-tools/_fanout.ts';
import { buildEvidenceIndex } from '../functions/on-page-seo-tools/_evidence.ts';

const LIVE = process.argv.includes('--live');

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'AI_TIMEOUT_MS', 'AI_MAX_OUTPUT_TOKENS', 'AI_REASONING_EFFORT', 'AI_FANOUT_BUDGET_MS']) {
    const value = process.env[key];
    if (typeof value === 'string' && value !== '') env[key] = value;
  }
  if (env.AI_API_KEY === undefined && LIVE) {
    const cfg = JSON.parse(readFileSync(join(homedir(), '.mmx', 'config.json'), 'utf8')) as { api_key?: string };
    if (typeof cfg.api_key === 'string' && cfg.api_key !== '') {
      env.AI_API_KEY = cfg.api_key;
      env.AI_BASE_URL = env.AI_BASE_URL ?? 'https://api.minimaxi.com/v1';
      env.AI_MODEL = env.AI_MODEL ?? 'MiniMax-M3.1-Flash-Preview';
      env.AI_TIMEOUT_MS = env.AI_TIMEOUT_MS ?? '120000';
      env.AI_MAX_OUTPUT_TOKENS = env.AI_MAX_OUTPUT_TOKENS ?? '16000';
      env.AI_REASONING_EFFORT = env.AI_REASONING_EFFORT ?? 'low';
    }
  }
  return env;
}

const richHtml = readFileSync(new URL('./fixtures/titanium-cnc-services.html', import.meta.url), 'utf8');
const thinHtml = readFileSync(new URL('./fixtures/thin-parts.html', import.meta.url), 'utf8');

const cases = [
  { id: 'A', seed: 'Titanium CNC Machining Services', url: 'https://example.com/titanium-cnc-machining-services/', html: richHtml },
  { id: 'B', seed: 'Custom Titanium Parts', url: 'https://example.com/custom-titanium-parts/', html: richHtml },
  { id: 'C', seed: 'Titanium Fasteners Manufacturer', url: 'https://example.com/titanium-fasteners-manufacturer/', html: richHtml },
  { id: 'B-thin', seed: 'Custom Titanium Parts', url: 'https://example.com/custom-titanium-parts/', html: thinHtml },
];

/** 只跑指定用例：node scripts/fanout-selftest.ts --live --case=A,B */
const only = (process.argv.find((arg) => arg.startsWith('--case=')) ?? '').replace('--case=', '');
const selected = only === '' ? cases : cases.filter((item) => only.split(',').includes(item.id));

const env = loadEnv();
const evidenceRich = buildEvidenceIndex(richHtml);
const evidenceThin = buildEvidenceIndex(thinHtml);

const summary = {
  mode: LIVE ? 'live' : 'offline',
  configured: env.AI_API_KEY !== undefined,
  evidence: {
    rich: { total: evidenceRich.stats.total, byType: evidenceRich.stats.byType },
    thin: { total: evidenceThin.stats.total, byType: evidenceThin.stats.byType },
    richBlockSample: evidenceRich.blocks.slice(0, 4),
  },
  cases: [] as Record<string, unknown>[],
};

for (const item of selected) {
  const started = Date.now();
  const result = await runFanout({
    html: item.html,
    finalUrl: item.url,
    keywords: [item.seed],
    profile: 'b2b-product',
    env,
  });
  const branchCounts = result.branches.map((b) => ({
    label: b.label,
    count: [...result.queries, ...result.excluded].filter((q) => q.branchId === b.id).length,
  }));
  summary.cases.push({
    id: item.id,
    seed: item.seed,
    ms: Date.now() - started,
    status: result.status,
    statusNote: result.statusNote,
    stats: result.stats,
    branchCount: result.branches.length,
    branchCounts,
    queries: result.queries.map((q) => ({
      id: q.id,
      query: q.query,
      branch: q.branchLabel,
      source: q.source,
      screen: q.screen.status,
      screenReason: q.screen.reason,
      diagnosis: q.diagnosis === null ? null : q.diagnosis.status,
      uncertain: q.diagnosis?.uncertain ?? null,
      evidence: q.diagnosis?.evidenceBlockIds ?? [],
      summary: q.diagnosis?.summary ?? '',
      requirements: q.infoRequirements.map((r) => ({ label: r.label, status: r.status, blocks: r.evidenceBlockIds })),
    })),
    excluded: result.excluded.map((q) => ({ query: q.query, status: q.screen.status, reason: q.screen.reason })),
    priorityGaps: result.priorityGaps.slice(0, 12),
    suggest: result.suggest,
    stageLog: result.stageLog,
  });
  console.log(
    `[${item.id}] ${result.status} · valid=${result.stats.valid} covered=${result.stats.covered} partial=${result.stats.partial} missing=${result.stats.missing} otherUrl=${result.stats.otherUrl} excluded=${result.stats.excluded} merged=${result.stats.merged} · branches=${result.branches.length} · ${Date.now() - started}ms`,
  );
  // 每个用例跑完立即落盘，避免中途中断丢失已完成用例的结果
  writeFileSync(new URL('./fanout-selftest-result.json', import.meta.url), JSON.stringify(summary, null, 2), 'utf8');
}

writeFileSync(new URL('./fanout-selftest-result.json', import.meta.url), JSON.stringify(summary, null, 2), 'utf8');
console.log('written: scripts/fanout-selftest-result.json');
