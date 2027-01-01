# GEO System V1 · 第一批改造开发计划

> 依据：`开发文档/GEO-System-V1.md`
> 代码盘点对象：`geo-system/`（项目实体，位于 `ai-b2b` 仓库根目录下，非独立 Git 仓库）
> 盘点日期：2027-01-01
> 结论口径：仅记录实际检查到的代码事实，路径均真实存在。

---

## 0. 实际检查的文件清单

配置与脚本：`geo-system/package.json`、`geo-system/astro.config.mjs`、`geo-system/wrangler.toml`、`geo-system/tsconfig.json`、`geo-system/scripts/validate.mjs`、`geo-system/scripts/fanout-selftest.ts`

数据与 Schema：`geo-system/src/content.config.ts`、`geo-system/data/`（14 个 JSON，全部 `fixture: true`）、`geo-system/src/generated/gaps.json`

库：`geo-system/src/lib/modules.ts`、`loader.ts`、`dataset.ts`、`relations.ts`、`chain.ts`、`geo-algorithms.ts`、`fieldLabels.ts`、`schemaDocs.ts`

组件与布局：`geo-system/src/components/ModuleTable.tsx`、`ChainMap.astro`、`StageLanes.astro`、`DiagnosticCta.astro`、`geo-system/src/layouts/Dashboard.astro`

页面：`geo-system/src/pages/index.astro`、`gaps.astro`、`schema.astro`、`m/[module]/index.astro`、`m/[module]/[id].astro`、`docs/index.astro`、`docs/[slug].astro`、`on-page-seo-tools/index.astro`

Worker 侧：`geo-system/functions/on-page-seo-tools/_middleware.ts`（以及 `_fetch.ts` / `_fanout.ts` / `_llm.ts` / `_render.ts` / `_evidence.ts`）

文档：`geo-system/docs/01-user-manual.md`、`02-developer-guide.md`、`03-algorithm-research.md`、`04-deploy-runbook.md`

现状基线：`astro 7.5.1` + `@astrojs/preact 6.1.7`，`output: 'static'`，无 adapter；无 `.env`；无任何 `.sql` 迁移；无 D1 绑定；仓库内不存在 CRUD 代码与任何 `/api` 路由。

---

## 1. 阶段 A：代码盘点结论（10 问）

