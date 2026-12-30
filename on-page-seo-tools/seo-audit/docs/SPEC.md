# SPEC — 内部 On Page SEO 体检工具

> **文档状态**：v0.1（仅设计规格，零代码落地）
> **本轮范围**：只写 `docs/SPEC.md` + `docs/IMPLEMENTATION_PLAN.md`。**落位（独立仓库 A / 子项目 B / 并入主站 C）尚未决策**，本文档不假定落位。
> **重要**：本文档描述的是**工具自身**的页面与模块，**不涉及**任何 `bozemetal.com` 域名的站内 URL 设计；主站（AstroFlow）`src/**`、`astro.config.mjs`、`package.json` 一字未改。

---

## 0. 定位与边界

### 0.1 核心定位

- 公司**内部**中文 Web 工具，不对外运营、不产品化、不开放注册。
- 服务对象：欧美外贸 B2B / 工业站 —— `bozemetal.com`、`cnc.bozemetal.com`、`fastener.bozemetal.com`、`custommachineknives.com`。
- 形态：**单页**（工具自身只有 1 个页面路由），无状态，简单实用，少依赖。
- 目的：回答一个具体问题 —— 「这个页面的 On Page SEO 做到位了吗？」

### 0.2 明确不做（红线）

| 类别 | 不做 |
|---|---|
| 数据层 | 数据库、登录、权限、积分、额度、计费、套餐、VIP、扣分、用户隔离 |
| 持久化 | 跨设备记录、存档、历史趋势、最近检测列表、后台任务、队列 |
| 接口层 | REST API 路由（不建 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history`） |
| 交互层 | React islands、客户端状态管理、前端路由 |
| 结果层 | 结果仅存当前渲染；刷新即失；不落盘、不写 cookie 存报告 |
| 语义 | **不承诺排名** |

### 0.3 固定对外文案

- 免责声明（页面常驻）：
  > 本工具只做 On Page 自查，是拿排名的**必要条件**，不是**充分条件**。
- 访问控制：由公司网关负责，工具本身不实现任何鉴权。
- 计费相关答复（FAQ 原文，逐字）：
  > 本工具为公司内部使用，不涉及积分、额度或计费；页面读取失败会返回可读错误。

### 0.4 术语表

| 术语 | 定义 |
|---|---|
| 档位（profile） | 页面类型：`b2b-product`（默认）/ `guide` / `comparison` |
| 目标词 | 用户在表单中填入的关键词（1–5 个，逗号分隔，必填） |
| 正文词数 | 抽取可见正文（去脚本/样式/导航/页脚/HTML 标签）后的分词计数 |
| 主题聚焦度 | 目标词（含词形/短语命中）在正文中的覆盖程度，落 0–100 |
| 需求承接 | 页面是否提供下一步行动的承接要素（询盘、报价、图纸、规格等） |
| 封顶（cap） | 某些硬缺失项触发的总分上限，优先生效于加权求和结果 |

---

## 1. 核心流程（仅 1 个页面）

### 1.1 页面与模式

| 项 | 规格 |
|---|---|
| 页面路由 | 工具自身仅 **1 个**页面（根路径） |
| 表单方式 | 原生 `<form method="POST">`，**服务端渲染同页返回结果**，不跳转、不建中间页 |
| 模式切换 | 「单页体检」/「多页对比（同词）」，同页切换（原生 JS 或整页 POST 重建） |
| 结果生命周期 | 仅存在于本次响应 HTML 中，**刷新即失** |
| 导出 | 「一键复制 Markdown 给 AI」按钮（客户端 `navigator.clipboard`，失败降级为可全选 `<textarea>`） |

### 1.2 表单字段（共用）

| 字段 | 控件 | 校验 | 说明 |
|---|---|---|---|
| 模式 | 单选 / 切换 | 必填 | `single`（默认）\| `compare` |
| 站点 | 下拉 | 必填 | 来自 `config/sites.ts`（可被环境变量覆盖） |
| 路径（单页模式） | 文本 | 必填 | 站内路径；规范化为以 `/` 开头 |
| URL 列表（对比模式） | 多行文本 / 多行输入 | 必填 | 每行 1 个本站 URL；**2–5 行**，超出或不足报错 |
| 档位 | 下拉 | 必填 | `b2b-product`（默认）\| `guide` \| `comparison` |
| 关键词 | 文本 / 多标签 | **必填** | 逗号分隔，**1–5 个**；超过 5 个报错，空则报错 |

> 字段边界与错误文案一律由 `zod` schema 定义，错误在**同一页面顶部**以可读中文提示返回，不抛 500。

### 1.3 单页体检流程

```
输入（站点 + 路径 + 档位 + 关键词 1..5）
  → lib/page-source.ts 取 HTML（本地构建产物优先 → 白名单域名轻量 HTTP）
  → 读取失败：返回 { error, code, message }，页面只显示错误，不生成任何报告
  → lib/audit-engine.ts 纯函数执行 7 大类检查
  → 计算两级封顶（主题聚焦度 / 正文词数）
  → 同页渲染：总分 + 7 大类逐项（状态 / 得分 / 满分 / 结论 / 建议）
  → 第 4 类附「全页关键词密度榜」（1–5 词各取前 15，目标词高亮，仅参考）
  → 底部：一键复制 Markdown 给 AI
```

### 1.4 多页对比流程

```
输入（2..5 个本站 URL + 同一档位 + 同一组关键词）
  → 逐个取 HTML（失败项在矩阵中显示为「读取失败」行，不终止其它列）
  → 同一 audit-engine 逐页计算
  → 同页渲染对比矩阵（列固定 15 列，见 §9）
  → 每个指标行/列标绿最优；点击列头展开该页完整报告（原生 <details>）
  → 底部：一键复制 Markdown 对比表给 AI
```

### 1.5 结果页必须包含

- 总分（0–100）+ 是否被封顶 + 封顶原因（若触发）。
- 7 大类逐项：状态徽标 `passed | warning | failed`、得分、满分、结论、建议。
- 正文词数、主题聚焦度、品牌词状态、SSR/CSR 风险提示。
- 免责声明（§0.3）常驻。
- 复制 Markdown 按钮。

---

## 2. 技术栈与目录边界

### 2.1 技术栈（工具项目自身）

| 项 | 选型 | 备注 |
|---|---|---|
| 框架 | Astro（`output: 'server'`） | **仅工具项目**，不影响主站 `output: 'static'` |
| 适配器 | `@astrojs/node` | 独立部署（公司内网） |
| 语言 | TypeScript `strict` | 禁止 `any` |
| 样式 | Tailwind CSS | 无 UI 组件库依赖 |
| HTML 解析 | `cheerio` | 只在引擎内使用 |
| 校验 | `zod` | 表单与配置 schema |
| 图标 | `lucide`（可选） | 可省略，不阻塞 |
| 前端脚本 | 原生表单 + 少量原生 JS | 不引入 React islands |

### 2.2 目录边界（工具项目内）

```
config/sites.ts          # 站点白名单（+ 可选 distDir 映射）
config/seo-rules.ts      # 7 大类权重/判分门限 + 档位词数封顶阈值
config/keyword-rules.ts  # 停用词、标准号/型号/牌号保留规则、密度榜参数
lib/audit-engine.ts      # 纯引擎：HTML 字符串 + URL + 规则 + 档位 → 报告
lib/page-source.ts       # 取页：本地构建产物优先，其次白名单 HTTP
lib/brand.ts             # 品牌词判定（按站点隔离、进程内 Map 缓存）
lib/demand.ts            # 需求承接判定（按档位）
scripts/audit-cli.ts     # CLI，复用 audit-engine（不依赖 Astro 运行时）
docs/SPEC.md             # 本文件
docs/IMPLEMENTATION_PLAN.md
```

### 2.3 引擎纯度约束（硬性）

- `lib/audit-engine.ts` **只接收**：`html: string`、`url: string`、规则配置对象、档位。
- **禁止**依赖 Astro / Node 请求对象 / 全局 env / 文件系统 / 网络。
- 必须可被 `scripts/audit-cli.ts` 直接调用，输出同一份报告结构。
- 相同输入必得相同输出（可复现，无随机、无时间依赖）。

### 2.4 建议的报告数据结构（供实现阶段对齐）

```ts
type Status = 'passed' | 'warning' | 'failed';

interface CheckItem {
  id: string;             // 稳定 id，便于对比矩阵与测试断言
  status: Status;
  score: number;          // 得分
  maxScore: number;       // 满分
  title: string;          // 中文标题
  conclusion: string;     // 一句话结论
  advice: string;         // 可执行建议
  evidence?: string;      // 实测值（如 "title 62 字符"）
}

interface CategoryReport {
  id: string;             // 7 大类之一
  title: string;
  score: number;
  maxScore: number;
  items: CheckItem[];
}

interface AuditReport {
  url: string;
  profile: 'b2b-product' | 'guide' | 'comparison';
  rawScore: number;       // Σ得分 ÷ Σ满分 × 100（封顶前）
  finalScore: number;     // 封顶后
  caps: Array<{ reason: 'focus' | 'wordcount'; cap: number; detail: string }>;
  categories: CategoryReport[];
  densityBoard: DensityRow[];   // 第 4 类附带的密度榜（仅参考，不参与封顶）
  brand: { status: 'none' | 'verified' | 'unverified'; label: string };
  wordCount: number;
  renderingRisk: 'ssr' | 'csr-risk';   // 报告需标注 SSR/CSR 风险
  meta: { canonical?: string; noindex: boolean; hreflang: string[]; htmlBytes: number };
}
```

> 7 大类的**具体命名与权重**属实现阶段细节：在 `config/seo-rules.ts` 中定义，且必须覆盖以下必检维度（来自需求）：Title/H1 覆盖、关键词密度榜（第 4 类）、正文词数、主题聚焦度、canonical、noindex、hreflang、主图与图片 Alt、HTML 体积/速度、需求承接。未定权重一律标注「可配置默认值」。

---

## 3. 页面获取层（`lib/page-source.ts`）

### 3.1 类型

```ts
export type PageSource =
  | { type: 'local'; site: string; path: string }   // 读本地构建产物（distDir）
  | { type: 'http'; site: string; url: string };    // 白名单域名轻量 HTTP

export type PageFetchResult =
  | { ok: true; html: string; source: PageSource; finalUrl: string; bytes: number }
  | { ok: false; error: true; code: PageErrorCode; message: string };

export type PageErrorCode =
  | 'SITE_NOT_ALLOWED'      // 站点不在白名单
  | 'PATH_NOT_ALLOWED'      // 路径非法（越界 / 非本站）
  | 'LOCAL_NOT_FOUND'       // 本地产物缺失且无 distDir 映射
  | 'HTTP_TIMEOUT'          // 超过 10s
  | 'HTTP_TOO_LARGE'        // 超过 2MB
  | 'HTTP_TOO_MANY_REDIRECTS' // 超过 5 次
  | 'HTTP_BLOCKED'          // SSRF 拦截（localhost / 内网 IP / 非白名单主机）
  | 'HTTP_STATUS'           // 非 2xx
  | 'HTML_EMPTY';           // 响应体为空或非 HTML
```

### 3.2 取页优先级

1. **本地构建产物优先**：`config/sites.ts` 中该站点配置了 `distDir` 且对应文件存在 → `type: 'local'`。
2. **`distDir` 缺失 → 优雅降级**：不报错退出、不写死路径，直接落到第 3 步 HTTP。
3. **HTTP 回退**：仅允许**白名单域名**，走以下硬约束。

### 3.3 HTTP 硬约束

| 项 | 值 |
|---|---|
| 超时 | **10s**（含连接与读取） |
| 最大响应体 | **2MB**（超限中止并返回 `HTTP_TOO_LARGE`） |
| 最大重定向 | **5 次**（每跳都重新校验白名单与 IP） |
| User-Agent | **固定**常量（非浏览器伪装，如 `Bozemetal-SEO-Audit/1.0 (+internal)`） |
| 协议 | 仅 `http` / `https` |
| SSRF 防护 | 禁止 `localhost`、`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`::1`、`fc00::/7`、链路本地；解析后 IP 命中即 `HTTP_BLOCKED`（含 DNS 回环的情况） |
| 主机校验 | 必须是白名单域名的精确匹配或子域（不做任意后缀通配） |
| 方法 | 仅 `GET`；不带 cookie、不带自定义凭据 |

### 3.4 JS 渲染声明（不执行 JS）

- **不执行任何 JavaScript**，只审 HTML 源码。
- 因此必须做 **SSR / CSR 风险判定**并写入报告：
  - 正文词数偏低 + 存在空根节点（如 `#root` / `#app` / `__next`）+ 脚本体积占比高 → 标注 `csr-risk`，并在报告与对比矩阵中显式提示「内容可能由客户端渲染，本次只审源码」。
  - 判定阈值放 `config/seo-rules.ts`（可配置默认值）。

### 3.5 失败即不报告

- 任何 `ok: false` → 页面只渲染**可读中文错误**（含 `code` 与 `message`），**不生成任何评分/矩阵**。
- 多页对比中单页失败：该页以「读取失败 + code」占位于矩阵，其他正常页仍出结果（不整体失败）。
- 错误文案统一为中文，禁止把原始 trace / 堆栈暴露到页面。

---

## 4. 评分模型

### 4.1 输出结构（7 大类）

- 每类下逐项输出：`status`（`passed | warning | failed`）、**得分**、**满分**、**结论**、**建议**。
- 类得分 = 该类各项得分之和；类满分 = 该类各项满分之和。
- **总分 = Σ(所有项得分) ÷ Σ(所有项满分) × 100**，再应用 §5 的封顶规则得到 `finalScore`。
- 保留 1 位小数，四舍五入；`finalScore = min(rawScore, 所有触发封顶中的最小值)`。

### 4.2 第 4 类：全页关键词密度榜（仅参考诊断）

| 规则 | 值 |
|---|---|
| 目的 | 诊断，**不触发封顶**，不计入封顶判定输入 |
| 榜单 | 1 词 / 2 词 / 3 词 / 4 词 / 5 词，**每档各取前 15** 个 n-gram |
| 高亮 | 目标词（用户输入的关键词及其覆盖项）在榜单中**高亮** |
| 每行内容 | n-gram、出现次数、密度百分比（次数 ÷ 正文词数）、是否目标词 |
| 排序 | 按出现次数降序；同次数按长度降序、再按字典序（保证可复现） |

### 4.3 7 大类必检维度映射（实现阶段在 `config/seo-rules.ts` 固化权重）

| # | 大类（暂定名，可配置） | 必检项 |
|---|---|---|
| 1 | 可抓取与索引 | canonical、noindex/robots、hreflang 与语言声明、HTML 体积、响应可取性 |
| 2 | 标题与语义结构 | `<title>` 长度与目标词覆盖、`<h1>` 唯一性与覆盖、标题层级连续性（h1→h2→h3 无跳级） |
| 3 | 内容厚度与语言 | 正文词数（按档位，见 §5.2）、段落可读性、重复/稀薄判断 |
| 4 | 关键词与主题 | **全页关键词密度榜（仅参考）**、主题聚焦度（见 §5.1）、标题/H1/首段/小标题中的目标词分布 |
| 5 | 多媒体与视觉资产 | 主图存在性、图片 `alt` 覆盖率、图片缺失计数、尺寸/懒加载（仅静态信号） |
| 6 | 需求承接 | 按档位的承接要素（见 §8），含「跳转式 CTA」红牌 |
| 7 | 结构化与信任信号 | JSON-LD 存在性与类型、FAQ/作者/更新时间（按档位）、内部链接到产品/转化页 |

> 命名、权重、逐项满分均为**可配置默认值**；实现阶段写入 `config/seo-rules.ts` 并在文档标注默认值来源。

---

## 5. 封顶规则（硬约束，写死在规格、阈值可配）

### 5.1 封顶一：主题聚焦度

按主题聚焦度得分（0–100，见 §4.3 第 4 类）落档：

| 主题聚焦度 | 总分上限 |
|---|---|
| < 55% | **65** |
| < 35% | **45** |
| < 15% | **25** |

- 三条独立判定，命中多条取**最小上限**。
- 触发后报告中必须写明 `reason: 'focus'`、触发阈值与实测值。

### 5.2 封顶二：正文词数（按档位，阈值在 `config/seo-rules.ts`）

| 档位 | 规则 | 总分上限 |
|---|---|---|
| `b2b-product`（默认） | 正文词数 < 250 | **85** |
| | < 120 | **70** |
| | < 50 | **50** |
| `guide` | < 600 | **75** |
| | < 300 | **55** |
| | < 100 | **35** |
| `comparison` | < 400 | **80** |
| | < 200 | **60** |
| | < 80 | **40** |

- 同档位命中多条取最小上限；跨档位不互相取用（严格按所选档位查表）。
- 触发后报告中必须写明 `reason: 'wordcount'`、档位、阈值与实测词数。

### 5.3 封顶合成

- `finalScore = min(rawScore, cap₁, cap₂, …)`；不发生「先封顶再加分」的反向操作。
- 分数只降不升：封顶**只能**拉低总分。
- 第 4 类的密度榜**不**参与封顶计算（仅诊断展示）。

---

## 6. 词法（分词、停用词、标准号保留）

### 6.1 英文

| 步骤 | 规则 |
|---|---|
| 归一化 | 小写化、全角转半角、压缩空白；保留原有连字符与斜杠在复合词内部 |
| 分词 | 按空白与标点切分，保留数字与字母混排 token |
| 停用词 | 剔除英文停用词（表放 `config/keyword-rules.ts`）；**停用词剔除只影响密度统计，不影响正文词数口径的一致定义**（词数口径以同一分词器输出为准，实现阶段固定并写入测试） |
| 词形 | 轻量词形归一（复数 -s/-es、-ing/-ed 的可配置轻写法），不做重型词干化 |

### 6.2 标准号 / 型号 / 牌号保留（**不得被停用词或分词破坏**）

必须整体保留为**单个不可拆分 token**（含大小写规范）：

| 例 | 说明 |
|---|---|
| `ASTM A193 B7` | 标准 + 等级；`B7` 不得被丢弃 |
| `UNS S31600` | 牌号 |
| `Grade 5` | 材质等级（含数字） |
| `DIN 912` | 标准号 |
| `M8x30` | 规格（数字+字母+x+数字） |

实现要求：在 `config/keyword-rules.ts` 用**保留模式表**（正则数组）声明，匹配优先于停用词剔除；测试必须覆盖以上 5 例。

### 6.3 中文

- 使用 **`Intl.Segmenter`**（`granularity: 'word'`）分词。
- 中文停用词表独立于英文停用词表。
- 中文与英文混排时，英数段走 §6.1/§6.2，中文段走 `Intl.Segmenter`。

### 6.4 正文抽取口径

- 取「可见正文」：去除 `<script>`、`<style>`、`<noscript>`、注释、`<nav>`、`<header>`、`<footer>`（可按规则配置）、隐藏元素（`hidden`、`aria-hidden="true"`、`display:none` 内联样式）。
- 保留 `<main>` / `<article>` 内文本优先；无主语义容器时退回 `<body>`。
- 抽取结果同时用于：正文词数、密度榜、主题聚焦度、需求承接判定。

---

## 7. 品牌词（`lib/brand.ts`）

| 项 | 规则 |
|---|---|
| 判定范围 | **按站点独立判定**（同一词在不同站点可为/不可为品牌词） |
| 判定方式 | 不调用 SERP / 不联网；基于站点自身信息（站点域名、站点名、配置的品牌词表）+ 页面信号 |
| 未验证状态 | 不得声称已验证 → 输出标注 **「品牌词 · 未验证」** |
| 对密度的影响 | **不放宽密度**：品牌词命中不降低、不豁免密度/聚焦度判定 |
| 缓存 | **进程内 `Map` 短时缓存**（TTL 在 `config/keyword-rules.ts` 配置，默认值可配）；不落盘、不入数据库 |
| 站点隔离 | 缓存 key 必须含 `site` 维度，禁止跨站复用同一判定结果 |
| 测试要求 | 「同一关键词在 A 站为品牌词、B 站不是」且结果互不污染 |

---

## 8. 需求承接（`lib/demand.ts`，按档位判定）

### 8.1 `b2b-product`（默认档，主转化型页面）

命中记为承接要素；缺失按权重扣分：

