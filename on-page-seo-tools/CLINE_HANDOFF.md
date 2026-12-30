# CLINE HANDOFF — 内部 On Page SEO 体检工具（v2.0.0）

> **这份文档的用途**：把整个子项目（含 4 轮迭代史、真实 API、可复制代码骨架、任务票、门禁命令、踩坑登记）
> 压缩成一份可以直接贴给 Cline 的开发指令。Cline 读完即可**复刻**或**继续迭代**，不需要再去读 602 行 SPEC。
> 需要细节时再按文末「延伸阅读」定点查 `docs/SPEC.md` / `README.md` / `docs/PORTING.md`。

---

## 0. 怎么把这份文档交给 Cline

```
按 tools/seo-audit/docs/CLINE_HANDOFF.md 执行。
先读 §1 红线与 §2 现状快照，输出「会话上下文摘要」（当前版本/文件数/门禁），
然后只做我指定的 ticket（T#），不要顺手改别的东西。
每个 ticket 完成后跑 §8 的门禁命令并把输出贴出来。
```

只做**复刻**时追加一句：
```
目标仓库：<你的仓库>。按 §9「复刻路径」的 T1–T6 执行，跳过 T7 以后。
```

---

## 1. 定位与红线（不可协商）

| # | 红线 |
|---|---|
| R1 | **自含子项目**：`tools/seo-audit/` 自带 `package.json` / `astro.config.mjs` / `tsconfig.json` / `vitest.config.ts`；**禁止** import 宿主 `src/**`、`data/**`，**禁止**使用宿主路径别名（`@/`、`@lib/`、`@config/`、`@layouts/`、`@components/`、`@assets/`、`@utils/`） |
| R2 | **只有 1 个页面路由**（`src/pages/index.astro`）；禁止 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history` |
| R3 | **无持久化**：无 cookie / session / localStorage / 数据库；无登录；无 React islands |
| R4 | **宿主零改动**：宿主 `src/**`、`astro.config.mjs`、`package.json`、`scripts/**` 一字不改；宿主 `output` 保持 `'static'` |
| R5 | **引擎纯度**：`lib/audit-engine.ts` 入参只有 `(html, url, profile, targetKeywords, brandTerms, transfer)`；禁止 `process.env` / `fs` / 网络 / `Date.now()` / `Math.random()`（`tests/t8-engine-purity.test.ts` 会扫源码断言） |
| R6 | **域名只出现在** `config/sites.ts`、`config/sites.example.ts`、`tests/*`、`docs/*`、`README.md`；其它文件写死域名 → `check:portable` 失败 |
| R7 | **不接任何模型 / 收费 API**：语义变体靠本地词表，相似度靠字符 3-gram Dice |
| R8 | **不编造 URL**：工具只读被审站既有路径；不新增任何站点 URL |
| R9 | **PowerShell 5.1**：不支持 `&&`，用 `;` 或分行；路径含 `[...]` 要加引号 |
| R10 | 阈值都是**可配置默认值**，不是 Google 排名规则；报告里不得出现"保证排名"类承诺 |

---

## 2. 现状快照（2026-12-30，v2.0.0）

| 项 | 值 |
|---|---|
| 版本 | `package.json` → `2.0.0`；报告内 `scoringVersion: '2.0'` |
| Node | `>= 22.6`（`engines`）；本机 v25.2.1 / npm 11.6.2 |
| 源文件 | **48 个**（+ MANIFEST + PACKAGE_INFO = zip 50 条目） |
| 测试 | **17 文件 / 96 用例**（`tests/t3…t19`，无 t1/t2） |
| 评分 | 7 模块加权 100 分制；**仅 P0 可封顶**；参考指标不进分母 |
| 页面 | `src/pages/index.astro`（POST 同页返回；510+ 行）；组件 `ReportView.astro`、`MatrixView.astro` |
| CLI | `node scripts/audit-cli.ts --site <id> --path <p> --keywords "a,b" [--profile] [--json] [--detail]`；或 `--file ./x.html` |
| 分发包 | `dist-package/seo-audit-tool-v2.0.0.zip`（703.1 KB，sha256 `d76a6f1f…ac940`） |
| 最后一次全绿门禁 | `check:portable` 0 · `tsc --noEmit` 0 · `vitest` 96 · `astro build` Complete · 解包复刻验证通过 |
| 未做 | git commit / push / 部署（等人工授权） |

**命令速查（在 `tools/seo-audit/` 内执行）**

```powershell
npm ci                  # 依赖只装在本子项目
npm run check:portable  # 可移植性自检
npm run typecheck       # tsc --noEmit
npm test                # vitest run（91）
npm run build           # astro build → ./dist（output:'server'）
npm start               # node ./dist/server/entry.mjs（4321）
npm run dev             # astro dev（4322，避开宿主 4321）
npm run audit -- --site cnc --path /parts/ --keywords "custom titanium parts"
npm run package         # 打包 → dist-package/seo-audit-tool-v2.0.0.zip
```

---

## 3. 迭代史（5 轮，做迭代时按这个脉络理解"为什么是现在这样"）

| 轮次 | 日期 | 触发 | 做了什么 | 留下的门禁/测试 |
|---|---|---|---|---|
| **v0.1 规格** | 2026-12-25 | 需要一份能落地的设计 | 只写文档：`docs/SPEC.md`（v0.1）+ `docs/IMPLEMENTATION_PLAN.md`（阶段 0–4、每阶段读写白名单、验收命令、风险登记） | 无代码 |
| **阶段 0–4 首次落地** | 2026-12-30 | 用户授权落位 = **B（`tools/seo-audit/` 自含子项目）** | 阶段 0 文档 → 1 配置层（sites/keyword-rules）→ 2 纯引擎 + 取页层 → 3 单页 UI → 4 单元测试与门禁。宿主仅 `tsconfig.json` exclude `"tools"` + `.gitignore` + `scope-map.json` | `tests/t1…t7`（后 t1/t2 被删） |
| **V2.0 评分重写** | 2026-12-30 | V1 的"扣分型"评分把参考指标也算进分母，导致"数字不好看就扣分"、误判严重 | 7 模块 = **15/15/25/10/10/15/10 = 100**；`referenceOnly`（密度/唯一词占比/HTML 绝对体积/ALT 原始数量/JSON-LD 类型数/内链总数）只展示；`impact` P0–P3；**封顶只允许 P0**（`P0_CAPS`）；新增 `lib/size-profile.ts`（体积构成 + gzip/brotli 本地估算）、`lib/intent.ts`（意图与能力项）、`lib/demand.ts`；`DocModel` 增内容单元/FAQ；报告改 6 字段 | `tests/t9…t16`（矩阵绿、测试分档、Schema 质量、图片、重复、评分 v2） |
| **真实报告校准轮** | 2026-12-30 | 用真实 `/parts/` 报告反向找误判 | ① Organization 区分**声明 vs 引用** + 父子组织关系不判重复 → 改判 `multiple-entities-related`；② 意图能力项证据改为**内容单元**（来源位置 + 证据类型，禁止无条件复用）；③ **相似段落**识别包含关系（不判重复，near-dup 降 P2 + needsReview）；④ 内链重复按区块/锚文本/模板分类（**只同区块计分**，跨区块 24 / 模板 33 不计）；⑤ 锚文本按**可访问名称**（img alt / aria-label / svg title）；⑥ TOC 降为可选 UX（权重 0）；⑦ 体积建议**只基于实测重复**（重复 SVG / 重复 CSS 声明块）；⑧ FAQ **逐条**比对问题+答案（11/11 匹配）；⑨ 评分全程原始精度，仅最终 `round1` | `tests/t17-calibration.test.ts`、`tests/t18-intent-evidence.test.ts`；`/parts/` 复检 raw 97.558 → 97.6、mustFix 0 |
| **UI 加宽** | 2026-12-30 | 报告表宽被压 | `index.astro:148` → `main` 改 `mx-auto w-full max-w-[1680px] px-4 py-8 sm:px-6 lg:px-8`（两次加宽后定型） | 构建通过 |
| **打包分发轮** | 2026-12-30 | 要复制到其它 Astro SSG 项目 | UA 中性化 `Internal-SEO-Audit/2.0 (+internal)`；`version 2.0.0` + `engines.node>=22.6`；新增 `config/sites.example.ts`、`docs/PORTING.md`、`scripts/check-portable.mjs`、`scripts/package.mjs`（零依赖 store-zip）；宿主 `.gitignore` 加 `tools/*/dist-package/` | 解包到 `%TEMP%` 跑完 `npm ci` → check:portable → tsc → 91 测试 → build → CLI 冒烟，全通过 |
| **自定义站点输入轮** | 2026-12-30 | 页面「站点」为下拉，只能审白名单内的站 | `config/sites.ts` 新增 `parseCustomSite`（域名/完整 URL → 一次性 `SiteConfig`，`distDir:null`、`brandTerms:[]`，非法输入返回 `null`）；`index.astro` 的 `<select name="site">` 改 `<input list="site-options">` + `<datalist>`（白名单仅作候选）；白名单未命中时构造自定义站点并把 `effectiveSites=[...sites, custom]` 传 `getPage`（SSRF/白名单校验不变，只放行该主机及其子域）；单页路径为空且输入带路径时自动回填 | `tests/t19-custom-site.test.ts`（5 用例）→ **17 文件 / 96 用例**；源文件 47 → 48 个（打包 50 条目）；新 zip 703.1 KB sha256 `d76a6f1f…ac940`；`docs/SPEC.md` 附录 C |

**迭代留下的 3 条设计铁律**（改代码时别破坏）：
1. **参考指标不进分母**（`referenceOnly: true` 的项权重必须为 0）
2. **只有 P0 能封顶总分**；P1/P2/P3 只在模块内警告/扣分
3. **每条结论都要有 `rationale`（依据）与 `evidence`（证据）**；推断类必须 `evidenceKind: 'heuristic'`，品牌词判定恒标「未验证」

---

## 4. 架构与模块职责（真实文件 + 行数）

```
浏览器 form POST ──▶ src/pages/index.astro（zod 校验 → resolveSite → getPage → auditPage）
                          │                                   │
                          │                                   ├─ lib/page-source.ts（本地 dist 优先 → 白名单 HTTP）
                          │                                   ├─ lib/audit-engine.ts（纯引擎，唯一评分入口）
                          │                                   └─ lib/size-profile.ts（体积构成 + gzip/brotli 估算）
                          └─▶ components/ReportView.astro（6 字段 + 3 摘要 + 折叠明细）
                              components/MatrixView.astro（多页对比：14 指标行 + 1 展开行）

