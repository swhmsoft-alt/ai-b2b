/**
 * /on-page-seo-tools/ · HTML 渲染（Cloudflare Pages Functions）
 * 浏览器端报告页：自包含 CSS，不依赖站点样式表，也不写入任何存储。
 */
import type { AuditReport, CheckItem, ModuleReport } from '../../../on-page-seo-tools/seo-audit/lib/audit-engine.ts';
import type { EvidenceBlock } from './_evidence.ts';
import type { FanoutQuery, FanoutResult, GapItem } from './_fanout.ts';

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
.fan-branches{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));margin-top:10px}
.fan-card{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:9px 11px;font-size:12px}
.fan-card b{font-family:var(--mono);font-size:12px}
.fan-q{background:var(--surface);border:1px solid var(--line);border-radius:10px;margin-bottom:8px}
.fan-q>summary{cursor:pointer;padding:8px 10px;display:flex;gap:10px;justify-content:space-between;align-items:center;font-weight:600}
.fan-q[open]>summary{border-bottom:1px solid var(--line)}
.fan-body{padding:8px 10px;font-size:13px}
.fan-req{width:100%;border-collapse:collapse;margin:6px 0}
.fan-req th,.fan-req td{font-size:12px;padding:5px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
.fan-ev{font-family:var(--mono);font-size:12px;color:#334155;background:#f8fafc;border-left:3px solid #cbd5e1;padding:5px 7px;margin:4px 0;white-space:pre-wrap;word-break:break-word}
.fan-warn{border:1px solid #fde68a;background:#fffbeb;border-radius:10px;padding:10px 12px;color:#92400e;margin-bottom:10px;font-size:13px}
.fan-unavail{border:1px solid #fecaca;background:#fef2f2;border-radius:10px;padding:10px 12px;color:#991b1b;margin-bottom:10px;font-size:13px}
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

const FAN_DIAG_LABEL: Record<string, string> = {
  covered: '充分覆盖',
  partial: '部分覆盖',
  missing: '完全缺失',
  'other-url': '其他 URL 承接',
  na: '不适用',
};
const FAN_DIAG_CLASS: Record<string, string> = { covered: 'ok', partial: 'warn', missing: 'bad', 'other-url': 'na', na: 'na' };
const FAN_REQ_LABEL: Record<string, string> = { covered: '已覆盖', partial: '部分', missing: '缺失', na: 'N/A', uncertain: '不确定' };
const FAN_REQ_CLASS: Record<string, string> = { covered: 'ok', partial: 'warn', missing: 'bad', na: 'na', uncertain: 'na' };
const FAN_SCREEN_LABEL: Record<string, string> = {
  keep: '保留',
  exclude: '排除',
  merge: '合并',
  'other-url': '其他 URL',
  'needs-verification': '待验证',
};
const FAN_SOURCE_LABEL: Record<string, string> = {
  'ai-semantic': 'AI Semantic Fan-out',
  'page-reverse': '页面内容反向发现',
  'google-suggest': 'Google Suggest',
};
const FAN_GAP_LABEL: Record<string, string> = {
  'missing-information': '缺失信息',
  'missing-evidence': '缺失证据',
  'missing-specificity': '缺少具体性',
  'insufficient-explanation': '解释不充分',
};
const FAN_PRIORITY_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' };

function fanEvidenceHtml(ids: readonly string[], blockById: Map<string, EvidenceBlock>): string {
  if (ids.length === 0) return '<div class="fan-cell">无证据块</div>';
  return ids
    .map((id) => {
      const block = blockById.get(id);
      if (block === undefined) return `<div class="fan-ev">[${esc(id)}] 证据块不存在（模型引用无效，已剔除）</div>`;
      const path = block.headingPath.length > 0 ? block.headingPath.join(' › ') : '（无标题路径）';
      const offset = block.locator.textStart >= 0 ? ` · 文本偏移 ${block.locator.textStart}-${block.locator.textEnd}` : '';
      return `<div class="fan-ev">[${esc(block.id)}] ${esc(block.type)} · ${esc(path)}\n定位：${esc(block.locator.cssPath)}${esc(offset)}\n${esc(block.text)}</div>`;
    })
    .join('');
}

function fanQueryHtml(query: FanoutQuery, blockById: Map<string, EvidenceBlock>): string {
  const diagnosis = query.diagnosis;
  const keep = query.screen.status === 'keep';
  const label = keep && diagnosis !== null
    ? (FAN_DIAG_LABEL[diagnosis.status] ?? diagnosis.status)
    : (FAN_SCREEN_LABEL[query.screen.status] ?? query.screen.status);
  const cls = keep && diagnosis !== null ? (FAN_DIAG_CLASS[diagnosis.status] ?? 'na') : 'na';
  const source = FAN_SOURCE_LABEL[query.source] ?? query.source;

  const reqRows = query.infoRequirements.length === 0
    ? '<tr><td colspan="4" class="muted">未拆解信息需求</td></tr>'
    : query.infoRequirements
        .map(
          (req) => `<tr>
  <td>${esc(req.label)}${req.why === '' ? '' : `<div class="muted">${esc(req.why)}</div>`}</td>
  <td><span class="tag ${FAN_REQ_CLASS[req.status] ?? 'na'}">${esc(FAN_REQ_LABEL[req.status] ?? req.status)}</span></td>
  <td class="mono">${esc(req.evidenceBlockIds.join(', ') || '—')}</td>
  <td class="fan-cell">${esc(req.note)}</td>
</tr>`,
        )
        .join('');

  const diagBlock = diagnosis === null
    ? `<div class="fan-cell">${esc(query.screen.reason || '未进行覆盖诊断（非 keep 查询不做缺口判定）')}</div>`
    : `<div class="fan-cell">${esc(diagnosis.summary || '（模型未给出结论摘要）')}</div>
  ${diagnosis.uncertain ? `<div class="fan-warn">Uncertain：${esc(diagnosis.uncertainReason)}</div>` : ''}
  ${diagnosis.noEvidenceNote === '' ? '' : `<div class="fan-cell">${esc(diagnosis.noEvidenceNote)}</div>`}
  <div class="item-title" style="margin-top:6px">页面证据（${diagnosis.evidenceBlockIds.length} 块）</div>
  ${fanEvidenceHtml(diagnosis.evidenceBlockIds, blockById)}`;

  return `<details class="fan-q">
  <summary><span><span class="tag ${cls}">${esc(label)}</span> ${esc(query.query)}</span><span class="mono muted">${esc(query.branchLabel)} · ${esc(source)}</span></summary>
  <div class="fan-body">
    ${query.userQuestion === '' ? '' : `<div class="fan-cell">用户问题：${esc(query.userQuestion)}</div>`}
    ${query.informationNeed === '' ? '' : `<div class="fan-cell">信息需求：${esc(query.informationNeed)}</div>`}
    <div class="fan-cell">筛选：${esc(query.screen.status === 'keep' ? 'Keep（由本页承接）' : FAN_SCREEN_LABEL[query.screen.status] ?? query.screen.status)} · Topic ${esc(query.screen.topicRelevance)}/3 · Business ${esc(query.screen.businessRelevance)}/3${query.screen.reason === '' ? '' : ` · 原因：${esc(query.screen.reason)}`}</div>
    ${query.screen.searchIntent === '' ? '' : `<div class="fan-cell">意图：${esc(query.screen.searchIntent)}</div>`}
    ${query.screen.pageSuitability === '' ? '' : `<div class="fan-cell">页面适配：${esc(query.screen.pageSuitability)}</div>`}
    <div class="item-title" style="margin-top:8px">信息需求拆解（${query.infoRequirements.length}）</div>
    <table class="fan-req"><thead><tr><th>信息要素</th><th>状态</th><th>证据块</th><th>判定说明</th></tr></thead><tbody>${reqRows}</tbody></table>
    ${diagBlock}
  </div>
</details>`;
}

function fanGapTable(gaps: readonly GapItem[]): string {
  const rows = gaps
    .map(
      (gap) => `<tr>
  <td><span class="tag ${gap.priorityLabel === 'high' ? 'bad' : gap.priorityLabel === 'medium' ? 'warn' : 'na'}">${esc(FAN_PRIORITY_LABEL[gap.priorityLabel] ?? gap.priorityLabel)}</span></td>
  <td class="mono">${esc(gap.query)}</td>
  <td>${esc(gap.requirementLabel)}</td>
  <td class="fan-cell">${esc(FAN_GAP_LABEL[gap.gapType] ?? gap.gapType)}</td>
  <td class="fan-cell">${esc(gap.existingEvidence.quote || gap.existingEvidence.blockIds.join(', ') || '页面无相关证据')}</td>
  <td class="fan-cell">${esc(gap.suggestion.content)}</td>
  <td class="fan-cell">${esc(gap.suggestion.placement || '—')}</td>
  <td class="fan-cell">${gap.suggestion.otherUrlRecommended ? `是${gap.suggestion.otherUrlHint === '' ? '' : `（${esc(gap.suggestion.otherUrlHint)}）`}` : '否'}</td>
</tr>`,
    )
    .join('');
  return `<table><thead><tr><th>优先级</th><th>查询</th><th>缺失信息要素</th><th>缺口类型</th><th>页面现有证据</th><th>建议补充的内容</th><th>建议放置位置</th><th>其他 URL 承接</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function fanoutHtml(fanout: FanoutResult): string {
  const head = '<h2>查询扇出（Query Fan-Out）与内容缺口诊断</h2>';
  const blockById = new Map(fanout.evidence.blocks.map((b) => [b.id, b]));
  const stats = fanout.stats;

  const statusBanner =
    fanout.status === 'unavailable'
      ? `<div class="fan-unavail">${esc(fanout.statusNote)}</div>`
      : fanout.status === 'partial'
        ? `<div class="fan-warn">${esc(fanout.statusNote)}</div>`
        : `<div class="fan-cell">${esc(fanout.statusNote)}</div>`;

  const modelLine = `模型：${fanout.model.configured ? `${esc(fanout.model.model)} @ ${esc(fanout.model.baseUrlHost)}` : '未配置（AI 未执行）'} · 候选 ${stats.candidates} 条 → 有效 ${stats.valid} 条 · 参考诊断，不进评分`;

  const stageLog = fanout.stageLog.length === 0
    ? ''
    : `<details style="margin-top:8px"><summary>阶段日志（${fanout.stageLog.length}）</summary><div class="fan-body">${fanout.stageLog
        .map((s) => `<div class="fan-cell">${s.ok ? '✓' : '✗'} ${esc(s.stage)}：${esc(s.note)}</div>`)
        .join('')}</div></details>`;

  const needs = fanout.needs === null
    ? ''
    : `<div class="item-title" style="margin-top:12px">搜索者需求识别</div>
<dl class="grid2" style="margin-top:6px">
  <div class="kv"><dt>用户角色</dt><dd>${esc(fanout.needs.roles.join('、') || '—')}</dd></div>
  <div class="kv"><dt>搜索目的</dt><dd>${esc(fanout.needs.purposes.join('；') || '—')}</dd></div>
  <div class="kv"><dt>要完成的任务</dt><dd>${esc(fanout.needs.tasks.join('；') || '—')}</dd></div>
  <div class="kv"><dt>决策阶段</dt><dd>${esc(fanout.needs.decisionStage || '—')}</dd></div>
  <div class="kv"><dt>关键疑问</dt><dd>${esc(fanout.needs.keyQuestions.join('；') || '—')}</dd></div>
  <div class="kv"><dt>信息需求</dt><dd>${esc(fanout.needs.informationNeeds.join('；') || '—')}</dd></div>
</dl>`;

  const branchCards = fanout.branches
    .map((b) => {
      const own = fanout.queries.filter((q) => q.branchId === b.id);
      const keepCount = own.filter((q) => q.screen.status === 'keep').length;
      return `<div class="fan-card"><b>${esc(b.label)}</b><div class="fan-cell">${esc(b.rationale)}</div><div class="fan-cell">查询 ${own.length} 条 · 保留 ${keepCount} 条</div></div>`;
    })
    .join('');

  const keepQueries = fanout.queries.filter((q) => q.screen.status === 'keep');
  const otherQueries = fanout.queries.filter((q) => q.screen.status !== 'keep');
  const queryList = keepQueries.length === 0 ? '<p class="muted">无有效查询。</p>' : keepQueries.map((q) => fanQueryHtml(q, blockById)).join('');
  const otherList = otherQueries.length === 0
    ? ''
    : `<details style="margin-top:8px"><summary>其他候选查询（其他 URL / 待验证，${otherQueries.length}）</summary><div class="fan-body">${otherQueries.map((q) => fanQueryHtml(q, blockById)).join('')}</div></details>`;
  const excludedList = fanout.excluded.length === 0
    ? ''
    : `<details style="margin-top:8px"><summary>被排除 / 合并的候选查询（${fanout.excluded.length}）</summary><div class="fan-body"><table><thead><tr><th>状态</th><th>候选查询</th><th>分支</th><th>原因</th></tr></thead><tbody>${fanout.excluded
        .map((q) => `<tr><td><span class="tag na">${esc(FAN_SCREEN_LABEL[q.screen.status] ?? q.screen.status)}</span></td><td class="mono">${esc(q.query)}</td><td class="fan-cell">${esc(q.branchLabel)}</td><td class="fan-cell">${esc(q.screen.reason)}${q.screen.mergedInto === '' ? '' : `（合并至 ${esc(q.screen.mergedInto)}）`}</td></tr>`)
        .join('')}</tbody></table></div></details>`;

  const gapBlock = fanout.priorityGaps.length === 0 ? '<p class="muted">未发现内容缺口。</p>' : fanGapTable(fanout.priorityGaps.slice(0, 15));
  const suggestBlock = fanout.suggest.length === 0
    ? `<p class="muted">${esc(fanout.suggestNote)}</p>`
    : `<div class="tags">${fanout.suggest.map((s) => `<span class="tag na" title="${esc(s.sourceRaw)}">${esc(s.query)}</span>`).join('')}</div><p class="muted">${esc(fanout.suggestNote)}</p>`;

  return `${head}
${statusBanner}
<div class="panel">
  <div class="fan-sum"><span>有效查询 <b>${stats.valid}</b> 条</span><span>充分覆盖 <b>${stats.covered}</b></span><span>部分覆盖 <b>${stats.partial}</b></span><span>完全缺失 <b>${stats.missing}</b></span><span>其他 URL <b>${stats.otherUrl}</b></span><span>待验证 <b>${stats.needsVerification}</b></span><span>排除 <b>${stats.excluded}</b> · 合并 <b>${stats.merged}</b></span><span>Uncertain <b>${stats.uncertain}</b></span></div>
  <div class="fan-cell" style="margin-top:6px">${modelLine}</div>
  <div class="fan-cell">页面证据索引：${fanout.evidence.total} 块（表格 ${fanout.evidence.byType.table ?? 0} · 列表 ${fanout.evidence.byType.list ?? 0} · FAQ ${fanout.evidence.byType.faq ?? 0}；${fanout.evidence.truncated ? '已按上限截断' : '未截断'}）</div>
  ${stageLog}
  ${needs}
  <div class="item-title" style="margin-top:12px">动态需求分支（${fanout.branches.length}）</div>
  <div class="fan-branches">${branchCards || '<div class="fan-cell">无分支</div>'}</div>
</div>

<h2>有效查询与诊断（点击查看信息需求与页面证据）</h2>
${queryList}
${otherList}
${excludedList}

<h2>优先处理的内容缺口（${fanout.priorityGaps.length}）</h2>
${gapBlock}

<h2>Google 实时联想（独立通道）</h2>
<div class="panel">
  <div class="item-title">Google Suggest（真实搜索数据，单独展示，不计入 AI 扇出统计）</div>
  ${suggestBlock}
</div>`;
}

export function fanoutMarkdownLines(fanout: FanoutResult): string[] {
  const L: string[] = [];
  const s = fanout.stats;
  L.push('## 查询扇出（Query Fan-Out）与内容缺口诊断', '');
  L.push(`- Seed Query：${fanout.seedQuery || '（未提供）'} · 档位：${fanout.profile}`);
  L.push(`- 状态：${fanout.status} · ${fanout.statusNote}`);
  L.push(`- 模型：${fanout.model.configured ? `${fanout.model.model} @ ${fanout.model.baseUrlHost}` : '未配置（AI 未执行）'}`);
  L.push(
    `- 有效查询 ${s.valid} 条：充分覆盖 ${s.covered} · 部分覆盖 ${s.partial} · 完全缺失 ${s.missing} · 其他 URL ${s.otherUrl} · N/A ${s.na} · Uncertain ${s.uncertain}（参考诊断，不进评分）`,
  );
  L.push(`- 候选 ${s.candidates} 条 · 待验证 ${s.needsVerification} · 排除 ${s.excluded} · 合并 ${s.merged} · 缺口 ${s.gaps} 项`);
  L.push(`- 页面证据索引：${fanout.evidence.total} 块（所有 AI 结论均可回溯到 Block ID）`, '');

  if (fanout.needs !== null) {
    L.push('### 搜索者需求识别', '');
    L.push(`- 用户角色：${fanout.needs.roles.join('、') || '—'}`);
    L.push(`- 搜索目的：${fanout.needs.purposes.join('；') || '—'}`);
    L.push(`- 待完成任务：${fanout.needs.tasks.join('；') || '—'}`);
    L.push(`- 决策阶段：${fanout.needs.decisionStage || '—'}`);
    L.push(`- 关键疑问：${fanout.needs.keyQuestions.join('；') || '—'}`);
    L.push(`- 信息需求：${fanout.needs.informationNeeds.join('；') || '—'}`, '');
  }

  L.push(`### 动态需求分支（${fanout.branches.length}）`, '');
  for (const branch of fanout.branches) {
    const own = fanout.queries.filter((q) => q.branchId === branch.id);
    L.push(`- **${branch.label}**（${own.length} 条）：${branch.rationale || '—'}`);
  }
  if (fanout.branches.length === 0) L.push('- 无');
  L.push('');

  L.push('### 有效查询与诊断', '');
  for (const query of fanout.queries.filter((item) => item.screen.status === 'keep')) {
    const diagnosis = query.diagnosis;
    L.push(`- **[${diagnosis === null ? '未诊断' : (FAN_DIAG_LABEL[diagnosis.status] ?? diagnosis.status)}] \`${query.query}\`**（${query.branchLabel} · ${FAN_SOURCE_LABEL[query.source] ?? query.source}）`);
    if (query.informationNeed !== '') L.push(`  - 信息需求：${query.informationNeed}`);
    if (diagnosis !== null) {
      for (const req of query.infoRequirements) {
        L.push(
          `  - [${FAN_REQ_LABEL[req.status] ?? req.status}] ${req.label}${req.evidenceBlockIds.length === 0 ? '' : ` → ${req.evidenceBlockIds.join(', ')}`}${req.note === '' ? '' : `（${req.note}）`}`,
        );
      }
      if (diagnosis.summary !== '') L.push(`  - 结论：${diagnosis.summary}`);
      if (diagnosis.uncertain) L.push(`  - Uncertain：${diagnosis.uncertainReason}`);
      if (diagnosis.noEvidenceNote !== '') L.push(`  - 无证据说明：${diagnosis.noEvidenceNote}`);
    }
  }
  L.push('');

  const others = fanout.queries.filter((item) => item.screen.status !== 'keep');
  L.push(`### 其他候选查询（其他 URL / 待验证，${others.length}）`, '');
  for (const query of others) {
    L.push(`- [${FAN_SCREEN_LABEL[query.screen.status] ?? query.screen.status}] \`${query.query}\` — ${query.screen.reason || '—'}`);
  }
  if (others.length === 0) L.push('- 无');
  L.push('');

  L.push(`### 被排除 / 合并的候选查询（${fanout.excluded.length}）`, '');
  for (const query of fanout.excluded) {
    L.push(`- [${FAN_SCREEN_LABEL[query.screen.status] ?? query.screen.status}] \`${query.query}\` — ${query.screen.reason}`);
  }
  if (fanout.excluded.length === 0) L.push('- 无');
  L.push('');

  L.push(`### 优先处理的内容缺口（${fanout.priorityGaps.length}）`, '');
  for (const gap of fanout.priorityGaps) {
    L.push(`- **[${FAN_PRIORITY_LABEL[gap.priorityLabel] ?? gap.priorityLabel}] ${gap.requirementLabel}** — 查询：\`${gap.query}\``);
    L.push(`  - 缺口类型：${FAN_GAP_LABEL[gap.gapType] ?? gap.gapType}`);
    L.push(`  - 页面现有证据：${gap.existingEvidence.quote || gap.existingEvidence.blockIds.join(', ') || '页面无相关证据'}`);
    L.push(`  - 建议补充：${gap.suggestion.content}`);
    L.push(`  - 建议位置：${gap.suggestion.placement || '—'}`);
    L.push(`  - 其他 URL 承接：${gap.suggestion.otherUrlRecommended ? `是（${gap.suggestion.otherUrlHint || '—'}）` : '否'}`);
  }
  if (fanout.priorityGaps.length === 0) L.push('- 无');
  L.push('');

  L.push('### Google 实时联想（独立通道，不计入 AI 扇出统计）', '');
  if (fanout.suggest.length === 0) {
    L.push(`- ${fanout.suggestNote}`);
  } else {
    for (const item of fanout.suggest) L.push(`- \`${item.query}\`（${item.sourceRaw}）`);
    L.push(`- 说明：${fanout.suggestNote}`);
  }
  L.push('');
  return L;
}

