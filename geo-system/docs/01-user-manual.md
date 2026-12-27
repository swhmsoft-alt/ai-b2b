---
title: 系统使用说明书
description: 面向 B2B 外贸企业主与市场团队的 GEO 全链路实操 SOP：从买家场景到 AI 引用与询盘修复。
order: 1
audience: B2B 企业主 / 外贸市场团队
---

# GEO System 使用说明书（User Manual）

> 读者：B2B 外贸企业主、海外市场负责人、内容与运营团队
> 核心术语：GEO（Generative Engine Optimization，生成式引擎优化）· AI Citation（AI 引用）· Evidence Chain（证据链）· RFQ（Request for Quotation，询价单）

## 1. 系统解决什么问题

传统建站优化的是“流量”；GEO 系统优化的是“**被 AI 引用的资格**”。当海外采购工程师在 ChatGPT、Perplexity、Google AI Overview 里问：

> "Who is the most reliable titanium CNC machining supplier in China for aerospace-grade parts?"

AI 不会看广告预算，它只摘录**可核验、结构化、有主体背书**的内容。本系统把这条链路拆成 12 个可录入、可校验、可修复的模块：

| 阶段 | 模块 | 你要在这里做什么 |
|---|---|---|
| 阶段一 市场与意图洞察 | L01 场景 / L02 需求 / L03 意图 / L04 竞争 | 锁定买家身份、真实 Prompt 与差异化壁垒 |
| 阶段二 品牌实体与证据基建 | L05 证据 / L06 实体 / L07 内容 / L08 索引 | 用六要素证据与结构化内容换取可抓取、可引用的资格 |
| 阶段三 AI 引用与询盘转化 | L09 引用 / L10 行为 | 追踪是否被引用，并把引用接到 RFQ 询盘 |
| 阶段四 效果归因与横切合规 | L11 测量 / LC 合规 | 用实验、时效复核与风控守住长期效果 |

每个模块在系统里对应 `data/<模块>/*.json` 下的一条记录，录入后打开 `http://localhost:4321/` 即可看到全链路健康度。

## 2. 第一步：定义靶向需求（L01–L04）

### 2.1 L01 场景（Scenarios）——先锁定“谁、在什么阶段、要完成什么”
在 `data/scenarios/` 新增 `sce-<语义>.json`：

- **role（决策角色）**：如“航空航天零部件采购工程师 / 寻源经理”
- **stage（采购阶段）**：`awareness` 需求萌发期 → `consideration` 方案评估与选型期 → `decision` 供应商决策期 → `retention` 复购与扩单期
- **task（核心采购任务）** 与 **constraints（准入与合规门槛）**：如“需按图加工（STEP/IGES）”“MOQ 与交期需明确”“签图前需 NDA 保密”
- **successCriteria（成单与验收标准）**：如“拿到可核价的技术方案 + 材质证明样本 + 交期承诺”

### 2.2 L02 需求（Demands）——录入真实提问，而不是关键词堆砌
- `type` 四选一：`keyword` 关键词 · `longtail` 长尾词 · `prompt` AI 提示词 · `question` 客户真实问法
- `text` 填英文原话，例如：`Does titanium grade 5 meet ASTM B348 and which DIN standard is the equivalent?`
- `scenarioIds` 关联对应场景（填 `sce-…` 文件名，不带 `.json`）
- 这些原话就是后续内容的 H2 标题与 FAQ 问题来源。

### 2.3 L03 意图（Intents）——把提问翻译成“内容形态”
- `intentType`：`informational` 信息查询 / `navigational` 品牌导航 / `transactional` 交易采购 / `comparative` 方案比较 / `operational` 操作指导 / `generative` 生成式任务
- 用 `demandIds` 承接需求；用 `contentForm` 写清匹配的内容形态（对比表 / FAQ / 步骤 / 定义块）。
- 判断标准：一条需求若没有任何意图承接，断点报告中会出现「需求悬空」。

### 2.4 L04 竞争（Competitors）——把“为什么选你”写成可核验的差异
- `gap`（竞品缺口）：竞品只写“高质量、低价格”，却未声明 ASTM B348 / DIN 对应关系。
- `ourClaim`（我方差异化主张）：如“ASTM / DIN 双标准对照表 + 炉批号追溯说明”。
- `compareDims`（对比维度）：标准覆盖 / 材质证明 / 按图加工能力 / 交期。
- 差异化主张必须挂上 `evidenceIds`，否则断点报告会报「无据断言」。

