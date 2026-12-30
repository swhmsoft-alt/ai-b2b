/**
 * /on-page-seo-tools/ · HTML 渲染（Cloudflare Pages Functions）
 * 浏览器端报告页：自包含 CSS，不依赖站点样式表，也不写入任何存储。
 */
import type { AuditReport, CheckItem, ModuleReport } from '../../../on-page-seo-tools/seo-audit/lib/audit-engine.ts';
import type { FanoutItem, FanoutResult } from './_fanout.ts';

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => {
    const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[c] ?? c;
  });

const STATUS_LABEL: Record<string, string> = { passed: '通过', warning: '警告', failed: '未通过', na: 'N/A' };
const STATUS_CLASS: Record<string, string> = { passed: 'ok', warning: 'warn', failed: 'bad', na: 'na' };

const CSS = `
:root{--bg:#f8fafc;--surface:#fff;--line:#e2e8f0;--text:#0f172a;--muted:#475569;--accent:#0f766e;--ok:#16a34a;--warn:#d97706;--bad:#dc2626;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.6 system-ui,-apple-system,'Segoe UI','Microsoft YaHei',sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:20px;margin:0 0 4px}
h2{font-size:15px;margin:26px 0 8px}
a{color:var(--accent)}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px}
form.panel{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr))}
label{display:block;font-size:12px;font-weight:600;color:#334155;margin-bottom:4px}
input,select{width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fff}
.form-actions{grid-column:1/-1;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
button{padding:8px 16px;border:0;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;cursor:pointer}
.score{display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
.score b{font-size:38px;font-family:var(--mono)}
.grid2{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.kv{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.kv dt{font-size:11px;color:var(--muted);letter-spacing:.04em}
.kv dd{margin:2px 0 0;font-family:var(--mono);font-size:13px;word-break:break-all}
table{width:100%;border-collapse:collapse;background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;font-size:13px;vertical-align:top}
th{background:#f1f5f9;font-size:12px}
details{background:var(--surface);border:1px solid var(--line);border-radius:10px;margin-bottom:10px}
details>summary{cursor:pointer;padding:10px 12px;font-weight:600;display:flex;justify-content:space-between;gap:12px}
details[open]>summary{border-bottom:1px solid var(--line)}
.tag{display:inline-block;padding:1px 6px;border-radius:999px;font-size:11px;font-family:var(--mono);border:1px solid transparent;white-space:nowrap}
.tag.ok{background:#dcfce7;color:#166534}.tag.warn{background:#fef3c7;color:#92400e}.tag.bad{background:#fee2e2;color:#991b1b}.tag.na{background:#e2e8f0;color:#475569}
.muted{color:var(--muted)}.mono{font-family:var(--mono)}
.evidence{font-family:var(--mono);font-size:12px;color:#334155;background:#f8fafc;border-left:3px solid #cbd5e1;padding:6px 8px;margin:4px 0;white-space:pre-wrap;word-break:break-all}
.item{padding:10px 12px;border-bottom:1px solid var(--line)}
.item:last-child{border-bottom:0}
.item-head{display:flex;gap:8px;align-items:center;justify-content:space-between}
.item-title{font-weight:600}
.item-body{font-size:13px;color:#334155}
.err{border:1px solid #fecaca;background:#fef2f2;border-radius:10px;padding:12px 14px;color:#991b1b}
.copy-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px}
.btn-copy{padding:8px 14px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-weight:600;cursor:pointer}
.btn-copy:hover{background:#f1f5f9}
.md-fallback{width:100%;margin-top:10px;padding:10px;border:1px solid var(--line);border-radius:8px;font-family:var(--mono);font-size:12px;line-height:1.5}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.fan-sum{display:flex;gap:14px;flex-wrap:wrap;align-items:baseline;margin-top:6px;font-size:13px;color:var(--muted)}
.fan-sum b{font-family:var(--mono);color:var(--text)}
.fan-cell{font-size:12px;color:var(--muted);line-height:1.5}
`;

export interface FormValues {
  site: string;
  path: string;
  profile: string;
  keywords: string;
}

const PROFILE_OPTIONS: { value: string; label: string }[] = [
  { value: 'b2b-product', label: 'B2B 产品页' },
  { value: 'guide', label: '指南 / 长文' },
  { value: 'comparison', label: '对比 / 选型' },
];