CLI：scripts/audit-cli.ts ──▶ getPage + auditPage（与网页同一份 AuditReport）
```

| 文件 | 行数 | 职责 | 关键导出 |
|---|---|---|---|
| `config/sites.ts` | 161 | 站点白名单 + env 覆盖 + host 校验 | `SiteConfig` `DEFAULT_SITES` `loadSites` `hostOf` `isHostAllowed` `isHostWhitelisted` `resolveSite` `siteForHost` `normalizeSitePath` |
| `config/seo-rules.ts` | 434 | **唯一规则真源**：权重/阈值/P0 封顶/意图/能力项/Schema 规则 | `SCORING_VERSION` `Profile` `MODULE_RULES` `P0_CAPS` `DEMAND_ELEMENTS` `CAPABILITY_RULES` `INTENT_CAPABILITY_MATRIX` `TITLE_RULE` `DUPLICATION_RULE` `SCHEMA_RULES` … |
| `config/keyword-rules.ts` | — | 词法层常量 | `KEEP_PATTERNS` `EN_STOPWORDS` `ZH_STOPWORDS` `SEMANTIC_VARIANTS` `DUP_ALLOWLIST` `CJK_PATTERN` `DENSITY_*` |
| `lib/doc-model.ts` | 577 | cheerio DOM 抽取（链接 9 类 / 图片 5 角色 / 内容单元 / FAQ / 体积字节 / JSON-LD 块） | `buildDoc` `extractMainText` `collectLinks` `collectImages` `measureSizes` `extractContentUnits` `extractFaqItems` `parseJsonLdBlocks` |
| `lib/tokenize.ts` | — | 分词（Intl.Segmenter + CJK）、停用词、保留模式、3-gram Dice | `tokenize` `findKeepMatches` `lightStem` `targetTokenSequences` `countOccurrences` `coverage` `charTrigramDice` |
| `lib/scoring.ts` | — | 重复检测 / 关键词分析 / 逐项判分 / 模块装配 | `analyzeDuplication` `analyzeKeywords` `computeImageStats` `buildItem` `scoreAllModules` `round2` 类型 `CheckItem` `ModuleReport` `Status` |
| `lib/schema-audit.ts` | — | JSON-LD 质量（语法/实体关系/内容一致/FAQ 逐条） | `auditSchema` 类型 `SchemaAudit` |
| `lib/intent.ts` | 297 | 页面类型 + 搜索意图 + 能力项覆盖（规则/本地启发式） | `detectPageType` `detectIntent` `evaluateCapabilities` `analyzeIntent` |
| `lib/demand.ts` | 233 | 需求承接元素 + 内链统计 | `detectDemand` `computeLinkStats` |
| `lib/brand.ts` | 80 | 品牌词判定（按站点隔离 + 5 分钟 TTL 缓存） | `judgeBrand` `judgeBrandCached` `clearBrandCache` `brandCacheSize` `brandCacheKey` |
| `lib/page-source.ts` | 305 | 取页：本地 `dist` 优先 → 白名单 HTTP；SSRF 防护 | `getPage` `assertHostSafe` `isBlockedIp` `PAGE_SOURCE_LIMITS` `fail` |
| `lib/size-profile.ts` | — | 体积构成 + gzip/brotli 估算 + 建议 | `byteLength` `compressionSizes` `sizeAdvice` `formatBytes` `formatPercent` |
| `lib/matrix.ts` | 178 | 多页对比矩阵（固定 15 行） | `buildMatrixRows` `greenFlags` `MATRIX_TOTAL_ROWS` `MATRIX_METRIC_KEYS` |
| `lib/audit-engine.ts` | 352 | **纯引擎主入口** | `auditPage` `applyP0Caps` `buildDensityBoard` `computeFocusScore` `round1` + 类型 `AuditReport` `AuditInput` |
| `scripts/audit-cli.ts` | 224 | CLI（文本 / `--json` / `--detail`） | — |
| `scripts/check-portable.mjs` | 150 | 可移植性自检（退出码 0/1） | — |
| `scripts/package.mjs` | 179 | 零依赖 store-zip 打包 + MANIFEST + sha256 | — |

---

## 5. 关键代码骨架（**可直接复制**，与仓库真实内容一致）

### 5.1 `package.json`（全文）

```json
{
  "name": "seo-audit-tool",
  "description": "Internal On Page SEO audit tool (self-contained subproject)",
  "type": "module",
  "version": "2.0.0",
  "private": true,
  "engines": { "node": ">=22.6" },
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "start": "node ./dist/server/entry.mjs",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "audit": "node scripts/audit-cli.ts",
    "check:portable": "node scripts/check-portable.mjs",
    "package": "node scripts/package.mjs"
  },
  "dependencies": {
    "@astrojs/node": "^9.4.0",
    "@tailwindcss/vite": "^4.1.17",
    "astro": "^5.16.0",
    "cheerio": "^1.1.2",
    "tailwindcss": "^4.1.17",
    "zod": "^3.25.76"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "typescript": "^5.9.3",
    "vitest": "^3.2.4"
  }
}
```

### 5.2 `astro.config.mjs`（全文；**必须** `output:'server'`）

```js
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  output: 'server',                                  // POST → 同页 SSR 报告，必需
  adapter: node({ mode: 'standalone' }),
  trailingSlash: 'always',
  server: { port: 4322 },                            // 避开宿主 4321
  security: { checkOrigin: false },                  // 无 cookie/session，访问控制交给公司网关
  vite: { plugins: [tailwindcss()] },
});
```

### 5.3 `tsconfig.json`（全文）

```json
{
  "extends": "astro/tsconfigs/strict",
  "include": [
    "config/**/*.ts", "lib/**/*.ts", "scripts/**/*.ts", "tests/**/*.ts",
    "src/**/*.ts", ".astro/types.d.ts"
  ],
  "exclude": ["dist", "node_modules"],
  "compilerOptions": {
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "forceConsistentCasingInFileNames": true,
    "types": ["node"]
  }
}
```

> 注意 `allowImportingTsExtensions: true` —— 全项目 import 都带 `.ts` 后缀（`'../config/sites.ts'`），
> 这样 `node scripts/audit-cli.ts` 可以直跑，无需 ts-node。

### 5.4 `vitest.config.ts`（全文）

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
```

