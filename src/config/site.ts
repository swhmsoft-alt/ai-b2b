/**
 * 全局站点配置：品牌 / 域名 / 表单端点。
 * 品牌名与域名暂缓确认，此处集中占位，后续只改本文件即可全局生效。
 */
export const SITE = {
  brand: 'NEXFORGE INDUSTRIAL',
  brandShort: 'NEXFORGE',
  legalName: 'NEXFORGE INDUSTRIAL (Placeholder) — 待确认正式公司主体',
  tagline: '营销 + 算法 + AI 的出海制造询盘增长体系',
  siteUrl: 'https://example.com',
  locale: 'zh-CN',
  contact: {
    email: 'bd@example.com',
    whatsapp: '+86 000 0000 0000',
    wechat: 'NEXFORGE_BD',
  },
  /**
   * RFQ 提交端点：优先使用环境变量 PUBLIC_RFQ_ENDPOINT（Webhook / 自建接口）。
   * 未配置时回落到 Cloudflare Pages Function：/api/rfq
   * （若使用 PHP 主机，可将 PUBLIC_RFQ_ENDPOINT 指向 /submit-rfq.php）
   */
  rfqEndpoint: import.meta.env.PUBLIC_RFQ_ENDPOINT || '/api/rfq',
} as const;

export const NAV_LINKS = [
  { href: '/services/', label: '核心营销服务' },
  { href: '/algorithms/', label: '底层算法引擎' },
  { href: '/products/', label: 'AI 提效工具' },
  { href: '/case-studies/', label: '实战增长案例' },
] as const;