## 3. 第二步：构建可信证据基建（L05–L08）

### 3.1 L05 证据：金字塔型“核心证据六要素”
AI 拒绝采信空洞的自我吹嘘。每条证据（`evi-*.json`）必须尽量满足六要素：

| 要素 | 字段 | 示例 |
|---|---|---|
| 来源 Source | `source` | ASTM B348 标准原文 |
| 数据 Data | `data` | Grade 5 化学成分与力学性能要求（口径、数值） |
| 时间 Time | `publishedAt` / `updatedAt` / `validUntil` | 2024-01-01 发布、2026-01-01 更新 |
| 主体 Subject | `subject` | ASTM International（发布机构） |
| 链接 URL | `url` | `https://www.astm.org/b0348-13.html` |
| 冲突处理 Conflict | `conflicts` | 与 ISO 5832-3 力学指标口径不同，以 B348 为主并备注差异 |

- 六要素越完整，系统算出的 **ECS 证据置信度（Evidence Confidence Score）** 越高；低于 60 分会触发「事实过期预警」。
- 严禁写入未验证的外部链接或编造的实测数据——这是系统的信任红线。

### 3.2 L06 实体（Entities）：让“你是谁”跨平台一致
- 录入 `name`（实体名称）、`type`（brand / author / org / product）、`credentials`（资质证书）、`sameAs`（官网 / LinkedIn / 行业目录链接）、`verifiedAt`（核验时间）。
- 外部平台信息不一致会直接拉低 AI 对你实体权威性的判断。

### 3.3 L07 内容（Contents）：写成“可被摘走”的结构
- `url`：目标路径；`boundary`：适用边界声明（如“仅适用 Grade 2 / Grade 5 棒材与机加工件”）。
- `blocks`：`answer` 结论前置 / `faq` 常见问题 / `table` 标准对照表 / `steps` 工艺步骤 / `definition` 定义。
- `schemaTypes`：声明 JSON-LD 类型（如 `FAQPage`、`TechArticle`），缺失会被判为「抓取黑洞」。
- `evidenceIds`：关联支撑证据；`demandIds` / `intentIds`：说明它回答谁的什么问题。

### 3.4 L08 索引（Indexations）：确认系统真的抓到了
- `channel`（google / bing / ai-crawler）、`status`（`indexed` 已收录 / `not_indexed` 未被收录 / `blocked` 抓取受阻）、`issues`（异常说明）。
- 每次检查一条记录；未收录时把原因写进 `issues`，便于下一轮修复。

## 4. 第三步：监测引用与断点修复（L09–LC）

### 4.1 L09 引用与推荐（Citations）
- `platform`：ChatGPT / Perplexity / AI Overview / Copilot；`query`：真实提问原文。
- **① 引用监测**：`cited` 是否被引用；`snippet` 被摘录的片段；`fidelity`（`exact` 原文一致 / `partial` 部分一致 / `distorted` 存在失真）。
- **② 推荐短名单**：`inShortlist` 是否进入 AI 推荐短名单；`position`（`first` 首位推荐 / `listed` 备选短名单 / `neutral` 中立提及 / `distorted` 存在失真）；`competitors` 同框竞品。
  **注意：不填 `position` / `inShortlist` 即视为「未被推荐」——仅被摘录不等于被推荐。**
- **③ 推荐理由与证据回链**：`recommendationReason`（AI 给出的推荐理由）；`evidenceRefs`（回链的 `evi-*` 证据 id，用于核对"AI 凭什么推你"）。
- 推荐数口径：`recommendedCount`（显式）> `inShortlist=true` > `position ∈ {first, listed}`；**不使用 `cited` 兜底**。