### 5.5 `config/sites.ts` — 站点契约（**复刻时只改这一个文件**）

```ts
export interface SiteConfig {
  id: string;              // 稳定 id（表单 value / 缓存 key）
  label: string;           // 下拉显示名
  domains: readonly string[];   // 精确匹配 or 子域后缀（bozemetal.com 允许 www.bozemetal.com）
  baseUrl: string;
  distDir: string | null;       // 相对工具根目录；null = 走 HTTP；缺目录 → 自动降级 HTTP
  brandTerms: readonly string[]; // 品牌词判定恒标「未验证」
}

// env 覆盖（优先级高于 DEFAULT_SITES）
//   SEO_AUDIT_SITES               整表 JSON 覆盖
//   SEO_AUDIT_BASE_URL_<ID>       单站 baseUrl
//   SEO_AUDIT_DIST_DIR_<ID>       单站 distDir（如 SEO_AUDIT_DIST_DIR_CNC）
//   SEO_AUDIT_DIST_DIR            全局 distDir 兜底
export function loadSites(env?: NodeJS.ProcessEnv): SiteConfig[];
export function resolveSite(sites: readonly SiteConfig[], idOrLabel: string): SiteConfig | undefined;
export function isHostAllowed(host: string, site: SiteConfig): boolean;
```

### 5.6 `config/seo-rules.ts` — 两类结构（评分的唯一真源）

```ts
export interface CheckItemRule {
  id: string;                 // 全项目唯一，报告 metrics.itemScores 的 key
  title: string;
  weight: number;             // 模块内权重；0 = 参考指标
  referenceOnly?: boolean;    // true → 只展示、不进分母（权重必须 0）
  impact: Impact;             // 'P0' | 'P1' | 'P2' | 'P3' | 'none'
  advice: string;
  profiles?: readonly Profile[];   // 仅对某些档位生效
  naWhen?: string;            // 判 N/A 的时机（人工可读）
  evidenceKind?: 'rule' | 'heuristic';
}
export interface ModuleRule { id: string; title: string; weight: number; items: readonly CheckItemRule[]; }

// 7 模块，权重合计 100（改动前先算总和）
export const MODULE_RULES: readonly ModuleRule[] = [
  { id: 'crawl-index',    title: 'A · 可抓取与索引',          weight: 15, items: [ /* canonical 6 / noindex 6 / hreflang 4 / reachable 4 / html-size 0 ref */ ] },
  { id: 'structure',      title: 'B · Title / H1 与语义结构', weight: 15, items: [ /* title-length 0 ref / title-keyword 8 / title-truncation 6 / h1-unique 8 / h1-keyword 8 / heading-hierarchy 6 */ ] },
  { id: 'intent-content', title: 'C · 搜索意图与内容质量',    weight: 25, items: [ /* intent-page-type 6 / intent-match 8 / intent-coverage 10 / … */ ] },
  // D 内链 · E Schema · F 图片与多模态 · G 体积与性能 → 10 / 10 / 15 / 10
];

export interface CapRule { itemId: string; cap: number; basis: string; }
export const P0_CAPS: readonly CapRule[] = [ /* 只有这些条目能把总分压到 cap 以下 */ ];
```