| # | 问题 | 实际结论 |
|---|---|---|
| 1 | 12 模块对应哪些页面 / 组件 / 数据文件 | 列表页 `src/pages/m/[module]/index.astro`（`getStaticPaths` 由 `MODULES` 生成 12 条）；详情页 `src/pages/m/[module]/[id].astro`；列表组件 `src/components/ModuleTable.tsx`；链路图 `src/components/ChainMap.astro` + `src/lib/chain.ts`；模块定义唯一来源 `src/lib/modules.ts`（12 个 key、`prefix`、`columns`、`MODULE_COPY`）；数据 `data/<module>/<id>.json`，**文件名即记录 id** |
| 2 | 每个模块当前是否已有新增 / 编辑 / 删除能力 | **全部没有**。`ModuleTable.tsx` 仅实现搜索、`仅看真实数据` 勾选、列排序；详情页 `[id].astro` 为纯只读展示（含 `citations` 推荐诊断卡、`actions` RFQ 漏斗卡）。无写接口、无表单、无删除按钮 |
| 3 | 现有 Schema 是否可直接用于数据库 | 结构可复用，但**不能直接引用**：12 个 `z.object` 内嵌在 `src/content.config.ts` 的 `defineCollection` 中，且 `import { z } from 'astro/zod'`、依赖 `astro:content`，Worker 运行时无法 import。需抽离为纯 schema 模块，供 `content.config.ts` 与 API 双向复用 |
| 4 | 现有 JSON 数据之间有哪些关联关系 | 数组引用字段：`scenarioIds`→scenarios、`demandIds`→demands、`intentIds`→intents、`evidenceIds`→evidences、`entityIds`→entities、`contentIds`→contents；单引用字段：`measurements` / `compliance` 的 `refType` + `refId`（`refType` 枚举含 10 个模块）；反向索引与上下游计算在 `src/lib/relations.ts::buildRelations`（纯函数），链路边定义在 `src/lib/chain.ts::EDGE_DEFS`（10 条边） |
| 5 | 现有算法是否依赖 Node.js / 文件系统 / 构建时环境 | `geo-algorithms.ts`（`ECS_WEIGHTS`、`scoreEvidence`、`scoreEvidences`、`detectBreakpoints`、`countCitations`、`countRecommendations`、`evaluateCitationFunnel`、`computeAcvi`）、`dataset.ts`（`isReal`/`scopeRows`/`scopeList`/`scopeModuleMap`）、`relations.ts`、`chain.ts`、`fieldLabels.ts` **全部为纯计算**，仅 `import type { Row }`。唯一依赖 Node fs 的是 `scripts/validate.mjs`（读 `data/`、写 `src/generated/gaps.json`，`prebuild` 执行）；`src/lib/loader.ts` 依赖 `astro:content` 的 `getCollection`（构建期） |
| 6 | 哪些算法可直接在 Worker 中调用 | 上述纯函数全部可直接调用（`wrangler.toml` 已开启 `nodejs_compat`，`functions/` 为 Pages Functions / Workers 运行时，已有 TS 直接引用先例）。`validate.mjs` 的 `RULES` 需抽成共享纯模块后才能复用；`loader.ts` 不可在 Worker 使用 |
| 7 | 当前 Astro 项目如何接入 Cloudflare Worker | 现成先例：`functions/on-page-seo-tools/_middleware.ts`，导出 `onRequest(context)`，使用 `context.request` / `context.env` / `context.next()`；GET 交回静态资源，POST 由 Function 处理。新增 `functions/api/**` 即可，**无需引入 `@astrojs/cloudflare` adapter** |
| 8 | 当前部署方式是否需要调整 | 部署方式不变：Cloudflare Pages **Direct Upload**（`wrangler.toml`：`pages_build_output_dir = "./dist"`、`compatibility_date = 2026-12-01`、`nodejs_compat`），命令沿用 `docs/04-deploy-runbook.md` 第 1 节。仅需在 `wrangler.toml` 追加 `[[d1_databases]]` 绑定与迁移目录 |
| 9 | 哪些代码可以原样保留 | `modules.ts`、`chain.ts`、`relations.ts`、`dataset.ts`、`geo-algorithms.ts`、`fieldLabels.ts`、`schemaDocs.ts`、`ModuleTable.tsx`（作为列表内核扩展）、`StageLanes.astro`、`ChainMap.astro`、`DiagnosticCta.astro`、`Dashboard.astro`、`styles/*`、`docs/*`、`data/*.json`（演示数据）、`functions/on-page-seo-tools/*`、`scripts/validate.mjs`（继续守护演示 JSON） |
| 10 | 实现第一批改造需要修改哪些文件 | 见第 3 节「文件变更清单」 |

---

## 2. 改造决策表

| 改造项 | 现有实现 | 是否需要修改 | 处理方案 |
|---|---|---|---|
| 真实项目管理 | 无 | **新增** | 新增 `projects` 表 + `/api/projects` 系列接口 + 顶部项目条（列表 / 新建 / 编辑 / 删除 / 切换）；当前项目 ID 走 URL `?p=<id>` 并以 `localStorage: geo-current-project` 兜底；删除需二次确认，级联删除该项目全部 `module_records` |
| 数据库持久化 | 构建期 JSON（`data/`） | **新增** | Cloudflare D1：`projects`、`module_records` 两张表；`payload` 存完整业务字段，不丢模块特有字段 |
| 记录主键 | 文件名即 id（`dem-xxx`） | **调整** | `module_records` 主键使用**业务 id**（`PRIMARY KEY (project_id, module_id, id)`），保持 `prefix-` 规则与既有引用语义，确保 `demandIds` / `contentIds` 等跨模块引用不断裂；`record_type` 冗余便于筛选，`title` / `status` 从 payload 提取便于列表与状态筛选 |
| 12 模块 CRUD | 无 | **新增** | 列表页保留现有静态壳与表格内核，数据源增加 API 分支；新增通用 `RecordForm`（按模块 schema 渲染字段，各模块保留自有字段，不做强行统一表单）；新增删除二次确认 |
| 详情页 | `[id].astro` + `getStaticPaths` 静态生成 | **必须改** | 真实记录无法在构建期预生成 → 改为静态壳 + 客户端按 id 拉取渲染，复用 `fieldLabels.ts` 字段分组与 `relations` 上下游语义；演示数据的静态详情页保留 |
| 首页 KPI / 断点报告 | 读 `src/generated/gaps.json`（构建期产物） | **必须改** | 改为读 `GET /api/projects/:id/validate`（实时跑 ECS / DAG 断点 / ACVI / 断链 / 合规）；`gaps.json` 仅保留给演示沙盘口径 |
| Schema 校验 | `content.config.ts` 内嵌 `z.object` | **抽离** | 新建 `src/lib/schemas.ts`（12 模块纯 schema + 模块 key 白名单），`content.config.ts` 改为 import 复用；API 写入前用同一 schema 校验 |
| 数据校验规则 | `scripts/validate.mjs` 内联 `RULES` | **抽离** | `RULES` 抽为共享纯模块（`src/lib/validate-rules.ts`），Node 脚本与 API 共用；不复制算法逻辑 |
| 身份验证 | 无 | **新增** | 写接口校验请求头 `x-geo-token` 与 Pages secret `GEO_WRITE_TOKEN`（`timingSafeEqual` 兜底比较）；读接口公开（单用户工具，不建用户体系） |
| 演示 / 真实数据隔离 | `fixture` 字段 + `dataset.ts` | **保留 + 扩展** | 演示数据继续留在 `data/`（`fixture: true`），**不自动导入 D1**；提供显式导入脚本 `scripts/import-json-to-d1.mjs`（必填 `--project`，默认跳过 `fixture: true`），原始文件不改动 |
| 构建 / 部署 | `output: 'static'` + Direct Upload | **不改** | 保持静态输出、不换框架、不加 adapter、不改部署命令 |
| 算法（ECS / DAG / ACVI / 断点） | `src/lib/geo-algorithms.ts` | **不改** | 原样保留，仅在 API 层以 D1 数据作为输入调用；空数据不得判健康（见第 5 节核验项） |

