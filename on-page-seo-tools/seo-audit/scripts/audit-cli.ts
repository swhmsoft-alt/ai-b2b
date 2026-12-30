/**
 * scripts/audit-cli.ts — CLI（V2.0）：与网页同一份报告结构
 *
 *   node scripts/audit-cli.ts --site cnc --path /parts/ --keywords "Custom Titanium Parts"
 *   node scripts/audit-cli.ts --site cnc --path /parts/ --profile guide --keywords "..." --detail
 *   node scripts/audit-cli.ts --site cnc --path /parts/ --keywords "..." --json
 *   node scripts/audit-cli.ts --file ./page.html --keywords "..."
 *
 * 读取失败：只打印可读中文错误（含 code），**不产出任何报告**，退出码 1。
 */
import { readFileSync } from 'node:fs';
import { loadSites, resolveSite } from '../config/sites.ts';
import { DEFAULT_PROFILE, PROFILES, type Profile } from '../config/seo-rules.ts';
import { getPage } from '../lib/page-source.ts';
import { auditPage, type AuditReport } from '../lib/audit-engine.ts';
import { compressionSizes, formatBytes, formatPercent } from '../lib/size-profile.ts';

interface Args {
  site?: string;
  path?: string;
  file?: string;
  profile: Profile;
  keywords: string[];
  json: boolean;
  detail: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { profile: DEFAULT_PROFILE, keywords: [], json: false, detail: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]!;
    const value = argv[i + 1];
    if (key === '--site' && value !== undefined) {
      args.site = value;
      i += 1;
    } else if (key === '--path' && value !== undefined) {
      args.path = value;
      i += 1;
    } else if (key === '--file' && value !== undefined) {
      args.file = value;
      i += 1;
    } else if (key === '--profile' && value !== undefined) {
      if (!PROFILES.includes(value as Profile)) throw new Error(`未知档位：${value}（可选：${PROFILES.join(' | ')}）`);
      args.profile = value as Profile;
      i += 1;
    } else if (key === '--keywords' && value !== undefined) {
      args.keywords = value.split(',').map((k) => k.trim()).filter((k) => k !== '');
      i += 1;
    } else if (key === '--json') args.json = true;
    else if (key === '--detail') args.detail = true;
  }
  return args;
}

function renderIssues(title: string, items: AuditReport['issues']['mustFix']): string[] {
  const L: string[] = ['', `== ${title}（${items.length}）==`];
  for (const item of items) {
    L.push(`  [${item.impact}] ${item.title} — ${item.result}`);
    L.push(`       依据: ${item.rationale}`);
    if (item.evidence !== undefined) L.push(`       证据: ${item.evidence.slice(0, 200)}`);
    L.push(`       建议: ${item.advice}`);
  }
  return L;
}