> **改权重的自检**：`MODULE_RULES.map(m => m.weight)` 求和必须 === 100；每个模块内 `items` 的
> `weight > 0` 项之和会被归一化，所以模块内部不必等于模块权重，但**别把 referenceOnly 的项写成非 0 权重**。

### 5.7 `lib/audit-engine.ts` — 引擎契约（入参/出参）

```ts
export interface AuditInput {
  html: string;
  url: string;
  profile?: Profile;                 // 默认 'b2b-product'
  targetKeywords?: readonly string[];
  siteId?: string;                   // 仅用于品牌词缓存 key 隔离
  brandTerms?: readonly string[];
  transfer?: { gzipBytes: number | null; brotliBytes: number | null; note: string } | null;
}

export interface AuditReport {
  url: string; profile: Profile; scoringVersion: string;
  rawScore: number;                  // 7 模块加权（封顶前）
  finalScore: number;                // 封顶后（仅 P0）
  caps: CapHit[];
  modules: ModuleReport[];
  densityBoard: DensityRow[];
  brand: BrandJudgement;             // 品牌词判定（未验证标注）
  wordCount: number; focusScore: number;
  renderingRisk: 'ssr' | 'csr-risk';
  meta: { canonical?: string; noindex: boolean; hreflang: string[]; htmlBytes: number };
  sizes: SizeBreakdown; compression: CompressionSizes | null; sizeAdvice: string[];
  linkStats: LinkStats; schema: SchemaAudit; intent: IntentReport; dup: DupReport;
  keyword: KeywordReport; images: ImageStats;
  issues: { mustFix: IssueItem[]; optimize: IssueItem[]; review: IssueItem[] };
  metrics: { itemScores: Record<string, number>; itemStatus: Record<string, string>;
             internalLinks: number; bodyLinks: number; imagesMissingAlt: number;
             blockingAssets: number; heroImagePresent: boolean };
}

export function auditPage(input: AuditInput): AuditReport;     // 纯函数，同输入必同输出
export function applyP0Caps(modules: readonly ModuleReport[]): { caps: CapHit[]; limit: number | null };
export const round1 = (v: number) => Math.round(v * 10) / 10;  // 只在最终输出用一次
```

### 5.8 `src/pages/index.astro` — 单页 POST 骨架（真实片段，结构照抄）

```astro
---
import { z } from 'zod';
import '../styles/global.css';
import ReportView from '../components/ReportView.astro';
import MatrixView from '../components/MatrixView.astro';
import type { MatrixColumn } from '../../lib/matrix.ts';
import { auditPage, type AuditReport } from '../../lib/audit-engine.ts';
import { getPage } from '../../lib/page-source.ts';
import { compressionSizes } from '../../lib/size-profile.ts';
import { loadSites, resolveSite } from '../../config/sites.ts';
import { DEFAULT_PROFILE, PROFILES, PROFILE_LABELS, type Profile } from '../../config/seo-rules.ts';

export const prerender = false;              // 必须：服务器输出

const formSchema = z.object({
  mode: z.enum(['single', 'compare']),
  site: z.string().min(1, '请选择站点'),
  path: z.string().optional().default(''),
  urls: z.string().optional().default(''),
  profile: z.enum(['b2b-product', 'guide', 'comparison']),
  keywords: z.string().min(1, '目标词必填'),
});

const sites = loadSites();

if (Astro.request.method === 'POST') {
  const formData = await Astro.request.formData();
  const raw = { mode: String(formData.get('mode') ?? 'single'), /* site / path / urls / profile / keywords */ };
  // ← 之后：zod 校验 → resolveSite(sites, siteId) → getPage(...) → auditPage({ html, url, profile, targetKeywords, siteId, brandTerms }) → 同页渲染
}
---
<main class="mx-auto w-full max-w-[1680px] px-4 py-8 sm:px-6 lg:px-8">
  {singleReport && <ReportView report={singleReport} keywords={keywordList} />}
  {columns.length > 0 && <MatrixView columns={columns} />}
</main>
```

**硬要求**：原生 `<form method="POST">`、**同页返回**、无 fetch/JSON API、无 localStorage；读取失败只渲染中文错误（含 `code`），**不产出半份报告**。

### 5.9 `scripts/audit-cli.ts` — 参数解析（真实片段）

```ts
interface Args { site?: string; path?: string; file?: string; profile: Profile; keywords: string[]; json: boolean; detail: boolean; }

function parseArgs(argv: readonly string[]): Args {
  const args: Args = { profile: DEFAULT_PROFILE, keywords: [], json: false, detail: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]!; const value = argv[i + 1];
    if (key === '--site' && value !== undefined) { args.site = value; i += 1; }
    else if (key === '--path' && value !== undefined) { args.path = value; i += 1; }
    else if (key === '--file' && value !== undefined) { args.file = value; i += 1; }
    else if (key === '--profile' && value !== undefined) {
      if (!PROFILES.includes(value as Profile)) throw new Error(`未知档位：${value}（可选：${PROFILES.join(' | ')}）`);
      args.profile = value as Profile; i += 1;
    } else if (key === '--keywords' && value !== undefined) {
      args.keywords = value.split(',').map((k) => k.trim()).filter((k) => k !== ''); i += 1;
    } else if (key === '--json') args.json = true;
    else if (key === '--detail') args.detail = true;
  }
  return args;
}
```

**约定**：`--keywords` 逗号分隔；`--json` 输出与网页同一份 `AuditReport`；读取失败 → 只打印中文错误 + 退出码 1（**不产出报告**）。

### 5.10 评分不变量（改 `lib/scoring.ts` 前必须知道）

```
模块得分 = Σ(item.weight × itemScore) / Σ(item.weight)      // 只算 weight>0 且 status !== 'na' 的项
itemScore ∈ {0..1}；status ∈ { 'pass' | 'warn' | 'fail' | 'na' }
总分 rawScore = Σ(module.weight × moduleScore) / 100          // 7 模块权重和 == 100
finalScore = min(rawScore, min(P0_CAPS 命中的 cap))           // 只有 P0 项能封顶
输出时 round1(finalScore)                                       // 全程原始精度，只在最后 round 一次
```

- `naWhen` 命中 → 该 item 从分母剔除（不是 0 分）
- `referenceOnly: true` → 不进分母，只出现在报告的数字卡片/明细里
- 任何新指标必须先想清楚：**它是"该扣分"还是"只该展示"**；拿不准就 `referenceOnly`
- 重复/相似度判定宁可 `needsReview`（P2）也不要误报 P0

### 5.11 测试模板（照这个写法加新测试，`tests/t19-*.test.ts`）

```ts
import { describe, expect, it } from 'vitest';
import { auditPage } from '../lib/audit-engine.ts';

const HTML = `<html lang="en"><head>
  <title>Grade 5 Titanium CNC Parts | Boze</title>
  <link rel="canonical" href="https://cnc.bozemetal.com/materials/grade-5/" />
  <link rel="alternate" hreflang="en" href="https://cnc.bozemetal.com/materials/grade-5/" />
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"BreadcrumbList"},{"@type":"Service"}]}</script>
</head><body>
  <header><nav><a href="/">Home</a></nav></header>
  <main>
    <h1>Grade 5 Titanium Parts</h1>
    <p>Grade 5 titanium is Ti-6Al-4V, supplied to ASTM B348. Request a quote.</p>
    <h2>Specification</h2>
    <table><tr><td>Tolerance ±0.005 mm</td></tr></table>
    <img src="/a.webp" alt="grade 5 titanium bar" width="1200" height="800" />
    <img src="/b.webp" alt="cnc machining" width="800" height="600" loading="lazy" />
    <form action="/rfq/"><input name="email" /><button>Request a quote</button></form>
    <a href="mailto:sales@bozemetal.com">mail</a>
    <a href="/products/grade-5/">grade 5</a><a href="/rfq/">rfq</a><a href="/materials/">materials</a>
  </main>
  <footer>footer</footer>
</body></html>`;

const URL = 'https://cnc.bozemetal.com/materials/grade-5/';

describe('T19 新规则（对应 SPEC §X）', () => {
  it('同输入两次调用结果深度相等（纯度/可复现）', () => {
    const input = { html: HTML, url: URL, profile: 'b2b-product' as const, targetKeywords: ['grade 5 titanium', 'ti-6al-4v'], siteId: 'cnc', brandTerms: ['boze'] };
    expect(auditPage(input)).toEqual(auditPage(input));
  });

  it('新规则行为符合预期', () => {
    const report = auditPage({ html: HTML, url: URL, targetKeywords: ['grade 5 titanium'] });
    expect(report.metrics.itemStatus['<item-id>']).toBe('pass');
    expect(report.rawScore).toBeGreaterThan(0);
  });
});
```

**测试编号规则**：`t<N>-<topic>.test.ts`，N 从 3 开始（t1/t2 已删）；每个测试文件头部 `describe` 写清「对应 SPEC 章节」。
**每条新规则至少 1 个正例 + 1 个反例**；跨档位（`b2b-product` / `guide` / `comparison`）行为不同的要各测一遍。

---

## 6. 任务票（Cline 直接照做；一次只做一张）

### A. 复刻类（换仓库/换站点）