---

## 3. 文件变更清单

**新增**

| 文件 | 作用 |
|---|---|
| `geo-system/migrations/0001_init.sql` | `projects` / `module_records` 建表、外键、索引 |
| `geo-system/src/lib/schemas.ts` | 12 模块纯 Zod schema + `MODULE_KEYS` 白名单（API 与 `content.config.ts` 共用） |
| `geo-system/src/lib/validate-rules.ts` | 由 `validate.mjs` 抽离的 `RULES`（纯数据，无 fs 依赖） |
| `geo-system/functions/api/_lib.ts` | D1 访问、鉴权、统一 JSON 响应与错误处理、schema 校验包装 |
| `geo-system/functions/api/projects/index.ts` | `GET /api/projects`、`POST /api/projects` |
| `geo-system/functions/api/projects/[id]/index.ts` | `GET` / `PUT` / `DELETE /api/projects/:id` |
| `geo-system/functions/api/projects/[id]/modules/[moduleId]/index.ts` | `GET` / `POST /api/projects/:id/modules/:moduleId` |
| `geo-system/functions/api/projects/[id]/modules/[moduleId]/[recordId].ts` | `PUT` / `DELETE` 单条记录 |
| `geo-system/functions/api/projects/[id]/validate.ts` | 实时校验（Zod + 断链 + DAG 断点 + ECS + ACVI） |
| `geo-system/src/components/ProjectBar.tsx` | 项目切换 / 新建 / 编辑 / 删除确认 |
| `geo-system/src/components/RecordForm.tsx` | 按模块 schema 生成的通用表单（模块特有字段保留） |
| `geo-system/src/components/RecordDetail.tsx` | 详情客户端渲染（复用 `fieldLabels.ts` 分组与 `relations` 语义） |
| `geo-system/scripts/import-json-to-d1.mjs` | 显式导入演示 / 现有 JSON 到指定项目 |

**修改**

| 文件 | 改动 |
|---|---|
| `geo-system/wrangler.toml` | 追加 `[[d1_databases]]` 绑定 |
| `geo-system/src/content.config.ts` | 改为 import `src/lib/schemas.ts` 复用 schema |
| `geo-system/scripts/validate.mjs` | 改为 import 共享 `RULES`，行为与产物不变 |
| `geo-system/src/components/ModuleTable.tsx` | 数据源支持 API（新增/编辑/删除/状态筛选入口），演示 JSON 路径保持可用 |
| `geo-system/src/pages/m/[module]/index.astro` | 接入项目上下文与客户端数据源 |
| `geo-system/src/pages/m/[module]/[id].astro` | 改为静态壳 + 客户端渲染真实记录 |
| `geo-system/src/pages/index.astro`、`gaps.astro` | 真实项目口径改读 `/api/projects/:id/validate`，演示沙盘口径保留 |
| `geo-system/src/layouts/Dashboard.astro` | 顶部挂载 `ProjectBar` |
| `geo-system/package.json` | 仅在确需时追加 `db:migrate` / `db:import` 脚本（不新增依赖） |

---

## 4. 实施批次

### 批次 1 · 基础设施（可独立完成，无需用户授权）