export function formHtml(values: FormValues): string {
  const options = PROFILE_OPTIONS.map(
    (p) => `<option value="${esc(p.value)}"${p.value === values.profile ? ' selected' : ''}>${esc(p.label)}</option>`,
  ).join('');
  return `<form class="panel" method="POST" action="/on-page-seo-tools/">
  <div>
    <label for="site">站点（域名 / URL，可自定义）</label>
    <input id="site" name="site" type="text" value="${esc(values.site)}" placeholder="your-domain.com" autocomplete="off" required />
  </div>
  <div>
    <label for="path">路径（单页）</label>
    <input id="path" name="path" type="text" value="${esc(values.path)}" placeholder="/parts/" />
  </div>
  <div>
    <label for="profile">档位</label>
    <select id="profile" name="profile">${options}</select>
  </div>
  <div>
    <label for="keywords">目标关键词（必填，1–5 个，逗号分隔）</label>
    <input id="keywords" name="keywords" type="text" value="${esc(values.keywords)}" placeholder="Custom Titanium Parts" required />
  </div>
  <div class="form-actions">
    <button type="submit">开始体检</button>
    <span class="muted">只审 HTML 源码，不执行 JS；结果只存在于本次响应，不落库。</span>
  </div>
</form>`;
}

export function shell(title: string, body: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${esc(title)}</title><style>${CSS}</style></head><body><div class="wrap">${body}</div></body></html>`;
}

export function renderErrorPage(code: string, message: string, values: FormValues): string {
  const body = `<h1>On Page SEO 体检（V2）</h1>
<p class="muted">读取失败，未生成任何报告。</p>
<div class="err"><strong>[${esc(code)}]</strong> ${esc(message)}</div>
<h2>重新填写</h2>
${formHtml(values)}`;
  return shell('On Page SEO 体检 · 读取失败', body);
}

function tag(status: string): string {
  const cls = STATUS_CLASS[status] ?? 'na';
  return `<span class="tag ${cls}">${esc(STATUS_LABEL[status] ?? status)}</span>`;
}

function itemHtml(item: CheckItem): string {
  const score = `${item.weight > 0 ? `${Math.round(item.score * 100)}%` : '参考'}`;
  const parts: string[] = [];
  parts.push(`<div class="item-head"><span class="item-title">${tag(item.status)} ${esc(item.title)}</span><span class="mono muted">${esc(score)} · ${esc(item.impact)}${item.referenceOnly === true ? ' · 参考项' : ''}${item.evidenceKind === 'heuristic' ? ' · 启发式' : ''}</span></div>`);
  parts.push(`<div class="item-body">${esc(item.result)}</div>`);
  if (item.evidence !== undefined && item.evidence !== '') parts.push(`<pre class="evidence">${esc(item.evidence)}</pre>`);
  parts.push(`<div class="item-body muted">依据：${esc(item.rationale)}</div>`);
  if (item.status !== 'passed' && item.status !== 'na' && item.advice !== '') {
    parts.push(`<div class="item-body">建议：${esc(item.advice)}</div>`);
  }
  if (item.needsReview === true) parts.push('<div class="item-body">⚠ 需人工复核（needsReview）</div>');
  return `<div class="item">${parts.join('')}</div>`;
}

function moduleHtml(module: ModuleReport): string {
  const items = module.items.map(itemHtml).join('');
  const title = `${esc(module.title)}`;
  const right = `<span class="mono">${esc(module.score)} / ${esc(module.maxScore)} · 权重 ${esc(module.weight)}</span>`;
  return `<details><summary><span>${title}</span>${right}</summary>${items}</details>`;
}

function issuesHtml(report: AuditReport): string {
  const block = (title: string, list: AuditReport['issues']['mustFix']): string => {
    if (list.length === 0) return `<div class="kv"><dt>${esc(title)}</dt><dd>无</dd></div>`;
    const items = list
      .map(
        (issue) =>
          `<li><strong>${esc(issue.title)}</strong>（${esc(issue.moduleTitle)} · ${esc(issue.impact)}）<br /><span class="muted">${esc(issue.result)}</span><br />建议：${esc(issue.advice)}</li>`,
      )
      .join('');
    return `<div class="panel"><div class="item-title">${esc(title)}（${list.length}）</div><ul>${items}</ul></div>`;
  };
  return `<h2>问题清单</h2>
${block('必须修复（P0）', report.issues.mustFix)}
${block('建议优化', report.issues.optimize)}
${block('需人工复核', report.issues.review)}`;
}

export interface ReportPageInput {
  report: AuditReport;
  values: FormValues;
  finalUrl: string;
  keywords: string[];
  fanout: FanoutResult;
}

function kv(label: string, value: string): string {
  return `<div class="kv"><dt>${esc(label)}</dt><dd>${esc(value === '' ? '—' : value)}</dd></div>`;
}

export function renderReportPage(input: ReportPageInput): string {
  const r = input.report;
  const caps = r.caps.length === 0
    ? ''
    : `<div class="err" style="margin-top:12px">P0 封顶：${esc(r.caps.map((c) => `${c.itemId} → ${c.cap}（${c.basis}）`).join('；'))}</div>`;
  const facts = [
    kv('URL', input.finalUrl),
    kv('档位', r.profile),
    kv('评分版本', r.scoringVersion),
    kv('正文词数', String(r.wordCount)),
    kv('主题聚焦度', String(r.focusScore)),
    kv('渲染风险', r.renderingRisk),
    kv('HTML 字节', String(r.meta.htmlBytes)),
    kv('可见正文字节', String(r.sizes.textBytes)),
    kv('canonical', r.meta.canonical ?? '未声明'),
    kv('noindex', r.meta.noindex ? '是' : '否'),
    kv('hreflang', r.meta.hreflang.join(', ')),
    kv('目标关键词', input.keywords.join(', ')),
  ].join('');

  const density = r.densityBoard.length === 0
    ? '<p class="muted">无可用密度数据。</p>'
    : `<table><thead><tr><th>ngram</th><th>size</th><th>count</th><th>密度 %</th><th>目标词</th></tr></thead><tbody>${r.densityBoard
      .slice(0, 20)
      .map(
        (row) =>
          `<tr><td class="mono">${esc(row.ngram)}</td><td>${esc(row.size)}</td><td>${esc(row.count)}</td><td>${esc(row.densityPct)}</td><td>${row.isTarget ? '是' : '—'}</td></tr>`,
      )
      .join('')}</tbody></table>`;

  const body = `<h1>On Page SEO 体检报告（V2）</h1>
<p class="muted">${esc(input.finalUrl)} · 只审 HTML 源码、不执行 JS；结果只存在于本次响应，不落库。</p>
<div class="panel score"><span>最终得分</span><b>${esc(r.finalScore)}</b><span class="muted">封顶前 ${esc(r.rawScore)} / 100</span></div>${caps}
${copyHtml(buildMarkdown(r, input.values, input.keywords, input.finalUrl, input.fanout))}
<h2>关键事实</h2>
<dl class="grid2">${facts}</dl>
${issuesHtml(r)}
${fanoutHtml(input.fanout)}
<h2>模块明细（点击展开）</h2>
${r.modules.map(moduleHtml).join('')}
<h2>密度榜（参考指标，不进总分）</h2>
${density}
<h2>重新体检</h2>
${formHtml(input.values)}`;
  return shell('On Page SEO 体检报告 · ' + input.finalUrl, body);
}

/** 生成给 AI 的 Markdown（与 Node 版「一键复制 Markdown 给 AI」同口径，V2 报告结构） */
export function buildMarkdown(
  report: AuditReport,
  values: FormValues,
  keywords: string[],
  finalUrl: string,
  fanout: FanoutResult,
): string {
  const r = report;
  void values;
  const L: string[] = [];
  L.push('# On Page SEO 体检报告（V2.0）', '');
  L.push(`- URL：${finalUrl}`);
  L.push(`- 档位：${r.profile}`);
  L.push(`- 目标关键词：${keywords.join(' / ')}`);
  L.push(`- 评分版本：V${r.scoringVersion}`);
  L.push('- 说明：只做 On Page 自查（必要条件，非充分条件）；只审 HTML 源码，不执行 JS；V2 分数与 V1 不可直接对比。', '');
  L.push(`## ${finalUrl}`, '');
  L.push(`- 总分（V${r.scoringVersion}，封顶后）：${r.finalScore}（封顶前 ${r.rawScore}）`);
  L.push(`- 正文词数：${r.wordCount} · 主题聚焦度（参考）：${r.focusScore}%`);
  L.push(`- 渲染风险：${r.renderingRisk === 'csr-risk' ? 'CSR 风险（只审源码）' : 'SSR'}`);
  L.push(`- canonical：${r.meta.canonical ?? '未声明'} · noindex：${r.meta.noindex ? '是' : '否'} · hreflang：${r.meta.hreflang.join(', ') || '无'}`);
  L.push(`- HTML 原始大小：${r.meta.htmlBytes} B（可见正文 ${r.sizes.textBytes} B）`);
  for (const cap of r.caps) L.push(`- 封顶：[${cap.itemId}] 上限 ${cap.cap} — ${cap.basis}`);
  if (r.caps.length > 0) L.push('');

  L.push('### 模块得分（7 模块加权 = 100）', '', '| 模块 | 得分/满分 | 权重 | 达成率 |', '| --- | --- | --- | --- |');
  for (const m of r.modules) {
    L.push(`| ${m.title} | ${m.score}/${m.maxScore} | ${m.weight} | ${(m.ratio * 100).toFixed(1)}% |`);
  }
  L.push('');

  const block = (title: string, items: AuditReport['issues']['mustFix']): void => {
    L.push(`### ${title}（${items.length}）`, '');
    for (const it of items) {
      L.push(`- **[${it.impact}] ${it.title}** — ${it.result}`);
      L.push(`  - 依据：${it.rationale}`);
      if (it.evidence !== undefined && it.evidence !== '') L.push(`  - 证据：${it.evidence}`);
      L.push(`  - 建议：${it.advice}`);
    }
    if (items.length === 0) L.push('- 无');
    L.push('');
  };
  block('真实问题（必须修复 P0/P1）', r.issues.mustFix);
  block('优化建议（P2/P3）', r.issues.optimize);
  block('需人工确认', r.issues.review);

  const pending = r.modules.flatMap((m) =>
    m.items
      .filter((it) => it.status === 'warning' || it.status === 'failed')
      .map((it) => ({ module: m.title, item: it })),
  );
  L.push(`### 未通过 / 警告明细（${pending.length}）`, '');
  if (pending.length === 0) L.push('- 无');
  for (const row of pending) {
    L.push(`- [${row.item.status === 'failed' ? '未通过' : '警告'}] ${row.item.title}（${row.module}）— ${row.item.result}`);
  }
  L.push('');

  L.push('### 密度榜（参考指标，不进总分）', '');
  if (r.densityBoard.length === 0) L.push('- 无');
  for (const row of r.densityBoard.slice(0, 10)) {
    L.push(`- ${row.ngram}：count ${row.count} · 密度 ${row.densityPct}%${row.isTarget ? '（目标词）' : ''}`);
  }
  L.push('');
  L.push(...fanoutMarkdownLines(fanout));
  return L.join('\n');
}

