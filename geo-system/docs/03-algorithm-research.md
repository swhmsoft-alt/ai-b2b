---
title: GEO 核心算法与量化模型研究
description: 证据置信度 ECS、DAG 全链路断点检测、AI 引用可见度指数 ACVI 的公式、判定规则、算例与局限。
order: 3
audience: 技术负责人 / GEO 策略专家
---

# GEO 核心算法与量化评估模型（Algorithm & Scoring Model）

> 实现位置：`src/lib/geo-algorithms.ts`（纯函数、零依赖，构建期执行）
> 设计原则：**确定性可复现**——同一份数据在任何时间点重算，除时效衰减外结论一致；所有参数集中在文件顶部，便于调参。

## 1. ECS：核心证据六要素置信度模型（Evidence Confidence Score）

### 1.1 动机
大模型在生成回答时优先引用具备**可核验锚点**的事实。空洞的“质量第一、行业领先”没有锚点，不会被摘录。系统对每条 L05 证据按六要素加权打分，并叠加**时效衰减**，得到 0–100 的置信度。

### 1.2 公式

```
ECS = Σ(i=1..6) w_i · S_i · exp(-λ · Δt)

w = { source 20, data 25, time 15, subject 15, url 15, conflicts 10 }   // 合计 100
λ = 0.5 / 年（≈ 0.00137 / 天）
Δt = (构建时刻 − updatedAt) / 365（无 updatedAt 时用 publishedAt）
```

- 若 `validUntil` 早于构建时刻 → 额外乘 `0.6` 并标记 `expired`。
- `ECS < 60`（`ECS_STALE_THRESHOLD`）→ 标记 `stale`，进入断点报告的「事实过期预警」。
- 首页 KPI #1 显示全部证据的 ECS 平均分（保留 1 位小数）。

### 1.3 六要素置信分 S_i 的确定性判定

| 维度 | 权重 w | S_i = 1.0 | S_i = 0.6 / 0.5 / 0.4 | S_i = 0 |
|---|---|---|---|---|
| 来源 source | 20 | `source` 非空且 `url` 为 https | `source` 非空但无 https 链接 → 0.6 | 空 |
| 量化数据 data | 25 | `data` 含数字（`/\d/`） | 有文本但无数字 → 0.4 | 空 |
| 时间锚点 time | 15 | `publishedAt` 与 `updatedAt` 均为有效日期 | 只有一个有效 → 0.6 | 都缺失 |
| 责任主体 subject | 15 | `subject` 非空且 `entityIds` 非空 | `subject` 非空但无关联实体 → 0.5 | 空 |
| 可追溯链接 url | 15 | https | http → 0.5 | 缺失 |
| 冲突处理 conflicts | 10 | `conflicts` 非空 | 未声明冲突 → 0.5（保守分） | — |

### 1.4 算例：`evi-astm-b348-scope`（演示数据）

| 维度 | 取值 | S_i | 加权分 |
|---|---|---|---|
| source | “ASTM B348 标准原文”，url 为 https | 1.0 | 20 |
| data | “标准条款规定 Grade 5 的化学成分与力学性能要求”（无数字） | 0.4 | 10 |
| time | publishedAt 2024-01-01、updatedAt 2026-01-01 | 1.0 | 15 |
| subject | “ASTM International” + entityIds 非空 | 1.0 | 15 |
| url | https | 1.0 | 15 |
| conflicts | 已声明与 ISO 5832-3 口径差异 | 1.0 | 10 |
| **基础分** | | | **85** |

`Δt ≈ 0.99 年` → `decay = exp(-0.5 × 0.99) ≈ 0.61` → **ECS ≈ 51.9**，`< 60` → 触发「事实过期预警」。

> 这是预期行为：证据的 `updatedAt` 已接近一年，按模型应被刷新。把 `updatedAt` 更新为近期日期（并复核实测数据）后 ECS 恢复到 ~85。

### 1.5 解读与调参
- 提高 `data` 权重的建议：把成分、公差、交期写成可核验的数字（`±0.005 mm`、`EN 10204 3.1`、`15 days`），`S_data` 从 0.4 跳到 1.0。
- λ 可按行业调整：医疗器械 / 航空航天标准变化慢，可取 0.3；消费电子类交期变化快，可取 0.8。
- 阈值 60 为“可引用/需刷新”的分界线，可在 `geo-algorithms.ts` 的 `ECS_STALE_THRESHOLD` 调整。

## 2. DAG 全链路断点检测（Breakpoint Detection on DAG）

