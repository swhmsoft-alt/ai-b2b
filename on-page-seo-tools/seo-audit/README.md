# SEO Audit Tool — 内部 On Page SEO 体检工具

> 公司**内部**中文 Web 工具，不对外运营、不开放注册、无登录/计费/积分。
> 規格：`docs/SPEC.md` · 实施计划：`docs/IMPLEMENTATION_PLAN.md`（本目录自带副本，随工具一起复刻）

---

## 1. 这是什么

回答一个问题：**「这个页面的 On Page SEO 做到位了吗？」**

- 只审 **HTML 源码**，不执行任何 JS（因此会标注 SSR / CSR 风险）
- 7 大类逐项打分 + 两条硬封顶（主题聚焦度 / 正文词数）
- 第 4 类附「全页关键词密度榜」（1–5 词各前 15，目标词高亮，**仅参考、不参与封顶**）
- 单页体检 + 多页对比（同词，15 行矩阵，逐行独立标绿）
- **不保存任何结果**：无数据库、无 cookie、无历史，刷新即失
- **不承诺排名**：本工具只做 On Page 自查，是拿排名的必要条件，不是充分条件

---

## 2. 快速开始

> ⚠️ **先 `cd` 进 `tools\seo-audit` 再执行**。在仓库根目录跑 `npm run audit` 会报
> `Missing script: "audit"`（工具自带独立 `package.json`，主站 `package.json` 一字未改）。

### Windows PowerShell（**推荐**，本机默认终端）

```powershell
cd tools\seo-audit
npm install          # 依赖只装在子项目内，不进主站
npm run typecheck    # tsc --noEmit
npm test             # vitest run（14 文件 / 77 用例：T3–T16）
npm run build        # astro build（output: 'server'）
npm start            # node ./dist/server/entry.mjs（默认 4321 端口）
npm run dev          # 开发模式，默认 4322 端口
npm run check:portable   # 可移植性自检（复刻前必跑）
npm run package          # 打包成 dist-package/seo-audit-tool-v2.0.0.zip（+ MANIFEST / sha256）
```

**要点**：Windows PowerShell 5.1 **不支持 `&&`**，一行一条命令即可（PowerShell 7+ 才支持 `&&`）。
链式写法：`npm test; npm run typecheck; npm run build`（分号 = 顺序执行）。

### macOS / Linux / Git Bash

```bash
cd tools/seo-audit
npm install
npm run typecheck && npm test && npm run build
```

启动后浏览器打开 `http://127.0.0.1:<端口>/`，只有一个页面：填表单 → 同页返回报告（原生 POST）。

### CLI（与网页同一份报告结构）

```powershell
cd tools\seo-audit
npm run audit -- --site cnc --path /materials/grade-5/ --keywords "grade 5 titanium, ti-6al-4v"
npm run audit -- --site cnc --file ../../dist/materials/grade-5/index.html --keywords "grade 5 titanium" --json
```

也可以不经 npm 直接跑：`node scripts\audit-cli.ts --site cnc --path /materials/grade-5/ --keywords "grade 5 titanium"`（Node ≥ 22.6 原生剥离类型）。

- 读取失败只打印 **可读中文错误（含 code）**，**不产出任何报告**，退出码 1
- `--profile` 可选：`b2b-product`（默认）/ `guide` / `comparison`
- PowerShell 下控制台若显示乱码：`chcp 65001` 后再跑（只是终端编码，报告内容本身正确）

---

## 3. 环境变量（可选，全部有默认值）

| 变量 | 作用 |
|---|---|
| `SEO_AUDIT_SITES` | 整表覆盖站点白名单（JSON 数组，结构同 `config/sites.ts` 的 `SiteConfig`） |
| `SEO_AUDIT_BASE_URL_<ID>` | 单站 `baseUrl` 覆盖，如 `SEO_AUDIT_BASE_URL_CNC` |
| `SEO_AUDIT_DIST_DIR_<ID>` | 单站 `distDir` 覆盖，如 `SEO_AUDIT_DIST_DIR_CNC=../../dist` |
| `SEO_AUDIT_DIST_DIR` | 全局 `distDir` 兜底 |
| `HOST` / `PORT` | `@astrojs/node` standalone 监听地址（内网部署用） |

`distDir` 缺失 = **优雅降级**：直接回落白名单 HTTP（10s 超时 / 2MB 上限 / ≤5 次重定向 / SSRF 拦截 / 固定 UA），不报错退出。

---

## 4. 目录契约（整目录可复刻）