function renderText(report: AuditReport, detail: boolean): string {
  const L: string[] = [];
  const s = report.sizes;
  L.push(`URL: ${report.url}`);
  L.push(`档位: ${report.profile} · 评分版本: V${report.scoringVersion}`);
  L.push(`总分: ${report.finalScore}（封顶前 ${report.rawScore}）`);
  if (report.caps.length > 0) {
    L.push('封顶（仅 P0 可触发）:');
    for (const cap of report.caps) L.push(`  - [${cap.itemId}] 上限 ${cap.cap} — ${cap.basis}`);
  }
  L.push(`正文词数: ${report.wordCount} · 主题聚焦度(参考): ${report.focusScore}% · 品牌词: ${report.brand.label}`);
  L.push(`渲染风险: ${report.renderingRisk === 'csr-risk' ? 'CSR 风险（只审源码）' : 'SSR'}`);

  L.push('', '== 模块得分（7 模块加权 = 100）==');
  for (const m of report.modules) {
    L.push(`  ${m.title}: ${m.score.toFixed(1)}/${m.maxScore.toFixed(0)} × 权重 ${m.weight} → ${(m.ratio * 100).toFixed(1)}%`);
  }

  L.push(...renderIssues('真实问题（必须修复 P0/P1）', report.issues.mustFix));
  L.push(...renderIssues('优化建议（P2/P3）', report.issues.optimize));
  L.push(...renderIssues('需人工确认', report.issues.review));

  L.push('', '== HTML 体积构成 ==');
  L.push(`  原始总大小   ${formatBytes(s.totalBytes)}`);
  L.push(`  内联 CSS     ${formatBytes(s.inlineCssBytes)} (${formatPercent(s.inlineCssBytes, s.totalBytes)})`);
  L.push(`  内联 JS      ${formatBytes(s.inlineJsBytes)} (${formatPercent(s.inlineJsBytes, s.totalBytes)})`);
  L.push(`  内联 SVG     ${formatBytes(s.inlineSvgBytes)} (${formatPercent(s.inlineSvgBytes, s.totalBytes)})`);
  L.push(`  JSON-LD      ${formatBytes(s.inlineJsonLdBulleBytes)} (${formatPercent(s.inlineJsonLdBulleBytes, s.totalBytes)})`);
  L.push(`  Base64 图片  ${formatBytes(s.base64Bytes)} (${formatPercent(s.base64Bytes, s.totalBytes)})`);
  L.push(`  主内容(main) ${formatBytes(s.mainContentBytes)} · 模板外壳 ${formatBytes(s.templateBytes)}`);
  L.push(`  Gzip         ${report.compression?.gzipBytes == null ? 'N/A' : formatBytes(report.compression.gzipBytes)}`);
  L.push(`  Brotli       ${report.compression?.brotliBytes == null ? 'N/A' : formatBytes(report.compression.brotliBytes)}`);
  L.push(`  说明         ${report.compression?.note ?? '未计算（N/A）'}`);
  for (const advice of report.sizeAdvice) L.push(`  → ${advice}`);

  const ls = report.linkStats;
  L.push('', '== 内链分类 ==');
  L.push(`  全部 ${ls.total} · 导航 ${ls.nav} · 页脚 ${ls.footer} · 面包屑 ${ls.breadcrumb} · 正文 ${ls.body} + 产品 ${ls.product} + 服务 ${ls.service} + 转化 ${ls.conversion} · 跨子域 ${ls.crossSubdomain} · 其他 ${ls.other}`);
  L.push(`  正文内链去重 ${ls.bodyUnique} · 正文内重复 ${ls.duplicates} · 无效 ${ls.invalid} · 无语义锚文本 ${ls.genericAnchors} · 导航页脚占比 ${(ls.navShare * 100).toFixed(0)}%`);

  const sc = report.schema;
  L.push('', '== Schema 实体关系 ==');
  L.push(`  JSON-LD 块 ${sc.blockCount}（合法 ${sc.validBlockCount}）· 类型: ${sc.types.join(', ') || '无'}`);
  L.push(`  Organization 声明 ${sc.organizationDeclarations} · 引用 ${sc.organizationReferences} · 判定 ${sc.organizationFinding}（@id: ${sc.organizationIds.join(', ') || '无'}）`);
  if (sc.organizationRelations.length > 0) L.push(`  实体关系: ${sc.organizationRelations.slice(0, 3).join(' | ')}`);
  L.push(`  断裂 @id: ${sc.brokenRefs.join(', ') || '无'} · 引用不匹配: ${sc.missingLinks.join(', ') || '无'}`);
  L.push(`  重复节点: @id ${sc.duplicateNodeIds.length} · 实体 ${sc.duplicateEntityKeys.length}（节点总数 ${sc.jsonLdNodeCount}）`);
  L.push(`  Breadcrumb 末项: ${sc.breadcrumbLast ?? 'n/a'}（与当前路径一致: ${sc.breadcrumbMatchesUrl === null ? '未校验' : sc.breadcrumbMatchesUrl}）`);
  L.push(`  FAQPage ${sc.faqSchemaCount} 问 / 可见 FAQ ${sc.faqVisibleCount} 条 → ${sc.faqParity}（匹配 ${sc.faqDetail.matched.length} · Schema独有 ${sc.faqDetail.schemaOnly.length} · 答案不一致 ${sc.faqDetail.answerMismatch.length} · 重复 ${sc.faqDetail.duplicates.length} · 页面多出 ${sc.faqDetail.visibleOnly.length}）`);
  for (const f of sc.findings) L.push(`  [${f.level}] ${f.message}`);

  L.push('', '== 内容重复检测 ==');
  L.push(`  唯一词占比（参考）${(report.dup.uniqueRatio * 100).toFixed(0)}% · 检查句子 ${report.dup.checkedSentences} · 跳过术语句 ${report.dup.allowlistedTokens}`);
  L.push(`  完全重复句子 ${report.dup.exactSentences.length} 组 · 相似段落 ${report.dup.similarPairs.length} 组 · 模板化句 ${report.dup.boilerplate.length} 组`);
  for (const d of report.dup.exactSentences.slice(0, 5)) L.push(`    ×${d.count} ${d.text}`);

  L.push('', '== 搜索意图诊断（规则 + 本地启发式）==');
  L.push(`  页面类型: ${report.intent.pageTypeLabel} — ${report.intent.pageTypeEvidence.join('; ')}`);
  L.push(`  目标词意图: ${report.intent.intentLabel} — ${report.intent.intentEvidence.join('; ')}`);
  L.push(`  页面主题词: ${report.intent.topicTerms.join(', ')}`);
  L.push(`  能力项覆盖: ${report.intent.covered}/${report.intent.mandatory}（无法确认 ${report.intent.unknown}）`);
  for (const cap of report.intent.capabilities) {
    const mark = cap.state === 'covered' ? '✓' : cap.state === 'unknown' ? '?' : '✗';
    L.push(`    ${mark} ${cap.label}${cap.evidence === undefined ? '' : ` — ${cap.evidence.slice(0, 120)}`}`);
  }

  if (detail) {
    L.push('', '== 逐项明细（状态 / 结果 / 证据 / 影响 / 依据）==');
    for (const module of report.modules) {
      for (const item of module.items) {
        L.push(`  [${item.status}${item.referenceOnly === true ? '·参考' : ''}] ${item.title} — ${item.result}（${item.score}/${item.weight}${item.impact === 'none' ? '' : ` · ${item.impact}`}）`);
        L.push(`     依据: ${item.rationale}`);
        if (item.evidence !== undefined) L.push(`     证据: ${item.evidence.slice(0, 200)}`);
      }
    }
  }
  return L.join('\n');
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`参数错误：${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (args.keywords.length === 0) {
    console.error('参数错误：--keywords 必填（1–5 个，逗号分隔）');
    return 1;
  }
  if (args.keywords.length > 5) {
    console.error('参数错误：关键词最多 5 个');
    return 1;
  }

  let html = '';
  let url = '';
  let siteId = 'file';
  let brandTerms: readonly string[] = [];

  if (args.file !== undefined) {
    try {
      html = readFileSync(args.file, 'utf8');
    } catch (error) {
      console.error(`读取失败 [LOCAL_NOT_FOUND]：${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    url = `file://${args.file}`;
  } else {
    if (args.site === undefined || args.path === undefined) {
      console.error('参数错误：单页体检需要 --site 与 --path（或改用 --file）');
      return 1;
    }
    const sites = loadSites();
    const site = resolveSite(sites, args.site);
    if (site === undefined) {
      console.error(`站点错误 [SITE_NOT_ALLOWED]：未找到站点 ${args.site}`);
      return 1;
    }
    const result = await getPage({ site, target: args.path, sites });
    if (!result.ok) {
      console.error(`读取失败 [${result.code}]：${result.message}`);
      return 1;
    }
    html = result.html;
    url = result.finalUrl;
    siteId = site.id;
    brandTerms = site.brandTerms;
  }

  const report = auditPage({
    html,
    url,
    profile: args.profile,
    targetKeywords: args.keywords,
    siteId,
    brandTerms,
    transfer: compressionSizes(html),
  });

  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderText(report, args.detail)}\n`);
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(`未预期错误：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });


