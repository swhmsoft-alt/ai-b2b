/**
 * /on-page-seo-tools/ · Cloudflare Pages Function（Workers 运行时）
 *
 * GET  → 交给静态页 src/pages/on-page-seo-tools/index.astro（context.next()）
 * POST → 取页（_fetch.ts）→ auditPage（复用 on-page-seo-tools/seo-audit 引擎）→ 同页返回报告 HTML
 *
 * 无持久化：不写 KV / D1 / cookie / localStorage；结果只存在于本次响应。
 * 引擎与规则全部来自 seo-audit 子项目（唯一真源），本文件不做任何评分判断。
 */
import { auditPage, buildDoc } from '../../../on-page-seo-tools/seo-audit/lib/audit-engine.ts';
import { DEFAULT_PROFILE, PROFILES, type Profile } from '../../../on-page-seo-tools/seo-audit/config/seo-rules.ts';
import { fetchTargetPage } from './_fetch.ts';
import { runFanout } from './_fanout.ts';
import { renderErrorPage, renderReportPage, type FormValues } from './_render.ts';

interface Env {
  ASSETS?: { fetch: (input: Request | string, init?: RequestInit) => Promise<Response> };
}
interface PagesContext {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
}

const html = (body: string, status: number): Response =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });

const emptyValues = (): FormValues => ({ site: '', path: '', profile: DEFAULT_PROFILE, keywords: '' });

export async function onRequest(context: PagesContext): Promise<Response> {
  if (context.request.method !== 'POST') return context.next();
  try {
    return await handleAudit(context.request);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return html(renderErrorPage('INTERNAL_ERROR', `服务端异常：${message}`, emptyValues()), 500);
  }
}

async function handleAudit(request: Request): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return html(renderErrorPage('FORM_INVALID', '表单解析失败（需要普通 form 提交）', emptyValues()), 400);
  }

  const site = String(form.get('site') ?? '').trim();
  const path = String(form.get('path') ?? '').trim();
  const keywordsRaw = String(form.get('keywords') ?? '');
  const profileRaw = String(form.get('profile') ?? DEFAULT_PROFILE);
  const profile: Profile = (PROFILES as readonly string[]).includes(profileRaw)
    ? (profileRaw as Profile)
    : DEFAULT_PROFILE;
  const values: FormValues = { site, path, profile, keywords: keywordsRaw };

  const keywords = keywordsRaw
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k !== '');
  if (keywords.length === 0) {
    return html(renderErrorPage('KEYWORDS_REQUIRED', '目标关键词必填（1–5 个，逗号分隔）', values), 400);
  }
  if (keywords.length > 5) {
    return html(renderErrorPage('KEYWORDS_TOO_MANY', `目标关键词最多 5 个（当前 ${keywords.length} 个）`, values), 400);
  }

  const page = await fetchTargetPage(site, path);
  if (!page.ok) return html(renderErrorPage(page.code, page.message, values), 502);

  let host = '';
  try {
    host = new URL(page.finalUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }

  const report = auditPage({
    html: page.html,
    url: page.finalUrl,
    profile,
    targetKeywords: keywords,
    siteId: `custom-${host}`,
    brandTerms: [],
    transfer: null,
  });

  // 查询扇出（Query Fan-Out）缺口诊断：纯规则 + Google 联想词，参考诊断不进评分
  const doc = buildDoc(page.html, page.finalUrl);
  const tableRows: string[] = [];
  doc.$('table tr').each((_, el) => {
    const rowText = doc.$(el).text().replace(/\s+/g, ' ').trim();
    if (rowText !== '') tableRows.push(rowText);
  });
  const fanout = await runFanout({
    page: {
      title: doc.title,
      headings: doc.headings.filter((heading) => heading.level <= 3),
      tableText: tableRows.join('\n'),
      bodyText: doc.text,
      jsonLdTypes: report.schema.types ?? [],
    },
    keywords,
    profile,
  });

  return html(renderReportPage({ report, values, finalUrl: page.finalUrl, keywords, fanout }), 200);
}