### 4.2 L10 高价值询盘与成交转化（Actions）
- **询盘入口**：`cta`（行动号召）、`landingUrl`（落地页）、`event`（转化事件）、`attribution`（归因方式）、`metric`（ctr / dwell / conv / repeat）、`period`（统计周期）。
- **响应与报价**：`slaHours` 首次响应时效（小时）；`rfqFunnel` 记录 5 步链路——
  `entry` 询盘入口 → `qualify` 质量分级（有效 B2B RFQ 过滤）→ `quote` 响应报价（SLA 与核价单）→ `sample` 打样验证（首件 / 材质报告）→ `deal` 成交复购（订单与扩单）。
  每步含 `label`、`status`（`done` 已完成 / `active` 进行中 / `todo` 待启动 / `blocked` 受阻）、`metric`（关键指标）、`note`（说明）。
- 若 L09 有被引用但 L07 关联页面没有任何 L10 记录，断点报告会报「转化漏水」——这是最贵的断点。

### 4.3 L11 测量（Measurements）与 LC 合规（Compliance）
- L11 记录 A/B 实验：`hypothesis`（假设）、`variantA` / `variantB`、`result`（结果）、`decision`（决策）；用 `refType` + `refId` 指向被实验对象。
- LC 横切治理：`type`（copyright / privacy / timeliness / risk）、`status`（pass / warn / fail）、`reviewedAt`。定期刷新过期参数与合规状态。

## 5. 如何解读“断点报告”并修复

打开 `/gaps/` 页面，按优先级从高到低处理：

| 断点类型 | 含义 | 首选修复动作 |
|---|---|---|
| 需求悬空（Orphan Demand） | 有高频提问，但没有任何意图 / 内容承接 | 在 L03 或 L07 关联该需求 |
| 无据断言（Unsubstantiated Claim） | 差异化主张或内容结论没有证据 | 在 L05 补证据并写入 `evidenceIds` |
| 抓取黑洞（Crawl Dead-end） | 内容未收录或缺少 JSON-LD 声明 | 补 L08 记录 / 补 `schemaTypes` |
| 转化漏水（Conversion Leak） | 已被 AI 引用但没有 CTA / 落地页 | 在 L10 关联该内容并配置 CTA |
| 有引用无推荐（Cited but Not Recommended） | AI 仅摘录内容作科普背景，未列入推荐短名单（推荐数 = 0） | 在 L09 填 `inShortlist` / `position` 并补推荐理由 |
| 有推荐无证据回链（Recommendation without Evidence） | 已进入短名单，但推荐理由没绑定 L05 证据 | 在 `citations.evidenceRefs` 写入 `evi-*` |
| 询盘无响应机制（RFQ without SLA） | L10 未定义首次响应时效 | 在 `actions.slaHours` 填承诺小时数 |
| 事实过期预警（ECS < 60） | 证据置信度低或已过有效期 | 更新 `updatedAt` / `validUntil` 与数据口径 |

修复后运行 `npm run validate` 或 `npm run build`（`prebuild` 会自动校验），再回 `/gaps/` 复核。

## 6. 常见错误与红线

- ✗ 把电商详情页文案直接当证据（缺少来源、时间、主体）。
- ✗ 用“行业领先 / 质量第一”等无法核验的空话替代量化数据。
- ✗ 引用字段（`*Ids`）填写了不存在的文件名 → 断链警告，AI 链路会在这里断掉。
- ✗ 长期不更新标准与交期数据 → 时效衰减拉低 ECS，引用会被竞品替代。
- ✓ 每条结论尽量配齐六要素；每条内容配齐边界声明；每条报价路径配齐 CTA。

## 7. 术语对照（中英）

| 中文 | English | 对应模块 |
|---|---|---|
| 场景 / 用户身份 | Buyer Persona & Scenario | L01 |
| AI 真实提问库 | AI Prompt & Query Bank | L02 |
| 高意向商机分级 | Commercial Intent Matching | L03 |
| 竞品差异化壁垒 | Competitive Differentiation | L04 |
| 工厂硬实力证据链 | Verifiable Fact & Evidence | L05 |
| 全球品牌实体对齐 | Brand Entity Consistency | L06 |
| AI 友好型内容基建 | AI-Extractable Content | L07 |
| 搜索引擎与 AI 准入 | Search & AI Indexing | L08 |
| AI 引擎主动推荐 | AI Citation & Mention | L09 |
| 高价值询盘转化 | RFQ & Lead Conversion | L10 |
| AI 获客归因与调优 | Attribution & Experiment | L11 |
| 跨国合规与风控 | Cross-Border Compliance | LC |