| 承接要素 | 检测信号（HTML 静态可判） |
|---|---|
| RFQ / 询盘 | `rfq`、`inquiry`、`request a quote`、`get a quote`、`contact form`、表单存在（含 `action` 指向询盘） |
| 联系方式 | `mailto:`、`tel:` 链接 |
| 报价 | 「报价 / quote / quotation / price」相关可见文本（**不要求公开单价**） |
| 图纸 / PDF | `.pdf` 链接、`upload` / `drawing` / `STEP` / `IGES` 字样 |
| 参数表 | `<table>` 存在、规格表（specification / tolerance / `±` 数值） |
| 材质 / 标准号 | `ASTM` / `ISO` / `AMS` / `UNS` / `Grade` 等（与 §6.2 保留模式联动） |
| 交期 / 合规 | lead time / delivery / `CE` / `ISO 9001` / `RoHS` / `AS9100` 等 |
| 规格选择器 | `<select>`、规格切换控件、可选尺寸/材质选择器 |
| **红牌：跳转式 CTA** | 主 CTA 为纯跳转（无表单、无联系方式、无规格下载）且页内无任何承接手段 → 判 `failed` 红牌（**任何档位下都记录为红牌项**） |

### 8.2 `guide` / `comparison`

| 承接要素 | 检测信号 |
|---|---|
| 内容深度 | 词数达标 + 小标题数量（按档位阈值） |
| 目录 | 锚点目录 / TOC（`#` 锚点列表、`table of contents`） |
| 内链到产品页 | 指向产品/服务/询盘路径的内部链接（**以被审页面实际出现的 href 为准，不预设站点路由表**） |
| FAQ | FAQ 区块 / `FAQPage` JSON-LD / `<details>` 问答 |
| 作者 / 更新时间 | 作者署名、`dateModified` / 「Updated」字样、`article:modified_time` |

### 8.3 共通约束

- 判定只基于**页面 HTML 源码**（与 §3.4 一致，不执行 JS）。
- 判定结果必须带**命中证据**（命中的信号文本或选择器），便于「结论 / 建议」可追溯。
- 阈值与信号词表全部放 `config/seo-rules.ts`（可配置默认值）。

---

## 9. 多页对比矩阵

### 9.1 输入约束

- 每行一个**本站 URL**，**2–5 个**（<2 或 >5 → 表单校验错误）。
- **同一关键词组**、**同一档位**（一次对比内不可混合档位）。
- 单页读取失败：该列显示「读取失败 + code」，其余列照常。

### 9.2 矩阵列（固定 15 列，顺序即展示顺序）

| # | 列名 | 取值来源 |
|---|---|---|
| 1 | **总分** | `finalScore`（封顶后）；被封顶时附标注 |
| 2 | **聚焦度** | 主题聚焦度（%） |
| 3 | **品牌词状态** | `none` / `verified` / **「品牌词 · 未验证」** |
| 4 | **Title/H1 覆盖** | 目标词在 `<title>` / `<h1>` 的覆盖情况 |
| 5 | **密度榜得分** | 第 4 类密度榜相关得分（仅诊断列） |
| 6 | **词数** | 正文词数 |
| 7 | **需求承接** | 按档位的承接判定（见 §8） |
| 8 | **canonical** | 存在 / 缺失 / 指向他页 |
| 9 | **noindex** | 有 / 无 |
| 10 | **hreflang** | 数量与语言清单摘要 |
| 11 | **主图缺失数** | 主图（首屏/Hero 或首张大图）缺失计数 |
| 12 | **图片 Alt 缺失数** | 无 `alt` 或空 `alt` 的图片数 |
| 13 | **速度** | 静态信号（HTML 体积 + 阻塞资源数等**静态代理**，不跑 Lighthouse） |
| 14 | **HTML 体积** | 字节数（KB） |
| 15 | **（展开项，非指标列）** | 点击**列头**展开该页完整报告（原生 `<details>`，无需 JS） |

> 需求原文列出 14 项指标；第 15 项为交互展开位，不新增指标口径。

### 9.3 标绿规则

- 每个指标列**各自独立**判定最优：
  - 正向指标（总分、聚焦度、覆盖率、词数达标、需求承接、速度）→ 取最大值标绿；
  - 负向指标（主图缺失数、Alt 缺失数、HTML 体积）→ 取最小值标绿；
  - 布尔型（canonical 存在、noindex=无、hreflang 存在）→ 满足者标绿。
- 并列最优**全部标绿**；最优值相同时**不得**只标第一列。
- 失败列不参与标绿。
- 颜色仅作辅助，必须同时给文字标记（如 `★` 或「最优」），满足可访问性。

### 9.4 交互

- 点列头展开该页完整报告（含 7 大类逐项与密度榜）。
- 矩阵下方同样提供「一键复制 Markdown」（Markdown 表格 + 各页摘要）。

---

## 10. FAQ（页面可见，逐字）

| 问 | 答 |
|---|---|
| **积分怎么扣？** | 本工具为公司内部使用，不涉及积分、额度或计费；页面读取失败会返回可读错误。 |
| 这个分数能保证排名吗？ | 本工具只做 On Page 自查，是拿排名的**必要条件**，不是**充分条件**。 |
| 结果会保存吗？ | 不保存。结果只存在于当前页面渲染中，刷新即失，不落库、不写历史记录。 |
| 为什么有的页面显示「读取失败」？ | 本地构建产物不存在且白名单 HTTP 读取失败（超时 / 超 2MB / 重定向过多 / 被 SSRF 规则拦截）时会返回可读错误，不生成报告。 |
| 品牌词为什么写「未验证」？ | 本工具不调用 SERP，无法确认品牌归属，只按站点独立判定并如实标注。 |
| 会执行页面里的 JS 吗？ | 不会。只审 HTML 源码，因此报告会标注 SSR / CSR 风险。 |
| 为什么密度榜不改总分？ | 密度榜是参考诊断，不触发封顶；封顶只来自「主题聚焦度」与「正文词数」两条规则。 |