> **进度订正（实测）**：第 1 条 `migrations/0001_init.sql`（含 `projects` / `module_records` / 4 索引 / `module_id` CHECK 白名单 / `ON DELETE CASCADE`）**已存在**；第 2 条 `wrangler.toml` 的 `[[d1_databases]]`（binding=`DB`，`database_id` 仍为占位符 `REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID`）**已存在**。本地迁移尚未 apply。批次 1 剩余工作 = 第 3、4、5 条 + `zod` / `wrangler` 依赖钉版 + `npx wrangler pages dev dist` 打包实测。

1. `migrations/0001_init.sql`：建 `projects`（`id` / `name` / `website_url` / `brand_name` / `business_description` / `target_markets` / `target_customers` / `status` / `created_at` / `updated_at`）与 `module_records`（`id` / `project_id` / `module_id` / `record_type` / `title` / `payload` / `status` / `created_at` / `updated_at`）；外键 `project_id → projects(id) ON DELETE CASCADE`；索引 `(project_id, module_id)`、`(project_id, module_id, status)`、`(module_id, record_type)`。
2. `wrangler.toml` 追加 `[[d1_databases]]`（本地 `--local` 先跑通）。
3. 抽离 `src/lib/schemas.ts` 与 `src/lib/validate-rules.ts`；`content.config.ts`、`validate.mjs` 改为复用（对外行为不变）。
4. `functions/api/_lib.ts` + 项目 API 5 条 + 模块 API 4 条 + `validate.ts`；写接口鉴权、跨项目访问拦截、`module_id` 白名单校验、Zod 校验、D1 异常统一 500 兜底。
5. `scripts/import-json-to-d1.mjs`：显式导入，必填 `--project <id>`，默认跳过 `fixture: true`，源文件不动。

### 批次 2 · 金丝雀（仅 `demands` 单模块，完成后硬熔断等待确认）

6. `ModuleTable` 数据源切换 + `RecordForm`（demands 字段）+ 删除确认 + 记录详情客户端渲染；验收：新增/编辑/删除、刷新不丢、切换项目不串数据、空数据显式空状态。

### 批次 3 · 其余 11 模块与实时校验

7. 按同一模式接入其余 11 个模块（各模块保留自有字段与既有专属展示区块）。
8. 首页 KPI、`/gaps/` 切换为实时校验接口口径；真实项目未配置模块显示「未配置」、缺失显示「待补充」、无效引用显示「关联错误」，不使用演示数据 12/12 健康状态。

### 批次 4 · 验证与部署准备

9. 本地执行：`npm run check`、`npm run build`、D1 本地迁移、`/api` 接口测试、Project A（CNC Titanium）/ Project B（Test Project）双项目 CRUD 与隔离验收、ECS / DAG / ACVI 真实数据口径核对。
10. 生产 D1 创建、`GEO_WRITE_TOKEN` secret 设置、生产部署——**需用户授权后执行**。

---

## 5. 需用户授权 / 提供的事项（不阻塞批次 1–3）

| 事项 | 说明 |
|---|---|
| Cloudflare 授权 | `npx wrangler login` 或提供 `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`（创建 D1、生产迁移、部署） |
| 写接口密钥 | 提供 `GEO_WRITE_TOKEN` 取值（Pages secret，不写入仓库） |
| 生产放行 | 生产数据库迁移与线上部署的明确授权（未授权前不触碰线上环境） |

---

## 6. 实施时必须核验的技术风险点

1. `scoreEvidences([])`、`computeAcvi([], [])`、`detectBreakpoints({})` 等**空输入返回值**必须逐一核验；空数据不得判为健康（`index.astro` 现有 `healthyNodes` 已排除 `count === 0`，改造后实时口径须保持一致或更严）。
2. **`astro/zod` 在 Pages Functions 运行时的导入风险（已判定为高危）**
   - `functions/api/**` 由 Wrangler 独立打包为 Worker，`astro/zod` 属 Astro 的 subpath export，esbuild 打包阶段极易报 `Could not resolve "astro/zod"`；`npm run build`（Astro 前端构建）**不会**暴露此问题。
   - **强制做法**：`src/lib/schemas.ts` 只允许 `import { z } from 'zod'`；`zod` 显式加入 `geo-system/package.json` 的 `dependencies`，主版本必须与 Astro 7.5 内部依赖的 zod 一致（不一致会导致 `astro:content` schema 类型不兼容）；`content.config.ts` 改为从 `schemas.ts` 取引用，不再直接 import `astro/zod`。
   - **验证方式**：批次 1 必须跑 `npx wrangler pages dev dist` 实测 `/api` 打包通过，不得仅凭 `npm run build` 判定。