| # | 任务 | 产出 | 验收 |
|---|---|---|---|
| **T1** | 落地骨架 | 复制 `config/ lib/ scripts/ src/ tests/` + `package.json` + `package-lock.json` + `astro.config.mjs` + `tsconfig.json` + `vitest.config.ts` + `docs/` + `README.md` 到 `<repo>/tools/seo-audit/` | 目录结构与本文 §4 表一致 |
| **T2** | 宿主排除 3 处 | 宿主 `tsconfig.json` exclude 加 `"tools"`；`.gitignore` 加 `tools/*/{node_modules,dist,.astro,.vite,*.log,dist-package}/`；（AstroFlow 才做）`data/systems/scope-map.json` 加 `tools/` → `infra` | 宿主 `tsc`/`astro check` 不报工具；`git status` 只见新目录 |
| **T3** | 配置被审站点 | 改 `config/sites.ts` 的 `DEFAULT_SITES`（参考 `config/sites.example.ts`），或设 `SEO_AUDIT_SITES` | `resolveSite(sites,'<你的id>')` 有值；`check:portable` 通过 |
| **T4** | 安装 + 跑通 | `npm ci` → `check:portable` → `typecheck` → `test` → `build` | 91 用例绿；build `Complete!` |
| **T5** | CLI 冒烟 | `node scripts/audit-cli.ts --site <id> --path <某真实路径> --keywords "<词>"` （或 `--file`） | 出报告；或只出中文错误 + 退出码 1 |
| **T6** | 宿主回归 | 跑宿主原有构建（AstroFlow 是 7 步门禁） | 宿主产物 HTML 数不变、无跨系统串改 |

### B. 开发类（加能力，注意顺序）

| # | 任务 | 产出 | 验收 |
|---|---|---|---|
| **T7** | 新增一条评分项 | `config/seo-rules.ts` 加 `CheckItemRule`（选定 weight + impact + advice + evidenceKind，拿不准就 `referenceOnly:true, weight:0`）+ `lib/scoring.ts` 里给判分 + 新增 `tests/t19-*.test.ts` | 模块权重和仍 100；新 item 出现在 `report.metrics.itemStatus`；正反例都测 |
| **T8** | 新增阈值常量 | 阈值写进 `config/seo-rules.ts`（带注释说明是**可配置默认值**），**禁止**在 `lib/**` 里写魔法数字 | `grep` 无裸数字阈值；`check:portable` 通过 |
| **T9** | 新增 DOM 抽取 | `lib/doc-model.ts` 扩 `DocModel` + `buildDoc`，在 `lib/audit-engine.ts` re-export | `t8-engine-purity` 仍绿（无 `fs`/`Date.now`/`Math.random`） |
| **T10** | 新增报告展示块 | `src/components/ReportView.astro` 加折叠块（沿用现有 `<details>` + Tailwind 类，**不引入新组件库**） | `build` 通过；`index.astro` 仍只有 1 个路由 |
| **T11** | 新增对比矩阵指标 | `lib/matrix.ts` 加 metric key + 行定义（`max`/`min`/`bool-true`），同步 `MATRIX_TOTAL_ROWS` 与 `MATRIX_METRIC_KEYS` | `t9-matrix-green` 绿（绿旗规则与新行自洽） |
| **T12** | 新可移植性约束 | 往 `scripts/check-portable.mjs` 加规则（**记得把自身文件加入跳过列表**，否则自检误报） | `npm run check:portable` 退出码 0 |

**T7 的推荐流程（易错，按顺序）**：
1. 先想清楚：这是"该扣分"还是"只展示" → 决定 `weight` 与 `referenceOnly`
2. 在 `config/seo-rules.ts` 落 item（id 全局唯一、`impact` 保守选 P2 起步）
3. 在 `lib/scoring.ts` 写判分，必须用 `buildItem(...)` 产出统一结构（含 `rationale` 与 `evidence`）
4. 在 `lib/audit-engine.ts` 把结果塞进 `AuditReport.metrics` 或对应子报告
5. 写测试：正例 + 反例 + 跨档位（若 `profiles` 有限定）
6. 跑 §8 全部门禁
7. 更新 `docs/SPEC.md`（新增章节）+ 本文 §3 迭代史加一行

---

## 7. 踩坑登记（都是本项目真实踩过的）

| # | 坑 | 表现 | 正确做法 |
|---|---|---|---|
| K1 | **PowerShell 5.1 没有 `&&`** | 命令链静默失败 | 用 `;` 或分行；`Select-String` 代替 `grep` |
| K2 | **`[...]` 被当通配符** | `Get-Content src/pages/[...slug].astro` 读不到 | 路径加单引号 |
| K3 | **`Start-Process -WorkingDirectory` 用短路径** | `DirectoryNotFoundException` | 先 `[System.IO.Path]::GetFullPath($p)` 再传 |
| K4 | **前台跑长命令被杀** | `npm ci` / `astro build` 中途断 | `Start-Process ... -WindowStyle Hidden -RedirectStandardOutput x.log` 后台跑再读日志 |
| K5 | **编辑器写入正则字面量时反斜杠被吃** | 写 `/^tests\\//` 变成 `/^tests\\/`（语法/语义都错） | 写完立刻 `Select-String` 复核；路径比较统一 `.replace(/\\/g,'/')` 后再匹配 |
| K6 | **自检脚本扫到自己** | `check-portable` 报自己的域名/绝对路径 | 在文件循环里 `if (rel === 'scripts/check-portable.mjs') continue;` |
| K7 | **`distDir` 不存在** | 复刻后首次跑就报错 | 设计上**必须**降级 HTTP（`page-source.ts`），不能抛错 |
| K8 | **`security.checkOrigin` 默认拦截 POST** | 浏览器提交报 403 | `astro.config.mjs` 设 `security: { checkOrigin: false }`（工具无 cookie/session） |
| K9 | **端口撞宿主 dev** | 打开的不是工具 | 工具 `server.port = 4322`，`npm start` 用 4321 |
| K10 | **`undefined` slug** | 宿主 AstroFlow 历史事故 | 工具不产出站点 URL；复刻时若涉及宿主路由，禁 `\|\| undefined`，用 `\|\| ''` |
| K11 | **`package.mjs` 用第三方 zip 库** | 多一个依赖、复刻时要装 | 内置 store-zip（CRC32 + 本地头 + 中央目录），零依赖 |
| K12 | **参考指标写成非 0 权重** | 分数莫名被扣 | `referenceOnly:true` 必须 `weight: 0`；`t16-scoring-v2` 会抓 |

