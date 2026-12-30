/**
 * config/sites.ts — 站点白名单（可配置默认值）
 *
 * 被审站点 = 4 个欧美外贸 B2B 工业站。站点清单**只**在这里定义（＋环境变量覆盖），
 * 严禁在其它文件中硬编码域名或任何被审站点的路由/URL 清单。
 *
 * 环境变量覆盖（可选）：
 *   SEO_AUDIT_SITES                整表覆盖（JSON 数组，结构同 SiteConfig）
 *   SEO_AUDIT_BASE_URL_<ID>        单站 baseUrl 覆盖，ID 大写，如 SEO_AUDIT_BASE_URL_CNC
 *   SEO_AUDIT_DIST_DIR_<ID>        单站 distDir 覆盖，如 SEO_AUDIT_DIST_DIR_CNC
 *   SEO_AUDIT_DIST_DIR             全局 distDir 兜底（单站未配置时生效）
 *
 * distDir 缺失 = 优雅降级：page-source 直接回落到白名单 HTTP，不报错退出。
 */

export interface SiteConfig {
  /** 稳定 id（表单 value / 缓存 key 维度） */
  id: string;
  /** 下拉显示名 */
  label: string;
  /** 允许的主机：精确匹配，或作为子域后缀（`bozemetal.com` 允许 `www.bozemetal.com`） */
  domains: readonly string[];
  /** 站点根 URL（用于拼接站内路径） */
  baseUrl: string;
  /** 本地构建产物目录（相对工具根目录；null = 无本地产物，走 HTTP） */
  distDir: string | null;
  /** 站点品牌词（品牌词判定恒标注「未验证」） */
  brandTerms: readonly string[];
}

export const DEFAULT_SITES: readonly SiteConfig[] = [
  {
    id: 'bozemetal',
    label: 'bozemetal.com',
    domains: ['bozemetal.com'],
    baseUrl: 'https://www.bozemetal.com',
    distDir: null,
    brandTerms: ['boze', 'bozemetal', 'boze metal'],
  },
  {
    id: 'cnc',
    label: 'cnc.bozemetal.com',
    domains: ['cnc.bozemetal.com'],
    baseUrl: 'https://cnc.bozemetal.com',
    // 本仓库主站构建产物（相对 tools/seo-audit/）。复刻到其它项目时该目录不存在 → 自动降级 HTTP。
    distDir: '../../dist',
    brandTerms: ['boze', 'bozemetal', 'boze titanium'],
  },
  {
    id: 'fastener',
    label: 'fastener.bozemetal.com',
    domains: ['fastener.bozemetal.com'],
    baseUrl: 'https://fastener.bozemetal.com',
    distDir: null,
    brandTerms: ['boze', 'bozemetal'],
  },
  {
    id: 'knives',
    label: 'custommachineknives.com',
    domains: ['custommachineknives.com'],
    baseUrl: 'https://custommachineknives.com',
    distDir: null,
    brandTerms: ['custom machine knives', 'cmk'],
  },
];

const envKey = (prefix: string, id: string): string => `${prefix}_${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;

/** 读取站点白名单（含环境变量覆盖）。仅在运行期入口（CLI / 页面 / page-source）调用。 */
export function loadSites(env: NodeJS.ProcessEnv = process.env): SiteConfig[] {
  const raw = env.SEO_AUDIT_SITES;
  let base: SiteConfig[];
  if (raw && raw.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('SEO_AUDIT_SITES must be a JSON array');
      base = parsed.map((entry) => normalizeSite(entry));
    } catch (error) {
      throw new Error(
        `SEO_AUDIT_SITES 解析失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    base = DEFAULT_SITES.map((site) => ({ ...site }));
  }

  const globalDistDir = env.SEO_AUDIT_DIST_DIR;
  return base.map((site) => {
    const baseUrl = env[envKey('SEO_AUDIT_BASE_URL', site.id)];
    const distDir = env[envKey('SEO_AUDIT_DIST_DIR', site.id)] ?? site.distDir ?? globalDistDir ?? null;
    return {
      ...site,
      baseUrl: baseUrl && baseUrl.trim() !== '' ? baseUrl.trim().replace(/\/+$/, '') : site.baseUrl,
      distDir: distDir === null || distDir.trim() === '' ? null : distDir,
    };
  });
}