---

## 11. 单元测试清单（实现阶段必须覆盖）

| # | 测试项 | 断言要点 |
|---|---|---|
| T1 | **档位封顶** | 三个档位 × 三档阈值共 9 组词数边界（如 `b2b-product` 49/50/119/120/249/250），`finalScore === min(raw, cap)`；跨档位不串用 |
| T2 | **主题聚焦度封顶** | 15 / 35 / 55 边界值触发对应上限（25 / 45 / 65），多条件命中取最小 |
| T3 | **密度计算** | 已知正文 + 已知关键词 → 1–5 词榜各取前 15、次数/密度数值精确、排序稳定（同次数同长度按字典序） |
| T4 | **标准号保留** | `ASTM A193 B7`、`UNS S31600`、`Grade 5`、`DIN 912`、`M8x30` 均作为完整 token 存在，不被停用词剔除、不被 `Intl.Segmenter` 拆分 |
| T5 | **品牌词按站点隔离** | 同一关键词在站点 A 命中品牌词、在站点 B 不命中；进程内 Map 缓存 key 含 `site`，交叉调用不污染；未验证时标签为「品牌词 · 未验证」；密度不放宽 |
| T6 | **B2B 需求承接** | 含 RFQ 表单 + mailto + 参数表的页判高分；纯跳转 CTA 页触发红牌；`guide`/`comparison` 走深度/目录/内链/FAQ/作者路径 |
| T7 | **读取失败降级** | 本地缺失 → 回落 HTTP；HTTP 超时 / 超 2MB / 超 5 次重定向 / localhost 与内网 IP → 返回 `{ error, code, message }` 且**不产出报告**；`distDir` 缺失时不抛异常 |
| T8 | **引擎纯度** | `audit-engine` 仅凭 `(html, url, rules, profile)` 可跑通；同输入两次调用结果深度相等（可复现） |
| T9 | **多页矩阵标绿** | 负向指标取最小标绿、并列全绿、失败列不参与、15 列顺序固定 |
| T10 | **中文分词** | `Intl.Segmenter` 路径不抛异常；中英混排时英数段与中文段分别按 §6.1/§6.2/§6.3 处理 |

---

## 12. 未定项与可配置默认值（不阻塞实现）

> 原则：**未明细节一律给可配置默认值并继续实现**，不因等待确认而停摆；下列默认值在实现阶段写入 `config/*.ts` 并在代码注释标注「可配置默认值」。

| # | 未定项 | 暂定默认值 |
|---|---|---|
| 1 | 工具落位（独立仓库 / 子项目 / 并入主站） | **待定**（本轮不决定；A/B/C 见 `IMPLEMENTATION_PLAN.md`） |
| 2 | 7 大类命名与权重 | 按 §4.3 暂定名；权重均分起步，逐项满分放 `config/seo-rules.ts` |
| 3 | 主题聚焦度算法细节（是否含小标题/首段加权） | 命中覆盖为主，不加权；权重可配 |
| 4 | 密度榜「高亮目标词」的匹配口径 | 精确短语 + 词形归一后匹配；不区分大小写 |
| 5 | 品牌词 TTL | 短 TTL（分钟级），放 `config/keyword-rules.ts`，可配 |
| 6 | 站点白名单来源 | `config/sites.ts` 内置 4 站；允许环境变量覆盖（变量名实现阶段定） |
| 7 | 其余 3 站的 `distDir` | 缺失 → 走 HTTP 回退（优雅降级） |
| 8 | 「速度」口径 | 静态代理（HTML 体积 + 阻塞资源数），不跑 Lighthouse |
| 9 | 主图定义 | 首屏 Hero 图或正文首张大图；规则可配 |
| 10 | 中/英停用词表规模 | 内置精简表，放 `config/keyword-rules.ts` |
| 11 | 测试框架 | 工具项目内自选（若落位为独立项目则新增）；实现阶段定 |
| 12 | `npm run typecheck` | 主站**无**此脚本 → 工具项目内自建（`astro check` 或 `tsc --noEmit`），**不改主站 `package.json`** |

---

## 13. 与主站（AstroFlow）的关系

