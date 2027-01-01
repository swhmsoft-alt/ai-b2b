/**
 * POST /api/ingest/discover
 *
 * 输入域名 / URL → 自动探测 sitemap.xml（兼容 sitemap-index，复用 ingest/_shared.scanSitemap）
 * → 兜底提取首页站内链接 → 返回去重排序后的待抓取 URL 列表 + 站点基础画像（自动填充 projects 字段）。
 *
 * 写接口：复用 _lib.requireWrite（x-geo-token ↔ GEO_WRITE_TOKEN）。
 * 请求体：{ site: string, limit?: number (默认 40，上限 200), includeSitemap?: boolean }
 */
import { ApiError, handle, json, readJson, requireWrite, type ApiContext } from '../_lib.ts';
import { asString } from '../../on-page-seo-tools/_llm.ts';
import {
  INGEST_LIMITS,
  buildSiteProfile,
  depthOf,
  extractLinks,
  fetchText,
  isCorePath,
  originOf,
  scanSitemap,
} from './_shared.ts';

interface UrlItem {
  url: string;
  kind: 'core' | 'other';
  depth: number;
}

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const body = await readJson(context.request);

    const site = asString(body.site);
    if (site === '') throw new ApiError(400, 'site 必填（域名或完整 URL）');
    const origin = originOf(site);
    if (origin === null) throw new ApiError(400, `站点无法解析或属于内网地址（SSRF 防护）：${site}`);

    const limitRaw = Number.parseInt(String(body.limit ?? ''), 10);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(INGEST_LIMITS.pageMax, Math.max(1, limitRaw))
      : INGEST_LIMITS.pageDefault;
    const includeSitemap = body.includeSitemap !== false;

    // 首页：站点画像来源 + 链接兜底来源
    const home = await fetchText(`${origin}/`, { timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024 });
    if (!home.ok) throw new ApiError(502, `首页抓取失败（${home.code}）：${home.message}`);

    const collected: string[] = [];
    const seen = new Set<string>();
    const push = (value: string): void => {
      if (seen.has(value)) return;
      seen.add(value);
      collected.push(value);
    };
    push(`${origin}/`);

    let source: 'sitemap' | 'sitemap-index' | 'homepage-links' = 'homepage-links';
    if (includeSitemap) {
      const scan = await scanSitemap(origin);
      const found = scan.urls.length;
      for (const url of scan.urls) push(url);
      if (found > 0) {
        const indexLike = scan.sitemaps.some((map) => /sitemap[_-]?index/i.test(map));
        source = indexLike ? 'sitemap-index' : 'sitemap';
      }
    }

    // sitemap 缺失（或仅 1 条）时用首页链接兜底；不足 8 条同样补充核心页
    if (collected.length < 8) {
      for (const link of extractLinks(home.text, origin)) push(link);
    }

    const items: UrlItem[] = collected.map((url) => ({
      url,
      kind: isCorePath(url) ? 'core' : 'other',
      depth: depthOf(url),
    }));
    items.sort((a, b) => {
      const rank = (item: UrlItem): number => (item.kind === 'core' ? 0 : 1);
      return rank(a) - rank(b) || a.depth - b.depth || a.url.localeCompare(b.url);
    });

    const truncated = items.length > limit;
    const urls = items.slice(0, limit);
    const profile = buildSiteProfile(home.text, origin);

    return json({
      ok: true,
      origin,
      source,
      truncated,
      total: items.length,
      coreCount: urls.filter((item) => item.kind === 'core').length,
      urls,
      profile,
    });
  });
}
