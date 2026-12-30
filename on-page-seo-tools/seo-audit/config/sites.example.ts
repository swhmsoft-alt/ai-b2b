/**
 * config/sites.example.ts — 中性站点模板（复刻到其它项目时改这里，或直接改 config/sites.ts）
 *
 * 用法二选一：
 *   A. 把下面内容复制进 config/sites.ts 的 DEFAULT_SITES（推荐，改动集中在一个文件）
 *   B. 不改代码，用环境变量整表覆盖：
 *        SEO_AUDIT_SITES='[{"id":"mysite","label":"example.com","domains":["example.com"],
 *                           "baseUrl":"https://example.com","distDir":"../../dist","brandTerms":["mybrand"]}]'
 *
 * 字段说明：
 *   id         稳定标识（表单 value / 品牌词缓存 key 维度）
 *   label      下拉显示名
 *   domains    允许的主机（精确匹配或子域后缀；DO NOT 用任意后缀通配）
 *   baseUrl    站点根 URL（用于拼接站内路径）
 *   distDir    本地构建产物目录（相对工具根目录）；null = 直接走白名单 HTTP
 *   brandTerms 站点品牌词（品牌词判定恒标注「未验证」）
 */
import type { SiteConfig } from './sites.ts';

export const EXAMPLE_SITES: readonly SiteConfig[] = [
  {
    id: 'example',
    label: 'example.com',
    domains: ['example.com'],
    baseUrl: 'https://example.com',
    // 指向宿主项目的构建产物（工具在 <repo>/tools/seo-audit/ 时，Astro 默认输出是 ../../dist）
    distDir: '../../dist',
    brandTerms: ['example', 'example brand'],
  },
  {
    id: 'example-www',
    label: 'www.example.com（无本地产物，走 HTTP）',
    domains: ['www.example.com'],
    baseUrl: 'https://www.example.com',
    distDir: null,
    brandTerms: ['example'],
  },
];