/** 报告页的「一键复制 Markdown 给 AI」区块（navigator.clipboard，失败降级 textarea） */
export function copyHtml(markdown: string): string {
  return `<div class="copy-bar">
  <button type="button" id="copy-md" class="btn-copy">一键复制 Markdown 给 AI</button>
  <span id="copy-status" class="muted"></span>
</div>
<textarea id="copy-fallback-text" class="md-fallback" rows="10" hidden>${esc(markdown)}</textarea>
<script>
(function () {
  var btn = document.getElementById('copy-md');
  var status = document.getElementById('copy-status');
  var ta = document.getElementById('copy-fallback-text');
  if (!btn || !ta) return;
  function showAndSelect(msg) {
    ta.hidden = false;
    ta.focus();
    ta.select();
    if (status) status.textContent = msg;
  }
  btn.addEventListener('click', function () {
    var md = ta.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(md).then(function () {
        if (status) status.textContent = '已复制 Markdown（' + md.length + ' 字符）';
      }, function () {
        showAndSelect('自动复制失败，请手动复制下方文本（Ctrl+A → Ctrl+C）');
      });
    } else {
      showAndSelect('当前环境不允许自动复制，请手动复制下方文本（Ctrl+A → Ctrl+C）');
    }
  });
})();
</script>`;
}

