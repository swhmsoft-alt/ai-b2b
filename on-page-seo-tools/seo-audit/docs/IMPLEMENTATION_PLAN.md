# IMPLEMENTATION PLAN — 内部 On Page SEO 体检工具

> **配套规格**：`docs/SPEC.md`（v0.1）
> **本文件用途**：阶段划分、每阶段的读写白名单、验收命令与回滚方式。
> **当前状态**：**阶段 0 已完成（仅文档）**；**落位已决策 = B（`tools/seo-audit/` 自含子项目，2026-12-30 用户授权）**；阶段 1–4 进行中。
> **主站零改动承诺**：本仓库（AstroFlow，`output: 'static'`，2484 页生产站）在阶段 0 只新增 `docs/SPEC.md` 与 `docs/IMPLEMENTATION_PLAN.md` 两个文件；`src/**`、`astro.config.mjs`、`package.json`、`scripts/**` 一字未改。

---

## 0. 落位决策（**未决** · 阻塞阶段 1）

审计结论：需求中的 `output: 'server'`、`/` 单页、根级 `config/`、根级 `lib/` 与本仓库现状存在 3 项 P0 冲突（详见会话审计记录）。落位三选一，**需人工授权**：

| 选项 | 描述 | 影响 | 风险 |
|---|---|---|---|
| **A（推荐）** | 全新独立仓库 / 独立目录 | 工具自带 `package.json` + `output: 'server'` + `@astrojs/node`；与主站物理隔离 | 无 |
| **B** | 本仓库内独立子项目（如 `tools/seo-audit/`） | 自含 `package.json` / `astro.config`，**不参与**主站 7 步构建与 5 道门禁 | 需在 `check-system-belonging` 范围与 `.gitignore`/构建脚本中显式排除，避免被 `prebuild` / `build` 扫到 |
| **C（不推荐）** | 并入主站 `src/pages/` | 需改主站 `output` → 破坏静态构建与 FTP 部署链路；占用 `/` 生产首页 | 高，且触碰 URL 红线，需明确书面授权 |

**决策记录位（已填 · 2026-12-30）**

```
落位决策：B — 本仓库内自含子项目 tools/seo-audit/
授权时间：2026-12-30
授权人：用户（会话内明确选择「全量：阶段 1–4 一次做完」）
```

**落位 B 的排除方式（已落盘）**

| 位置 | 改动 | 作用 |
|---|---|---|
| `tsconfig.json` → `exclude` | 新增 `"tools"` | 主站 `tsc` / `astro check` 不扫工具代码 |
| `data/systems/scope-map.json` → `rules` | 新增 `{ "prefix": "tools/", "system": "infra" }` | `check-system-belonging` 归属 infra（永远允许），不误报 |
| `.gitignore` | 新增 `tools/*/node_modules/` `tools/*/dist/` `tools/*/.astro/` `tools/*/.vite/` `tools/*/*.log` | 工具产物不入库 |

**已实测（阶段 0′）**：`prebuild` 三道门禁扫描范围 = `src/pages`（`check-undefined-slugs`）与 `src/content/blog*`（`check-encoding`），**均不扫 `tools/`**；主站 Astro 构建只编译 `src/pages` 引用链 → 工具页面**不会进入生产站、零新增 URL**。

---

## 1. 阶段总览

| 阶段 | 名称 | 产出 | 是否已做 | 门禁 |
|---|---|---|---|---|
| **0** | 文档 | `docs/SPEC.md`、`docs/IMPLEMENTATION_PLAN.md` | ✅ 已完成（2026-12-25） | 两文件存在且自洽 |
| **1** | 配置层 | `config/sites.ts`、`config/seo-rules.ts`、`config/keyword-rules.ts` | ⛔ 未开始（等落位） | `npm run typecheck` 通过 |
| **2** | 纯引擎 + 取页层 | `lib/audit-engine.ts`、`lib/page-source.ts`、`lib/brand.ts`、`lib/demand.ts`、`scripts/audit-cli.ts` | ⛔ 未开始 | `npm run typecheck` 通过 + CLI 可跑通 |
| **3** | 单页 UI | 工具自身唯一页面（表单 POST 同页返回、7 大类报告、对比矩阵、复制 Markdown、FAQ） | ⛔ 未开始 | `npm run typecheck` + `npm run build` + 手工 POST 验证 |
| **4** | 单元测试与门禁 | `tests/`（T1–T10）+ 全绿 | ⛔ 未开始 | 全部测试通过 + `npm run typecheck` + `npm run build` |

---

## 2. 阶段 0 — 文档（✅ 已完成）