### 2.1 图定义
- 有向无环图 `G = (V, E)`：节点 `v ∈ V` 为一条记录（`module/id`）；有向边 `e = (u → v)` 表示“u 的业务需要由 v 承接 / v 引用了 u”。
- 边来源：`EDGE_DEFS`（`chain.ts`，10 条数组引用边）+ `refType/refId`（measurements / compliance 指向任意模块）。
- 实现：`detectBreakpoints(rowsByModule)` 通过**正向可达性 + 反向索引**遍历，输出四类断点。

### 2.2 七类断点判定规则

| 断点类型 | 判定条件 | 严重度 | 修复建议 |
|---|---|---|---|
| **需求悬空** Orphan Demand | L02 记录未被任何 L03 / L04 / L07 引用（`intents.demandIds`、`competitors.demandIds`、`contents.demandIds` 均不含该 id） | high | 在 intents 或 contents 中关联该需求 |
| **无据断言** Unsubstantiated Claim | L04 的 `evidenceIds` 为空，或 L07 的 `evidenceIds` 为空 | high | 在 L05 补充证据并写入 `evidenceIds` |
| **抓取黑洞** Crawl Dead-end | ① L07 `schemaTypes` 为空（缺 JSON-LD 声明）→ medium；② L07 无任何 L08 记录 → high；③ L08 记录存在但 `status` 全都不等于 `indexed` → medium | medium / high | 补 `schemaTypes` / 补索引检查记录 / 按 `issues` 修复后可抓取问题 |
| **转化漏水** Conversion Leak | L09 中存在 `cited = true` 的记录，其 `contentIds` 关联的 L07 没有任何 L10 记录 | high | 在 actions 中关联该内容并配置 CTA 与落地页 |
| **有引用无推荐** Cited but Not Recommended | L09 存在 `cited = true` 的记录，但推荐数 = 0（`recommendedCount` 未填且 `inShortlist ≠ true` 且 `position ∉ {first, listed}`） | medium | 在 citations 写 `inShortlist` / `position`，并补 `recommendationReason` 与 `evidenceRefs` |
| **有推荐无证据回链** Recommendation without Evidence | L09 有推荐（`inShortlist = true` 或 `position ∈ {first, listed}`）但 `evidenceRefs` 为空 | high | 在 `citations.evidenceRefs` 写入支撑该推荐的 `evi-*` |
| **询盘无响应机制** RFQ without SLA | L10 缺 `slaHours`（或 ≤ 0） | medium | 在 `actions.slaHours` 填承诺响应小时数，并在 `rfqFunnel` 标注报价 / 打样环节 |

### 2.3 算法伪代码

```
for demand in L02:
    if no L03/L04/L07 references demand: emit(orphan-demand)
for claim in L04 ∪ L07:
    if evidenceIds empty: emit(unsubstantiated-claim)
for content in L07:
    if schemaTypes empty: emit(crawl-deadend, medium)
    if no L08 records: emit(crawl-deadend, high)
    elif not any status == 'indexed': emit(crawl-deadend, medium)
for content in L07:
    if any L09(cited=true) references content and no L10 references content:
        emit(conversion-leak)
if countRecommendations(L09) == 0:
    for content cited in L09: emit(citation-without-recommendation)
for cit in L09:
    if recommended(cit) and evidenceRefs empty: emit(recommendation-without-evidence)
for act in L10:
    if slaHours missing or <= 0: emit(rfq-without-sla)
```

复杂度：`O(|V| + |E|)`，对当前 16 条记录（及数百条规模）可忽略。

### 2.4 与构建期校验的关系
- `scripts/validate.mjs` 负责**字段级**校验与「断链」（引用不存在的 id）警告；
- `geo-algorithms.ts` 负责**拓扑级**断点（本节四类），二者并行、口径互补：
  - validate 的「需求无意图承接」≈ 需求悬空的弱化版；
  - DAG 判定额外覆盖「无索引 / 未收录 → 抓取黑洞」和「已引用但无 CTA → 转化漏水」。

## 2.5 三层引用依据漏斗（Citation & Recommendation Funnel）

AI 是否「只做科普引用」还是「列入商业推荐短名单」，由三层依次判定：

| 层 | 对应模块 | pass 条件 | 未通过后果 |
|---|---|---|---|
| ① 准入层 Admission（传统搜索索引） | L08 索引 | 该内容存在 L08 记录且至少一条 `status = indexed` | AI 扇出抓取拿不到页面 |
| ② 摘录层 Extraction（查询扇出 + 结构化提取） | L07 内容 | `blocks` 含 `answer / table / faq` 之一，且 `schemaTypes` 非空 | 无法结构化拆解，只能泛泛转述 |
| ③ 决策层 Decision（事实证据 + 站外交叉佐证） | L05 证据 + L06 实体 | 关联证据 ECS 平均 ≥ 60，且存在带非空 `corroborationSources` 的实体 | 仅作科普背景板，进不了商业推荐 |