---

## 8. 门禁命令（每张票做完必跑，按顺序）

```powershell
cd tools\seo-audit
npm run check:portable                 # 必须 0（portable）
npm run typecheck                      # 必须 0
npm test                               # 必须全绿（当前 16 文件 / 91 用例）
npm run build                          # 必须出现 [build] Complete!
node scripts/audit-cli.ts --site cnc --path /parts/ --keywords "custom titanium parts"   # 冒烟（可选）
npm run package                        # 改过文件后重新打包，得到新 sha256
```

**改过宿主文件时追加**（仅 AstroFlow 仓库）：

```powershell
cd <repo 根>
node scripts/check-system-belonging.mjs --ci   # 必须 "No cross-system edits detected"
node scripts/check-undefined-slugs.mjs         # 必须 0 issues
git status --short                              # 不得有临时 *.log / .tmp*
```

**禁止**：跳过门禁直接宣称完成；把 `vitest` 的跳过（skipped）当通过；未跑 `build` 就说"应该能构建"。

---

## 9. 复刻路径（换到另一个 Astro SSG 项目；最短 6 步）

```powershell
# 1. 解包（或整目录复制）
Expand-Archive tools\seo-audit\dist-package\seo-audit-tool-v2.0.0.zip -DestinationPath $env:TEMP\pkg -Force
New-Item -ItemType Directory -Force <repo>\tools | Out-Null
Move-Item $env:TEMP\pkg\seo-audit <repo>\tools\seo-audit

# 2. 宿主 3 处排除（见 T2）

# 3. 安装（工作目录用绝对路径）
$t = [System.IO.Path]::GetFullPath('<repo>\tools\seo-audit')
Start-Process npm.cmd -ArgumentList 'ci','--no-audit','--no-fund' -WorkingDirectory $t -WindowStyle Hidden -RedirectStandardOutput $env:TEMP\ci.log

# 4. 改站点配置（config/sites.ts 或 SEO_AUDIT_SITES）

# 5. 门禁（§8）

# 6. CLI 冒烟
node scripts/audit-cli.ts --site <id> --path <真实路径> --keywords "<目标词>"
```

**复刻后必然要改的只有 2 个文件**：`config/sites.ts`（站点）、（可选）`lib/page-source.ts` 的 UA 字符串。
**复刻后必然要确认的 1 件事**：`distDir` 指到宿主的构建产物目录（Astro 默认 `<repo>/dist` → 在 `tools/seo-audit/` 里写 `../../dist`）；指不到就自动走 HTTP，不会炸。

---

## 10. 延伸阅读（按需定点读，别一次性全读）

| 想知道 | 读 |
|---|---|
| 完整评分模型、模块/条目定义、封顶规则、词法、矩阵 15 列、FAQ 细则 | `docs/SPEC.md`（602 行；正文 v0.1 + 附录 A V2.0 + 附录 B 校准轮） |
| 为什么这样分阶段、每阶段的读写白名单与验收命令 | `docs/IMPLEMENTATION_PLAN.md`（165 行） |
| 使用者视角的口径说明（给同事看） | `README.md`（210 行） |
| 复刻步骤与宿主排除清单 | `docs/PORTING.md`（144 行） |
| 每条测试在测什么 | `tests/t3…t18` 的 `describe` 标题（与 SPEC 条款一一对应） |

---

## 11. 交接检查清单（Cline 收尾必答）

- [ ] 我改的文件全部在 `tools/seo-audit/` 内（或已明确授权宿主 3 处排除）
- [ ] `npm run check:portable` 退出 0
- [ ] `npm run typecheck` 退出 0
- [ ] `npm test` 全绿，且**用例数不少于 91**（新增规则必须新增用例）
- [ ] `npm run build` 出现 `Complete!`
- [ ] 若改过源码：已 `npm run package` 并回报新 zip 路径 / 大小 / sha256
- [ ] 若做了新迭代：本文 §3 迭代史加了一行 + `docs/SPEC.md` 有对应章节
- [ ] 没有残留 `*.log` / `.tmp*` / `dist-package` 以外的临时文件
- [ ] 没有 commit / push / 部署（除非用户明确授权）