// ───────────────────────────── 查询扇出（Query Fan-Out）缺口诊断 ─────────────────────────────

const FAN_STATUS_LABEL: Record<string, string> = { covered: '已覆盖', weak: '薄弱', missing: '缺失' };
const FAN_STATUS_CLASS: Record<string, string> = { covered: 'ok', weak: 'warn', missing: 'bad' };
const FAN_SEVERITY_CLASS: Record<string, string> = { high: 'bad', medium: 'warn', low: 'na' };

function fanoutRow(item: FanoutItem): string {
  return `<tr>
  <td><span class="tag ${FAN_STATUS_CLASS[item.status] ?? 'na'}">${esc(FAN_STATUS_LABEL[item.status] ?? item.status)}</span></td>
  <td class="fan-cell">${esc(item.dimensionLabel)}</td>
  <td class="mono">${esc(item.query)}</td>
  <td><span class="tag ${FAN_SEVERITY_CLASS[item.severity] ?? 'na'}">${esc(item.severity)}</span></td>
  <td class="fan-cell">${esc(item.note)}</td>
</tr>`;
}

export function fanoutHtml(fanout: FanoutResult): string {
  const head = '<h2>查询扇出（Query Fan-Out）缺口诊断</h2>';
  if (fanout.summary.total === 0 && fanout.suggest.length === 0) {
    return `${head}<p class="muted">${esc(fanout.degradedNote || '未生成扇出子查询。')}</p>`;
  }
  const dims = fanout.dimensions
    .map(
      (d) =>
        `<div class="kv"><dt>${esc(d.label)}</dt><dd>覆盖 ${d.covered}/${d.total} · 薄弱 ${d.weak} · 缺失 ${d.missing}</dd></div>`,
    )
    .join('');
  const coveredCount = fanout.items.filter((item) => item.status === 'covered').length;
  const gaps = fanout.items.filter((item) => item.status !== 'covered');
  const gapTable = gaps.length === 0
    ? '<p class="muted">未发现缺失或证据薄弱项。</p>'
    : `<table><thead><tr><th>状态</th><th>维度</th><th>子查询</th><th>严重度</th><th>页面现有证据现状</th></tr></thead><tbody>${gaps
        .map(fanoutRow)
        .join('')}</tbody></table>`;
  const suggestBlock = fanout.suggest.length === 0
    ? `<p class="muted">${esc(fanout.degradedNote || '无联想词。')}</p>`
    : `<div class="tags">${fanout.suggest
        .map(
          (item) =>
            `<span class="tag ${FAN_STATUS_CLASS[item.status] ?? 'na'}" title="${esc(item.note)}">${esc(item.query)}</span>`,
        )
        .join('')}</div>`;
  return `${head}
<div class="panel">
  <div class="fan-sum"><span>5 维矩阵 <b>${fanout.summary.total}</b> 条</span><span>已覆盖 <b>${fanout.summary.covered}</b></span><span>证据薄弱 <b>${fanout.summary.weak}</b></span><span>完全缺失 <b>${fanout.summary.missing}</b></span><span>参考诊断，不进评分</span></div>
  <dl class="grid2" style="margin-top:10px">${dims}</dl>
  <div class="item-title" style="margin-top:12px">Google 实时联想拓展词（单列，不计入 5 维统计）</div>
  ${suggestBlock}
</div>
${gapTable}
<p class="muted">缺口按「缺失 → 薄弱」+ 严重度排序；已覆盖 ${coveredCount} 项折叠省略。</p>`;
}

export function fanoutMarkdownLines(fanout: FanoutResult): string[] {
  const L: string[] = [];
  L.push('## 查询扇出（Query Fan-Out）缺口诊断', '');
  L.push(`- 主关键词：${fanout.mainKeyword || '（未提供）'} · 档位：${fanout.profile}`);
  L.push(
    `- 5 维矩阵：总 ${fanout.summary.total} 条 · 已覆盖 ${fanout.summary.covered} · 证据薄弱 ${fanout.summary.weak} · 完全缺失 ${fanout.summary.missing}（参考诊断，不进评分）`,
  );
  L.push(`- 维度覆盖：${fanout.dimensions.map((d) => `${d.label} ${d.covered}/${d.total}`).join(' · ')}`, '');

  const block = (title: string, items: readonly FanoutItem[]): void => {
    L.push(`### ${title}（${items.length}）`, '');
    for (const item of items) {
      L.push(`- **[${item.dimensionLabel} | ${item.severity}] \`${item.query}\`**`);
      L.push(`  - 页面现状：${item.note}`);
      L.push(`  - 建议补全：${item.advice}`);
    }
    if (items.length === 0) L.push('- 无');
    L.push('');
  };

  const matrix = fanout.items.filter((item) => !item.isSuggest);
  block('完全缺失（5 维矩阵）', matrix.filter((item) => item.status === 'missing'));
  block('证据薄弱（5 维矩阵）', matrix.filter((item) => item.status === 'weak'));

  L.push('### Google 联想拓展词（单列，不计入 5 维统计）', '');
  const suggestPending = fanout.suggest.filter((item) => item.status !== 'covered');
  if (fanout.suggest.length === 0) {
    L.push(`- ${fanout.degradedNote || '无'}`, '');
  } else {
    for (const item of suggestPending) {
      L.push(`- [${item.dimensionLabel} | ${item.severity}] \`${item.query}\` — ${item.note}`);
    }
    if (suggestPending.length === 0) L.push('- 联想词均已覆盖');
    L.push('');
  }
  return L;
}