- 判定：`recommendable = ① && ② && ③`。实现：`evaluateCitationFunnel(rowsByModule, now)` 返回每条内容的 `{ contentId, admission, extraction, decision, recommendable }` 及原因文本。
- 仅 ①② 通过 → 典型「有引用无推荐」状态，对应断点 `citation-without-recommendation`。
- 推荐数口径（`countRecommendations`）：`recommendedCount`（显式计数）> `inShortlist = true` > `position ∈ {first, listed}`；**不使用 `cited` 兜底**（未填推荐字段 = 未被推荐）。

## 3. ACVI：多平台 AI 引用可见度指数（AI Citation Visibility Index）

### 3.1 公式

```
ACVI = (1/N) · Σ(k=1..N) ( α·M_k + β·C_k + γ·P_k )

α = 0.3（提及）   β = 0.4（附带原文链接）   γ = 0.3（推荐顺位与极性）
取值范围：M,C ∈ [0,1]，P ∈ [-1,1] → ACVI ∈ [-0.3, 1]
```

| 维度 | 定义 | 取值 |
|---|---|---|
| M_k 品牌提及 Mention | 第 k 个核心采购 Prompt 的回答中是否出现品牌 | `cited = true` → 1，否则 0 |
| C_k 附带引用 Citation | 是否附带可点击的官网来源（权重最高） | `cited = true` 且 `contentIds` 能查到对应 L07 记录 → 1，否则 0 |
| P_k 顺位与极性 Position & Sentiment | 回答中的推荐位置与失真情况 | 取 `position`：`first` +1.0 / `listed` +0.6 / `neutral` +0.3 / `distorted` −1.0；**未填 `position` 记 0（未知，不再用 `fidelity` 兜底——摘录保真 ≠ 推荐顺位）** |

> `sentiment`（`positive / neutral / negative`）作为可选元数据随引用记录保存，供后续版本扩展；当前 P_k 由 `position` + `fidelity` 决定。

### 3.2 算例（演示数据 `cit-chatgpt-titanium-supplier`）

- `cited = true` → M = 1
- `contentIds → cnt-titanium-supplier-guide` 存在 → C = 1
- 未填 `position`，`fidelity = exact` → P = +0.6
- `ACVI = 0.3×1 + 0.4×1 + 0.3×0.6 = 0.88`

### 3.3 与传统 SEO 指标的区别
| 指标 | 衡量对象 | 本系统归属 |
|---|---|---|
| CTR / 排名 | 搜索点击 | 传统 SEO（L10 行为中仅作辅助） |
| **ACVI** | 生成式回答中的**推荐质量**（提及 + 溯源 + 顺位） | L09 / L11 核心指标 |

## 4. 参数总表（`src/lib/geo-algorithms.ts` 顶部常量）

| 常量 | 默认值 | 含义 |
|---|---|---|
| `ECS_WEIGHTS` | 20 / 25 / 15 / 15 / 15 / 10 | 六要素权重（合计 100） |
| `ECS_LAMBDA_PER_YEAR` | 0.5 | 时效衰减系数 λ |
| `ECS_STALE_THRESHOLD` | 60 | 过期预警阈值 |
| `ACVI_WEIGHTS` | 0.3 / 0.4 / 0.3 | M / C / P 权重 |
| `ACVI_POSITION` | first 1.0 · listed 0.6 · neutral 0.3 · distorted −1.0 | 顺位映射 |

## 5. 局限与演进方向

- **时间基准**：Δ t 以构建时刻为基准，静态站每次构建重算，因此同一份数据在两次构建之间可能因日期变化而产生不同 ECS（预期行为，提示“该刷新了”）。
- **S_i 为规则判定**：未做语义理解（例如 data 里写“很多”会被判为无数字）。后续可引入 LLM 复核作为第二意见，但需保留本模型的确定性基线以便审计。
- **引用采样**：L09 记录依赖人工或脚本采样平台回答；未来可接入平台 API / 浏览器自动化，按固定 Prompt 集定期采集。
- **权重校准**：建议积累 50–100 条带人工标注的真实引用样本，用回归/排序学习校准 w_i 与 α/β/γ，但本仓库保持默认参数不变，避免“黑箱调分”。
