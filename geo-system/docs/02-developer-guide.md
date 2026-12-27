---
title: 系统架构与开发文档
description: Astro SSG 三层架构、data/*.json 数据模型与前缀规范、双视图开关、分层双语与构建校验链路。
order: 2
audience: 开发者 / Cline AI 编程助手
---

# 系统架构与开发文档（Developer Guide）

> 读者：维护 `geo-system/` 的开发者、代码审查者与 AI 编程助手
> 技术栈：Astro 7.5（`output: 'static'`）+ Preact 岛 + 原生 CSS 变量；无后端、无第三方 UI 库

## 1. 三层解耦架构（Three-Layer Architecture）

| 层 | 载体 | 职责 |
|---|---|---|
| 数据层 Data Layer | `data/<模块>/*.json` | 单一事实来源（Single Source of Truth）：一条记录一个文件，文件名即 id；`fixture: true` 为演示沙盘数据，`false`/缺省为企业真实数据 |
| 计算与校验层 Logic & Validation | `scripts/validate.mjs`、`src/lib/*.ts` | 字段/枚举/类型校验 → 跨模块引用完整性 → 断点检测 → 产出 `src/generated/gaps.json`；页面层调用 `geo-algorithms.ts` 计算 ECS / DAG / ACVI |
| 表现层 Presentation | `src/pages/*.astro`、`src/components/*` | Astro SSG 静态输出；Preact 岛负责表格筛选；商业视图（默认，隐藏研发字段）/ 开发者调试视图；分层双语 |

## 2. 数据模型与前缀规范（Data Model & ID Prefix）

数据位于 `data/<模块>/*.json`，**一条记录一个文件**，文件名即 id，格式 `<前缀>-<语义slug>.json`（全小写）。

| 模块（模块名） | 前缀 | 必填字段（节选） | 引用字段 |
|---|---|---|---|
| scenarios 场景 | `sce-` | title, role, stage, task, successCriteria, market | — |
| demands 需求 | `dem-` | title, keyword, type, text, market, source | scenarioIds → scenarios |
| intents 意图 | `int-` | title, intentType, task, contentForm, satisfactionCriteria | demandIds → demands |
| competitors 竞争 | `cmp-` | title, competitor, gap, ourClaim | demandIds → demands；evidenceIds → evidences |
| entities 实体 | `ent-` | name, type, description；可选 corroborationSources（站外交叉佐证渠道） | — |
| evidences 证据 | `evi-` | title, claim, source, data, publishedAt, updatedAt, subject, url | entityIds → entities；contentIds → contents |
| contents 内容 | `cnt-` | title, url, updatedAt, boundary | demandIds / intentIds / evidenceIds；可选 entityIds（三层漏斗按实体判站外佐证） |
| indexations 索引 | `idx-` | title, channel, checkAt, status | contentIds → contents |
| citations 引用 | `cit-` | title, platform, query, cited, checkAt；可选 recommendationReason / recommendedCount | contentIds → contents, evidenceRefs → evidences；可选 position / sentiment / inShortlist / competitors |
| actions 行为 | `act-` | title, cta, landingUrl, event, period, metric；可选 slaHours / rfqFunnel（5 步询盘漏斗） | contentIds → contents |
| measurements 测量 | `msr-` | title, refType, refId, hypothesis, variantA/B, result, decision, createdAt；可选 attributionModel（归因模型）/ trackedEngines（监测引擎，如 ChatGPT、Google AI、Perplexity）/ abTestStatus（实验迭代状态） | refType + refId |
| compliance 合规 | `cpl-` | title, refType, refId, type, status, reviewedAt；可选 expiryAlertDays（事实过期预警周期，天）/ hallucinationCheck（AI 幻觉巡检状态）/ exportCompliance（出口与隐私合规核查项） | refType + refId |

- 所有 schema 定义在 `src/content.config.ts`（zod，`astro/zod`），并在末尾追加 `.catchall(z.unknown())` 以透传扩展字段（如 `en*` 双语语料）。
- 引用字段只填目标记录的**文件名（不含 `.json`）**，例如 `"demandIds": ["dem-titanium-grade5-cnc-supplier"]`。
- 枚举与字段说明见 `/schema/` 页面与 `src/lib/schemaDocs.ts`。

## 3. `fixture` 演示 / 真实数据切换机制

- `fixture: true`：演示沙盘数据，仅用于跑通链路；首页会显示提示，校验脚本对其不阻断。
- `fixture: false` 或缺省：企业真实数据，指标默认按真实数据统计。
- 演示数据与真实数据可以共存，但对外交付前应把演示记录删除或改写为真实数据。

## 4. 双视图（商业视图 / 开发者调试视图）

- 状态存储在 `localStorage['geo-dev-mode']`（`'1'` 开启 / 其它关闭），跨页面持久化。
- `<head>` 内联脚本在首次绘制前把状态写到 `<html data-dev="on|off">`，避免闪烁。
- CSS 规则：`[data-dev='off'] .dev-only { display: none !important; }`。
- 标记为 `.dev-only` 的内容：`LAYER XX`、数据前缀（`sce-`）、演示/真实计数、`data/*.json` 状态行、详情页原始 `id`、数据源路径、驼峰代码字段名（`successCriteria`）等。
- 规则：新增研发类字段时必须加 `dev-only` 类，禁止在商业视图默认暴露。

## 5. 分层双语（Layered Bilingual）规范

- 只做「短标签双语」，**长句说明保持纯中文**（避免卡片折行破坏等高布局）。
- 模块标题：`MODULE_COPY[key].title`（中文）+ `enTitle`（英文），渲染为两行，英文 `truncate`。
- 字段标签：`FIELD_LABELS`（中文）· `FIELD_LABELS_EN`（英文），渲染为 `中文 · English`。
- 导航：`Dashboard.astro` 的 `NAV` 每项 `{ href, label, en }`，纵向双行。
- 阶段：`StageLanes.astro` 的 `STAGES` 每项 `{ no, title, en, goal, keys }`。
- 语料：数据记录中如需英文对照，使用 `en + 首字母大写的字段名`（如 `enTask`、`enConstraints`）；详情页检测到即渲染 EN 对照块，`en*` 字段不会进入「其他信息」表。

## 6. 构建校验链路（Build & Validation Pipeline）

```
npm run dev      → node scripts/validate.mjs  && astro dev
npm run validate → 仅跑校验
npm run check    → astro check && node scripts/validate.mjs
npm run build    → prebuild(validate) → astro build（输出 dist/）
npm run deploy   → build + npx wrangler pages deploy
```

`scripts/validate.mjs` 的检查项：

1. id 前缀与必填字段、枚举值、数组 / 布尔类型（规则表 `RULES`）。
2. 跨模块引用完整性：`*Ids`、`refId` 指向不存在的记录 → 记为「断链」警告。
3. 证据六要素完整率（`source / data / publishedAt / subject / url / conflicts`）。
4. 环节断点：需求无意图承接、内容无证据支撑、内容无索引记录、内容无引用记录（页面层 DAG 另含：有引用无推荐 / 有推荐无证据回链 / 询盘无响应机制）。
5. **errors 阻断构建；warnings 写入 `src/generated/gaps.json`** 并在 `/gaps/` 展示。

页面层算法（`src/lib/geo-algorithms.ts`）在构建期实时计算：
- `scoreEvidences()` → ECS 证据置信度（首页 KPI #1 与 `/gaps/` 过期预警）。
- `detectBreakpoints()` → DAG 七类断点（需求悬空 / 无据断言 / 抓取黑洞 / 转化漏水 / 有引用无推荐 / 有推荐无证据回链 / 询盘无响应机制）。
- `computeAcvi()` → AI 引用可见度指数（详见 `03-algorithm-research.md`）。

## 7. 目录结构（Directory Map）

```
geo-system/
├─ data/                    12 模块 JSON（Git 唯一真相源）
├─ docs/                    本套文档（3 份 Markdown，由 /docs/ 页面渲染）
├─ scripts/validate.mjs     构建期确定性校验
├─ src/
│  ├─ content.config.ts     12 个集合 + docs 集合的 zod schema
│  ├─ lib/                  modules / loader / chain / relations / fieldLabels
│  │                        schemaDocs / geo-algorithms
│  ├─ components/           StageLanes / DiagnosticCta / ChainMap / ModuleTable
│  ├─ layouts/Dashboard.astro  Header（中英导航 / 开发者开关 / CTA）+ Footer
│  ├─ pages/
│  │  ├─ index.astro        首页（KPI + 四阶段漏斗 + 12 模块栅格 + 诊断 CTA）
│  │  ├─ gaps.astro         断点报告（含 DAG 断点与 ECS 过期预警）
│  │  ├─ schema.astro       数据字典
│  │  ├─ docs/              /docs/ 索引与文档渲染
│  │  └─ m/[module]/…       模块列表页与详情页（全部详情页共用 [id].astro）
│  └─ styles/               global.css / home.css / detail.css / docs.css
└─ wrangler.toml            Cloudflare Pages 配置（pages_build_output_dir = ./dist）
```

## 8. 新增模块 / 新增页面的步骤

**新增一个数据模块**：
1. 建 `data/<新模块>/` 并写入首批 JSON（文件名带前缀）。
2. `src/content.config.ts` 增加 `defineCollection`（zod schema + `.catchall(z.unknown())`）并加入 `collections`。
3. `src/lib/loader.ts` 的 `switch` 增加一个 `case`。
4. `src/lib/modules.ts` 增加 `MODULES` 定义与 `MODULE_COPY` 文案（`title / enTitle / short / crumb / pitch`）。
5. `src/lib/fieldLabels.ts` 增加字段中英文标签；`scripts/validate.mjs` 的 `RULES` 增加校验规则；`src/lib/schemaDocs.ts` 补字段说明。

**新增一个页面**：在 `src/pages/` 下新建 `*.astro`，用 `Dashboard.astro` 布局；样式写在对应 CSS 文件（全局 `global.css`、首页 `home.css`、详情页 `detail.css`、文档 `docs.css`）。

## 9. 部署（Cloudflare Pages）

- 纯静态输出（无 adapter）：Pages 项目 `geo-system`，构建命令 `npm run build`，输出 `dist`。
- 手动部署：`npm run deploy`（内部使用 `npx wrangler pages deploy`）。
- 说明：Astro 6+ 的 `@astrojs/cloudflare` 适配器不再支持 Pages；本项目为纯静态，不受影响。若未来引入写入 API / SSR，需迁移到 Cloudflare Workers。

## 10. 故障排查（Troubleshooting）

| 现象 | 原因 | 处理 |
|---|---|---|
| 构建报「缺必填字段 / 枚举」 | JSON 字段缺失或枚举拼写错误 | 按 `/schema/` 修正 JSON |
| `/gaps/` 出现「断链」 | 引用字段指向不存在的 id | 补记录或修正 id |
| 首页「待修复链路断点 > 0」 | 存在七类 DAG 断点 | 按断点报告中的修复建议处理 |
| 详情页英文对照块不显示 | JSON 未写 `en*` 字段 | 在记录中补 `enTitle` / `enTask` 等 |
| 页面研发字段意外可见 | 缺少 `dev-only` 类 | 检查模板并为研发字段补 `.dev-only` |
| `/docs/` 页面为空 | `docs/*.md` 缺少 frontmatter | 按 `title / description / order / audience` 补 frontmatter |