function normalizeSite(entry: unknown): SiteConfig {
  if (typeof entry !== 'object' || entry === null) throw new Error('站点条目必须是对象');
  const value = entry as Record<string, unknown>;
  const id = String(value.id ?? '').trim();
  const baseUrl = String(value.baseUrl ?? '').trim();
  if (id === '' || baseUrl === '') throw new Error('站点条目缺少 id 或 baseUrl');
  const domains = Array.isArray(value.domains) ? value.domains.map((d) => String(d)) : [];
  const brandTerms = Array.isArray(value.brandTerms) ? value.brandTerms.map((d) => String(d)) : [];
  const distDir = value.distDir === null || value.distDir === undefined ? null : String(value.distDir);
  return {
    id,
    label: String(value.label ?? id),
    domains: domains.length > 0 ? domains : [hostOf(baseUrl)],
    baseUrl: baseUrl.replace(/\/+$/, ''),
    distDir,
    brandTerms,
  };
}

/** 取 URL 主机（小写、去端口）；非法 URL 返回空串。 */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** 主机是否属于该站点：精确匹配或 `*.domain` 子域匹配（不做任意后缀通配）。 */
export function isHostAllowed(host: string, site: SiteConfig): boolean {
  const h = host.toLowerCase();
  if (h === '') return false;
  return site.domains.some((domain) => {
    const d = domain.toLowerCase();
    return h === d || h.endsWith(`.${d}`);
  });
}

/** 主机是否在任一白名单站点内。 */
export function isHostWhitelisted(host: string, sites: readonly SiteConfig[]): boolean {
  return sites.some((site) => isHostAllowed(host, site));
}

/** 按 id（或 label）查站点。 */
export function resolveSite(sites: readonly SiteConfig[], idOrLabel: string): SiteConfig | undefined {
  const key = idOrLabel.trim().toLowerCase();
  return sites.find((site) => site.id.toLowerCase() === key || site.label.toLowerCase() === key);
}

/**
 * 由页面「站点」输入框里用户填写的**域名或完整 URL** 构造一次性站点配置（自定义输入）。
 *
 * - 不进入 DEFAULT_SITES / 不写死任何域名；只在本次请求内有效（无持久化，符合红线 R3）。
 * - distDir 恒为 null → 本地无产物，取页走 HTTP（SSRF 防护仍由 page-source 兜底）。
 * - 返回 `path`：输入若带路径，供调用方在「单页模式路径为空」时回填。
 * - 解析失败（空、非法 URL、无点号的裸主机名）返回 null → 调用方报可读错误，不产出报告。
 */
export function parseCustomSite(input: string): { site: SiteConfig; path: string } | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host === '' || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) return null;
  const path = parsed.pathname === '/' ? '' : parsed.pathname;
  return {
    site: {
      id: `custom-${host}`,
      label: host,
      domains: [host],
      baseUrl: parsed.origin,
      distDir: null,
      brandTerms: [],
    },
    path,
  };
}

/** 按主机反查站点（HTTP 取页时用于确认最终落地站点）。 */
export function siteForHost(host: string, sites: readonly SiteConfig[]): SiteConfig | undefined {
  return sites.find((site) => isHostAllowed(host, site));
}

/** 把用户输入的路径规范化为以 `/` 开头、以 `/` 结尾的站内路径（Trailing-Slash Mandate）。 */
export function normalizeSitePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '') return '';
  const withoutOrigin = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  const withLead = withoutOrigin.startsWith('/') ? withoutOrigin : `/${withoutOrigin}`;
  const collapsed = withLead.replace(/\/{2,}/g, '/');
  return collapsed.endsWith('/') ? collapsed : `${collapsed}/`;
}