| 项 | 内容 |
|---|---|
| 产出 | `docs/SPEC.md`（v0.1）、`docs/IMPLEMENTATION_PLAN.md`（本文件） |
| 允许读取 | `memory-bank/CURRENT_STATE.md`、`SEMANTIC_CLOSURE.md`、`package.json`、`astro.config.mjs`、`tsconfig.json`、`docs/`（仅目录名）、`src/pages/`（仅文件名）、`scripts/*audit*`（仅文件名） |
| 允许写入 | 仅上述 2 个文档 |
| 禁止 | 改主站任何源文件、装依赖、建路由、跑构建 |
| 验收 | `docs/SPEC.md` 含 §0–§13 全覆盖需求条目；`docs/IMPLEMENTATION_PLAN.md` 含落位决策位与阶段门禁 |
| 回滚 | 删除这两个文件即可，无副作用 |
| 风险登记 | 落位未定 → 阶段 1 阻塞（按需求「未明细节采用可配置默认值继续实现」的例外：**落位涉及生产站安全，必须人工决策**） |

---

## 3. 阶段 1 — 配置层

| 项 | 内容 |
|---|---|
| 产出 | `config/sites.ts`、`config/seo-rules.ts`、`config/keyword-rules.ts` |
| 允许读取 | `docs/SPEC.md`（§2、§4、§5、§6、§7、§8、§12）、本文件、以及**落位确定后**工具项目自身的 `package.json` / `tsconfig.json` |
| 允许写入 | 仅上述 3 个 config 文件（+ 落位为 B 时：排除清单最小改动） |
| 内容要点 | ① 站点白名单 4 域（`bozemetal.com` / `cnc.bozemetal.com` / `fastener.bozemetal.com` / `custommachineknives.com`）+ 可选 `distDir`（缺失即优雅降级）+ 环境变量覆盖<br>② 7 大类权重与逐项满分、两类封顶阈值（按 SPEC §5 数值**逐字**写入）<br>③ 停用词（中/英）、标准号保留正则（覆盖 5 个用例）、密度榜参数（1–5 词 × 前 15）、品牌词 TTL |
| 禁止 | 在 config 中写死任何被审站点的路由表 / URL 清单；写死密钥 |
| 验收命令 | `npm run typecheck`（工具项目内自建，若缺则先补脚本） |
| 回滚 | 删除 3 个 config 文件 |
| 预估 | 1 轮 |

---

## 4. 阶段 2 — 纯引擎与取页层

| 项 | 内容 |
|---|---|
| 产出 | `lib/audit-engine.ts`、`lib/page-source.ts`、`lib/brand.ts`、`lib/demand.ts`、`scripts/audit-cli.ts` |
| 允许读取 | `docs/SPEC.md`（§3、§4、§5、§6、§7、§8、§9）、`config/*.ts`（阶段 1 产出）、本文件 |
| 允许写入 | 仅上述 5 个文件 |
| 依赖 | `cheerio`、`zod`（若落位 A/B，装在工具项目自身 `package.json`；**不装进主站**） |
| 实现要点 | ① 引擎纯度：入参只有 `(html, url, rules, profile, targetKeywords)`，零 Astro/Node 请求依赖，可复现<br>② `page-source`：本地优先 → HTTP 回退；10s / 2MB / ≤5 重定向 / 固定 UA / SSRF 拦截；失败返回 `{ error, code, message }`<br>③ `brand`：按站点隔离 + 进程内 `Map`（key 含 `site`）+ 未验证标签 + 不放宽密度<br>④ `demand`：按档位判定 + 命中证据 + 跳转式 CTA 红牌<br>⑤ `audit-cli`：`node` 直接跑，打印与页面同一份报告 JSON/文本 |
| 禁止 | 在引擎里读 `process.env`、读文件、发请求（这些只能在 `page-source`） |
| 验收命令 | `npm run typecheck`；`scripts/audit-cli.ts` 对任一本地产物 / 白名单 URL 产出完整报告；对不存在的路径产出可读错误且**不产出报告** |
| 回滚 | 删除 5 个文件 + 卸载 `cheerio` / `zod` |
| 预估 | 2 轮 |

---

## 5. 阶段 3 — 单页 UI