```
tools/seo-audit/
├── package.json / astro.config.mjs / tsconfig.json / vitest.config.ts
├── README.md                     本文件
├── docs/SPEC.md                 规格（v0.1）
├── docs/IMPLEMENTATION_PLAN.md  实施计划
├── config/sites.ts              站点白名单 + 可选 distDir + env 覆盖
├── config/seo-rules.ts          7 大类权重 / 封顶阈值（SPEC §5 逐字）
├── config/keyword-rules.ts      停用词 / 标准号保留正则 / 密度榜参数 / 品牌词 TTL
├── lib/audit-engine.ts          纯引擎（无 env/fs/网络/时间/随机）
├── lib/page-source.ts           取页层（本地优先 → 白名单 HTTP）
├── lib/brand.ts                 品牌词判定（按站点隔离 + 进程内 Map 缓存）
├── lib/demand.ts                需求承接判定（按档位 + 红牌）
├── lib/matrix.ts                对比矩阵纯逻辑（14 指标行 + 标绿）
├── scripts/audit-cli.ts         CLI
├── src/pages/index.astro        唯一页面（POST 同页返回）
├── src/components/              ReportView / MatrixView（本页专属）
└── tests/                       T1–T10
```

### 硬边界（复刻时必须保持）

- 工具内**禁止** import 宿主项目的任何 `src/**` / `data/**`，禁止使用宿主 `@/`、`@lib/` 等路径别名
- 被审站点清单**只**在 `config/sites.ts`；禁止写死任何被审站点的路由表或 URL 清单
- 引擎纯度：`lib/audit-engine.ts` 入参只有 `(html, url, profile, targetKeywords, brandTerms)`；禁止 `process.env` / `fs` / 网络 / `Date.now()` / `Math.random()`
- 只有 **1 个页面路由**；**不得**新增 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history`
- **无 React islands**、无客户端状态管理、零持久化

---

## 5. 复刻到其它项目（3 步）

> 详细清单见 **`docs/PORTING.md`**；也可以直接分发 `npm run package` 产出的
> `dist-package/seo-audit-tool-v<version>.zip`（内含 `MANIFEST.txt` / `PACKAGE_INFO.json` / `.sha256`），
> 解包后把 `seo-audit/` 放到目标仓库的 `tools/` 下即可。

1. **复制整个目录** `tools/seo-audit/`（含 `docs/`；不要复制 `node_modules/` 与 `dist/`）
2. 在宿主项目做 3 处最小排除（若宿主是 AstroFlow 同类项目）：
   - `tsconfig.json` → `exclude` 加 `"tools"`（防止宿主 `tsc` 扫进工具代码）
   - `data/systems/scope-map.json` → `rules` 加 `{ "prefix": "tools/", "system": "infra" }`（仅 AstroFlow 需要）
   - `.gitignore` → 加 `tools/*/node_modules/`、`tools/*/dist/`、`tools/*/.astro/`、`tools/*/*.log`
3. 按新宿主改 `config/sites.ts`：站点白名单、`baseUrl`、品牌词，`distDir` 指向新宿主的构建产物目录（不确定就留 `null` → 走 HTTP）

> 工具页面不在宿主 `src/pages/` 下 → **不会**进入宿主生产站，**不会**产生任何新 URL。

---

## 6. V2.0 评分口径（`scoringVersion: 2.0`，与 V1 不可直接对比）

### 6.1 模块权重（合计 100）

| 模块 | 权重 | 计分项 |
|---|---:|---|
| A 可抓取与索引 | 15 | canonical · noindex · hreflang · 响应可取性 |
| B Title / H1 与语义结构 | 15 | Title 目标词覆盖 · 截断风险（启发式）· H1 唯一性/覆盖 · 标题层级 |
| C 搜索意图与内容质量 | 25 | 页面类型 · 意图承接 · 能力项覆盖 · 偏题内容 · 词数 · 段落 · 句子重复 · 段落相似 · 模板化句 |
| D 关键词与主题覆盖 | 10 | 精确出现 · 位置覆盖 · 语义变体 · 机械重复 |
| E 图片与多媒体 | 10 | 内容图 ALT 合规率 · 尺寸约束覆盖率 · 懒加载 |
| F 内链与需求承接 | 15 | 无效链接 · 重复链接 · 锚文本语义 · 正文内链承接 · 跨子域 · 需求承接要素 · 红牌 CTA |
| G Schema 与实体信任 | 10 | 语法 · @context/@type · 实体关系 · 内容一致 · FAQ 一致 · 作者/更新时间 |

- 模块得分 = 该项加权得分 ÷ 该项加权满分；**N/A 项与参考项不进分母**
- 总分 = Σ(模块达成率 × 模块权重)，保留 1 位小数

### 6.2 参考指标（只展示，不计分）

关键词密度榜 · 唯一词占比 · HTML 绝对体积 · Title 字符数 · 需要人工确认的图片数 · 导航链接占比

### 6.3 封顶（**只有 P0 能封顶**）

| 触发项 | 总分上限 | 依据 |
|---|---:|---|
| noindex / nofollow | 60 | 页面无法进入索引 |
| canonical 指向其它路径 | 70 | 重复收录 / 权重稀释 |
| JSON-LD 语法非法 | 85 | 结构化数据完全失效 |

- 词数不足、聚焦度低、标题过长等**不再封顶**，只作为模块内警告
- 密度榜**不参与**评分与封顶；品牌词**不放宽**任何判定

### 6.4 每条结论的 6 个字段

状态（通过/警告/失败/N/A）· 检测结果（具体数据）· HTML 证据 · 影响等级（P0–P3）· 判断依据 · 修复建议

报告顶部三汇总：**真实问题（P0/P1，必须修复）** · **优化建议（P2/P3）** · **需人工确认**（仅凭 HTML 无法判断，不自动编造结论）

### 6.5 需要人工确认（不会自动判定通过）

- 「实际产能 / 设备清单 / 现场核验」等外部事实 → 恒标 `无法确认`
- 缺少 `alt` 且无法判断用途的图片 → 不自动编造 ALT，计入「需人工确认的图片」

### 6.6 语义分析的边界

- **不调用任何模型或收费 API**：语义变体用本地同义词表（`config/keyword-rules.ts` → `SEMANTIC_VARIANTS`），段落相似度用字符 3-gram Dice（阈值 0.85）
- 结论标注来源：`规则` / `启发式`；搜索结果与语义推断分开呈现

### 6.7 校准轮（2026-12-30，基于 `/parts/` 真实报告反向校准）

| # | 校准点 | 现在的做法 |
|---|---|---|
| 1 | **Organization** | 区分「实体声明」与「实体引用」；只有**同一 @id 重复声明**或**同名不同 id**才判重复；多个不同 @id 且有 `parentOrganization`/`subOrganization` → `multiple-entities-related`（合法层级，不告警）；无法确认 → `multiple-entities-unknown` → **需人工确认**（不判重复、不自动合并）；**缺 @id 的次要实体（如证书签发机构）只作提示，不计入问题** |
| 2 | **意图证据** | 每项必须来自**未被占用**的真实原文单元，输出 `来源位置`（段落 #n / 列表项 #n / 表格单元 #n / 小标题 #n）+ `证据类型`（明确陈述 / 关键词命中 / 仅标题）；同一段被复用时必须命中 ≥2 个不同关键词；仅标题命中 → 弱证据（weak），不计为「有证据」；材料项必须有具体牌号/标准（只写 "titanium" 不算） |
| 3 | **相似段落** | 先过滤过短段落（<12 词 / <80 字符）；再算 `containment`（共同 3-gram 占短段比例）与 `lengthRatio`：`containment ≥0.95 且 lengthRatio <0.85` → 判「一段被另一段包含」→ **不判重复**；只有 near-duplicate 才提示，且降为 **P2 + 需人工确认**（不进必修复），证据输出**双方完整原文** |
| 4 | **内链重复** | 按「区块 + href + 锚文本」分类：`同区块重复` 才计分；`跨区块重复` / `不同锚文本` / `模板重复` 只统计不扣分 |
| 5 | **无语义锚文本** | 用**可访问名称**判定：text → aria-label → title → img alt → svg title；有可访问名称就不算无语义 |
| 6 | **TOC** | `demand-toc` 降级为**可选 UX 项**（`optional` → 参考项、权重 0），缺失不拉低 F 模块 |
| 7 | **体积建议** | 只给可测量的重复：**重复 SVG**、**CSS 重复声明块**；无法判断未使用 CSS 时明说「需构建期数据，不建议据此抽离」；JSON-LD 只报**重复节点 / 重复实体**，不因体积建议删数据 |
| 8 | **FAQ** | 逐条配对：问题（归一同等或 Dice ≥0.8）→ 再比对**答案文本**（Dice ≥0.5）；输出 `matched / schemaOnly / answerMismatch / duplicates / visibleOnly`；页面多出 1 条可见 FAQ 只是信息，不判错 |
| 9 | **评分精度** | 中间计算全程原始精度（不再对模块达成率 round2），只有 `rawScore/finalScore` 统一保留 1 位小数；新增 T17 精度断言 |

---

## 7. 已知边界

- 不执行 JS → CSR 页面分数偏低属预期，报告会标 `csr-risk`
- 品牌词判定不调用 SERP，恒标注「品牌词 · 未验证」
- 不保存结果：想留档请用页面上的「一键复制 Markdown 给 AI」
- 部署 / 网关鉴权 / 环境变量注入属于运维职责，不在工具内实现
- **语义判断是规则化的**：语义变体靠本地词表、段落相似靠字符 3-gram Dice、页面类型/意图靠 URL 与词表信号；
  不做模型推理，结论标注 `规则` / `启发式`
- **gzip / brotli 是本地压缩估算**（Node zlib 默认级别），不等于服务器实际响应头；不可算时显示 `N/A`
- **无法从 HTML 确认的事实**（实际产能、真实设备清单、现场核验、图片真实内容）一律标 `无法确认`，不会自动判定通过
- **V1 → V2 分数不可直接对比**：模块权重、参考指标、封顶规则都变了；报告带 `scoringVersion: 2.0`
- CLI 加 `--detail` 可输出逐项明细（状态 / 结果 / 证据 / 影响 / 依据）