3. 详情页由服务端渲染改为客户端渲染后，须保持 `detail.css` 视觉与字段分组（`PRIMARY_FIELDS` / `SIDEBAR_FIELDS` / `SPECIAL` 三组，含 `citations` 推荐诊断卡与 `actions` RFQ 漏斗卡）不变。
4. 演示数据静态详情页（`data/*.json` 生成的 `/m/<module>/<id>/`）在改造后仍需可访问，避免破坏现有沙盘演示。
5. `data/` 目录与 `prebuild` 校验链不得因 D1 接入而失效（`validate.mjs` 仍须守护演示 JSON 完整性）。
6. **详情页路由冲突：`[id].astro` 静态路径 vs 真实记录动态 ID（已判定为高危）**
   - `output: 'static'` 下 `/m/[module]/[id]/` 仅对 `getStaticPaths()` 返回的演示 ID 生成 HTML；真实记录（如 `dem-20270101`）访问时 Pages 直接 404，进不到客户端渲染逻辑。
   - **强制方案 = 方案 A（查询参数）**：真实记录详情统一走 `/m/<module>/detail/?id=<recordId>&p=<projectId>` 静态壳页；演示数据保留原 `/m/<module>/<id>/` 静态路径，两者零冲突。
   - **排除方案 B**（`functions/m/[module]/[id].ts` rewrite）：Pages Functions 路由优先于静态资产，会抢走演示静态详情页，需在 Function 内自行判空回退，复杂度与回归风险更高。
7. **D1 外键级联删除前提（已判定为高危）**
   - Cloudflare D1 / SQLite 默认 `PRAGMA foreign_keys = OFF`，`0001_init.sql` 中的 `ON DELETE CASCADE` 不会生效；且 `db.batch([])` 内的 `PRAGMA` 语句不生效。
   - **强制做法**：`DELETE /api/projects/:id` 使用 `env.DB.batch([DELETE FROM module_records WHERE project_id = ?1, DELETE FROM projects WHERE id = ?1])` 显式两条语句，先子表后主表，保证原子且无孤儿记录；不依赖 CASCADE，不赌运行时 PRAGMA 默认值。
8. **wrangler 版本漂移**：`wrangler` 当前未列入 `devDependencies`（仅 `npx` 调用），会导致 `compatibility_date = "2026-12-01"` 行为随最新版漂移；批次 1 需钉住版本（`wrangler` 加入 `devDependencies`），与 `zod` 同为唯二允许新增的依赖。
9. **schema 校验链不得回归**：`scripts/validate.mjs` 抽离 `RULES` 后，`prebuild` 产物 `src/generated/gaps.json` 与校验报错文案必须逐字不变。

---

## 7. 范围外（明确不做）

不改 Astro 框架、不引入 adapter、不新增第 13 个模块、不重写 ECS / DAG / ACVI、不引入状态管理框架、不做多租户与角色权限、不做复杂自动化工作流、不为营销页面新增图片（本次为运营工具改造，沿用现有看板 UI 与视觉）。

---

## 8. 执行优先级

实际可用 > 架构优雅。任何阻塞项优先取最小可行方案；本批次未完成项不阻塞当前批次，逐项记录在最终交付报告「尚未完成的事项」中。

---

## 9. 执行约束（防中断 / 防越界）

1. **严格按批次执行**：单个会话只执行一个批次；批次 1 完成后硬熔断，严禁跨入批次 2（`demands` 金丝雀需用户显式放行）。
2. **Windows PowerShell 禁令**：
   - 严禁使用 `rm`、`&&`、`Get-Content | Set-Content`（会破坏 UTF-8 中文编码）。
   - 删文件统一 `Remove-Item -Path <路径> -Force -ErrorAction SilentlyContinue`，删完禁止回读验证。
   - 长命令输出重定向 `> $env:TEMP\out.txt 2>&1` 后再定向读取关键行。
3. **验证闭环**：代码写完必须依次通过 `npm run check`、`npm run build`、`npx wrangler d1 migrations apply DB --local`、`npx wrangler pages dev dist`（实测 `/api` 打包），零报错后输出变更清单并停止。
4. **范围红线**：不改 Astro 框架、不加 adapter、不重写 ECS / DAG / ACVI、不动 `data/` 演示数据、不做相邻模块的顺手修复。
5. **行号引用**：本文件后续条款引用请用条款编号，不用行号（第 3 节文件清单中的 `functions/api/**` 路径为唯一来源）。