| 项 | 内容 |
|---|---|
| 产出 | 工具自身**唯一**页面（`output: 'server'`，`POST` 同页返回）+ 该页面所需的少量 `.astro` 子组件（如报告区块 / 矩阵区块，**不新建通用组件库**） |
| 允许读取 | `docs/SPEC.md`（§1、§9、§10）、`config/*.ts`、`lib/*.ts`、本文件 |
| 允许写入 | 仅该单页与其专属子组件；**严禁**创建 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history` |
| 实现要点 | ① 模式切换「单页体检 / 多页对比（同词）」<br>② 站点下拉 + 站点路径（或 2–5 行 URL）+ 档位（`b2b-product` 默认）+ 关键词（1–5，逗号分隔，必填）<br>③ `zod` 校验失败 → 同页可读中文错误，不 500<br>④ 报告：总分 + 封顶原因 + 7 大类逐项（状态/得分/满分/结论/建议）+ 第 4 类密度榜（1–5 词各前 15，目标词高亮，仅参考）<br>⑤ 对比矩阵：15 列、标绿最优（含文字标记）、点列头展开完整报告（原生 `<details>`）<br>⑥ 「一键复制 Markdown 给 AI」+ 失败降级 textarea<br>⑦ 常驻免责声明 + FAQ（**「积分怎么扣」原文逐字**，见 SPEC §10）<br>⑧ **无 React islands**，零 `/api/*` |
| 禁止 | 持久化任何结果（无 cookie/localStorage 存报告）、写历史、加登录、加计费、承诺排名 |
| 验收命令 | `npm run typecheck`；`npm run build` 成功；本地启动后**手工 POST** 覆盖：单页成功 / 单页读取失败 / 对比 2 页成功 / 对比其中 1 页失败 / 关键词为空 / 关键词 6 个 / 档位切换 |
| 回滚 | 移除该单页与子组件；不影响其它阶段 |
| 预估 | 2 轮 |

---

## 6. 阶段 4 — 单元测试与门禁

| 项 | 内容 |
|---|---|
| 产出 | `tests/` 下与 SPEC §11 对应的 T1–T10 测试文件 |
| 允许读取 | `docs/SPEC.md`（§11）、`config/*.ts`、`lib/*.ts`、工具项目 `package.json` |
| 允许写入 | 仅测试文件 + 工具项目测试配置（**不改主站 `package.json`**） |
| 覆盖 | T1 档位封顶 · T2 主题聚焦度封顶 · T3 密度计算 · T4 标准号保留（5 例） · T5 品牌词按站点隔离 · T6 B2B 需求承接（含红牌） · T7 读取失败降级（超时/2MB/重定向/SSRF/distDir 缺失） · T8 引擎纯度与可复现 · T9 矩阵标绿 · T10 中文 `Intl.Segmenter` |
| 验收命令 | 工具项目内 `npm test`（或等价命令）全绿 · `npm run typecheck` 全绿 · `npm run build` 全绿 |
| 回滚 | 删除测试文件与测试配置 |
| 预估 | 1–2 轮 |

---

## 7. 阶段 1 启动前置条件（Checklist）

启动阶段 1 **之前**必须全部满足，否则停在阶段 0：

- [x] 落位决策已填写（§0 记录位）→ **B**
- [x] 若为 B：明确 `tools/seo-audit/` 不参与主站 7 步构建的**具体排除方式** → `tsconfig.json` exclude `"tools"` · `scope-map.json` `tools/`→infra · `.gitignore` 忽略工具产物；**已实测** `prebuild` 三闸只扫 `src/pages` 与 `src/content/blog*`，不扫 `tools/`
- [x] 若为 C：不适用（未选 C）
- [x] 测试框架选型确定 → **vitest 3**
- [x] `npm run typecheck` 的实现方式确定 → 工具项目内 **`tsc --noEmit`**（不改主站 `package.json`）

---

## 8. 风险登记

| # | 风险 | 触发点 | 处置 |
|---|---|---|---|
| R1 | 误改主站构建配置（`output` / `package.json` / `astro.config.mjs`） | 阶段 1、3 | 每阶段结束跑 `git status --short`，确认改动仅限本计划列出的文件 |
| R2 | 误新增站点路由 | 阶段 3 | 严审「只 1 个页面、无 `/api/*`、无动态路由」；不得出现任何 `bozemetal.com` 站内 URL 设计 |
| R3 | SSRF 绕过（DNS 回环 / 重定向跳到内网） | 阶段 2 | 每跳重校验主机 + 解析后 IP 判定；测试 T7 显式覆盖 localhost 与内网段 |
| R4 | 依赖被装进主站 | 阶段 2 | `cheerio` / `zod` 只允许装在工具项目自身；若落位为 B 必须独立 `package.json` |
| R5 | 品牌词缓存跨站污染 | 阶段 2 | cache key 必含 `site`；T5 覆盖交叉调用 |
| R6 | 封顶值被误改（与 SPEC 数值不一致） | 阶段 1、4 | 阈值逐字对比 SPEC §5；T1/T2 断言边界值 |
| R7 | 用「密度榜」影响总分（违反「仅参考」） | 阶段 2 | 引擎中密度榜结果**不得**进入封顶输入；代码注释标注 |
| R8 | 临时文件残留 | 全程 | 结束前 `git status --short`，零未跟踪临时件 |

---

## 9. 交付边界（不在 Cline 职责内）

- 部署、内网网关鉴权、环境变量注入（公司运维负责）。
- 真实站点 HTTP 读取的可用性验证（内网策略决定）。
- 任何排名结果承诺。

---

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-12-25 | 首版：落位决策位、阶段 0–4、每阶段读写白名单与验收命令、启动前置条件、风险登记 |