- 主站是 `output: 'static'` 的 **2484 页生产站**，有 7 步构建 + 5 道门禁 + FTP 部署链路。**本工具不得修改主站任何构建配置。**
- 本规格中出现的「站点白名单 4 域」仅作为**被审对象**，不是在本仓库新增路由。
- 工具自身只有 1 个页面路由，**不带 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history`**。
- 本轮产出**仅两个文档**：`docs/SPEC.md`、`docs/IMPLEMENTATION_PLAN.md`；零代码、零依赖、零路由、零构建。

---

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1 | 2026-12-25 | 首版：定位与边界、单页流程、技术栈与目录边界、页面获取层、评分模型、两级封顶、词法、品牌词、需求承接、对比矩阵、FAQ、测试清单、未定项 |
| v2.0 附录 | 2026-12-30 | V2.0 改造（见下） |
| v2.0 附录 B | 2026-12-30 | V2.0 校准轮（见附录 B） |
| v2.0 附录 C | 2026-12-30 | 站点自定义输入（见附录 C） |

---

## 附录 A · V2.0 变更（2026-12-30）

> 触发：需求侧「On-Page SEO 体检工具 V2.0 改进」。**不是重建**，在既有代码上改规则/评分/诊断/报告。
> 报告字段 `scoringVersion: '2.0'`，**旧 V1 分数与 V2 不可直接对比**。

### A.1 评分体系（替代 §4.1 / §5 的两级封顶）

- 7 模块加权 100：可抓取与索引 15 · Title/H1 与语义结构 15 · 搜索意图与内容质量 25 · 关键词与主题覆盖 10 ·
  图片与多媒体 10 · 内链与需求承接 15 · Schema 与实体信任 10
- 模块得分 = Σ项得分 ÷ Σ项满分（**N/A 项与参考项不进分母**）；总分 = Σ(模块达成率 × 权重)
- **封顶只允许 P0**（`config/seo-rules.ts` → `P0_CAPS`）：noindex→60 · canonical 指向他页→70 · JSON-LD 语法非法→85
- §5.1（聚焦度封顶）/ §5.2（词数封顶）**已废止**：降级为模块内警告，不再压总分
- 参考指标（`referenceOnly`，不计分）：关键词密度榜 · 唯一词占比 · HTML 绝对体积 · Title 字符数 ·
  需人工确认的图片数 · 导航链接占比

### A.2 检测规则纠正

1. **关键词**：精确出现 / 位置覆盖（Title·H1·首段·小标题）/ 语义变体（本地同义词表 `SEMANTIC_VARIANTS`）/
   机械重复（短页面 < 150 词不做密度判据）；密度榜仅展示
2. **内链**：按容器与路径分类（导航 / 页脚 / 面包屑 / 正文 / 产品 / 服务 / 转化 / 跨子域 / 其他）；
   新增重复链接、空/无效 href、无语义锚文本、导航膨胀（参考）；**评分只看正文内链与转化承接**；
   跨子域名（同注册域不同主机）单独识别
3. **JSON-LD**（新 `lib/schema-audit.ts`）：语法 / @context / @type 有效性（未知但 PascalCase 记为「未校验」，不误报）/
   重复 Organization / 断裂 @id / WebPage.publisher 与 Service.provider 引用 / Breadcrumb 末项 vs 当前路径 /
   FAQPage vs 可见 FAQ / Schema URL vs 当前 URL / 无内容支撑的类型（Product·Offer·Review·AggregateRating·HowTo）
4. **内容重复**（`lib/scoring.ts` → `analyzeDuplication`）：完全相同句子 / 相似段落（字符 3-gram Dice ≥ 0.85）/
   模板化句（同一句 ≥ 3 次）；`DUP_ALLOWLIST` 内的专业术语、标准号、牌号**不计入重复**
5. **图片**（`lib/doc-model.ts` → `collectImages`）：内容 / 装饰（alt=""、aria-hidden）/ logo / 功能性 / 待确认；
   装饰图不判失败；无 alt 且用途不明 → `unknown` + 需人工确认（**不自动编造 ALT**）；
   尺寸约束 = width+height 或 CSS aspect-ratio
6. **Title**：字符数降级为诊断信号 + 新增「截断风险」（启发式，>70 字符判高风险）；不把固定字符数当展示宽度

### A.3 HTML 体积构成（新 `lib/size-profile.ts`）

原始总大小 / 内联 CSS / 内联 JS（无 src）/ 内联 SVG（最外层）/ JSON-LD / Base64 / 主内容(main) / 模板外壳（启发式）/
gzip / brotli（Node zlib 本地默认级别估算，标注非服务器实际响应）。外部 CSS/JS 不计入。建议按实际构成生成。

### A.4 搜索意图与内容覆盖（新 `lib/intent.ts`，规则化）

输入 URL + 目标词 + HTML；输出：页面主题词 · 页面类型 · 目标词意图 · 能力项覆盖（三态：有证据 / 无证据 / 无法确认）·
与主题无关内容。能力项按「意图 × 页面类型」动态选取（`INTENT_CAPABILITY_MATRIX`）；`external: true` 的能力项
（实际产能/现场核验）恒为 `无法确认`，不判通过。**不接入任何模型或收费 API**。

### A.5 报告字段（替代 §2.4 的 CheckItem）

`CheckItem`：`status`（passed/warning/failed/**na**）· `result` · `evidence` · `impact`（P0–P3）· `rationale` ·
`advice` · `evidenceKind`（rule/heuristic）· `referenceOnly` · `needsReview`。
`AuditReport` 新增：`modules[]` · `sizes` · `compression` · `sizeAdvice` · `linkStats` · `schema` · `intent` ·
`dup` · `keyword` · `images` · `issues{mustFix,optimize,review}` · `scoringVersion`。

### A.6 测试

V1 的 T1（词数封顶）/ T2（聚焦度封顶）随封顶规则废止而删除；T3–T10 保留并适配；
新增 T11 关键词质量 · T12 内链 · T13 Schema 质量 · T14 图片 · T15 内容重复 · T16 评分 V2。合计 **14 文件 / 77 用例**。

---

## 附录 B · V2.0 校准轮（2026-12-30，基于 `/parts/` 真实报告）

> 触发：真实报告暴露的 7 个检测逻辑问题 + 1 个评分精度问题。**只修正，不新增功能。**

| # | 问题 | 校准后的判定 |
|---|---|---|
| 1 | Organization 重复误判 | 区分「声明 / 引用」；只有同一 @id 重复声明 或 同名不同 id 才判重复；多个不同 @id 且有 `parentOrganization`/`subOrganization`/`department`/`member` → `multiple-entities-related`（ok）；否则 `multiple-entities-unknown` → **review（需人工确认）**；引用处数与声明数分开统计；**缺 @id 的次要实体（如证书签发机构）只在 result 提示，不计入问题** |
| 2 | 意图证据质量不足 | 证据改为**内容单元**（段落/列表项/表格单元/小标题，带序号）；输出 `source` + `evidenceType`（explicit/keyword/indirect）；未占用单元优先，复用时须命中 ≥2 个不同关键词；仅标题命中 → `weak`；`CAPABILITY_RULES` 词表收紧（材料项必须具体牌号/标准） |
| 3 | 相似段落误报 | 过滤过短段落；计算 `containment` 与 `lengthRatio`；包含关系 → `kind:'containment'`，**不判重复**；near-duplicate 降为 **P2 + needsReview**（不进 mustFix）；证据输出双方完整原文 |
| 4 | 内链重复判定粗糙 | `sameBlockDuplicates`（计分）/ `crossBlockDuplicates` / `differentAnchorSameHref` / `templateRepeats`（仅统计） |
| 5 | 无语义锚文本 | 改为按**可访问名称**（text → aria-label → title → img alt → svg title）判定 |
| 6 | TOC 被当强制项 | `DemandElementRule.optional` → 参考项、权重 0、P3 |
| 7 | 体积建议缺依据 | 新增 `cssDuplicateBytes` / `svgCount` / `svgDuplicateBytes`；建议只基于可测量的重复；JSON-LD 只报重复节点/实体 |
| 8 | FAQ 只比数量 | 逐条配对（问题 Dice ≥0.8 或归一相等）→ 再比对答案（Dice ≥0.5）；`faqDetail{matched,schemaOnly,answerMismatch,duplicates,visibleOnly}`；visibleOnly 不算错 |
| 9 | 评分先舍入再乘权重 | `buildItem` / `scoreAllModules` 全程原始精度；`rawScore/finalScore` 仅最终 round1 |

---

## 附录 C · 站点自定义输入（2026-12-30）

> 触发：页面「站点」是下拉，只能审 `config/sites.ts` 白名单内的 4 个站；需要能填任意域名 / 完整 URL。

### C.1 契约变更

| 项 | 变更前 | 变更后 |
|---|---|---|
| `config/sites.ts` 导出 | `resolveSite(sites, idOrLabel)` | 追加 `parseCustomSite(input): { site: SiteConfig; path: string } \| null` |
| 页面字段 | `<select name="site">`（只能选白名单） | `<input name="site" list="site-options">` + `<datalist>`（白名单仅作候选）；label 改「站点（域名 / URL，可自定义）」 |
| 站点解析 | 未命中白名单 → 报「站点不在白名单内」 | 未命中 → `parseCustomSite`；合法则构造一次性站点，否则报「站点无法解析：请填写域名（如 your-domain.com）或完整 URL」 |
| 表单初值 | `sites[0].id` | `sites[0].label`（`resolveSite` 同时接受 id 与 label） |

### C.2 自定义站点构造规则

- 未带协议先补 `https://` 再 `new URL()`；协议必须是 `http:` / `https:`；主机名必须含 `.`（排除 `localhost` 与裸主机名）。
- 产物：`id: 'custom-<host>'`、`label: <host>`、`domains: [<host>]`、`baseUrl: <origin>`、`distDir: null`（无本地产物 → 走 HTTP）、`brandTerms: []`（不判品牌词）。
- 输入带路径时返回 `path`；单页模式下「路径」留空则自动回填该路径。
- 一次性：不写 `DEFAULT_SITES`、不落库、无 cookie / 文件；仅在本次请求内把 `[...sites, customSite]` 传给 `getPage`。

### C.3 红线保持不变

- R3 无持久化：自定义站点只存在于本次响应。
- R6 不写死域名：`parseCustomSite` 不含被审域名；`index.astro` 的 placeholder 用中性 `your-domain.com`。
- SSRF 防护不变：私网 IP / DNS 回环 / 非 http(s) / 重定向到非白名单主机仍由 `lib/page-source.ts` 拦截；自定义站点只放行它自己及其子域。
- 评分模型、权重、封顶、报告字段：**零改动**。

### C.4 测试

新增 `tests/t19-custom-site.test.ts`（5 用例：纯域名构造 / 带路径 URL / 非法输入返回 null / 白名单边界不被扩大 / id 与 label 均可解析）。合计 **17 文件 / 96 用例**。

**测试**：新增 `t17-calibration`（精度 / TOC 可选 / 包含关系 / 内链重复分类 / 可访问名称）与 `t18-intent-evidence`（证据来源与类型 / 弱证据 / 材料牌号门槛 / 复用条件 / external）；`T13` 增补 4 个 Organization 用例 + FAQ 逐条用例。合计 **16 文件 / 91 用例**。
