# GEO System · 阶段 1 全链路看图系统

把 GEO 方法论（场景 → 需求 → 意图 → 竞争 → 证据 → 实体 → 内容 → 索引 → 引用 → 行为 → 测量，+ 横切合规）
做成可观测、可审计的只读看板。数据由 Git 托管的 JSON 提供，确定性规则负责校验与指标计算，不依赖大模型。

## 快速开始

```bash
npm install
npm run dev        # 先跑校验生成产物，再启动 http://localhost:4321
npm run validate   # 只跑确定性校验（含断链 / 断点 / 六要素完整率）
npm run check      # astro check + validate
npm run build      # 输出静态站到 dist/
npm run preview    # 预览 dist/
```

## 模板对照（画面 → 组成）

| 页面 | 内容 |
|---|---|
| `/` | 链路图谱（12 节点 + 引用边 + 健康色）+ 模块卡片 |
| `/m/<module>/` | 模块表格：搜索、列排序、仅看真实数据 |
| `/m/<module>/<id>/` | 条目详情：全部字段 |
| `/gaps/` | 断点与校验报告（断链引用 / 环节断点 / 证据六要素 / 字段问题） |
| `/schema/` | 数据字典（录入规范 + 12 模块字段说明） |

## 数据录入规范

- 位置：`data/<模块名>/<id>.json`，一条记录一个文件，**文件名即 id**。
- 命名：`<前缀>-<语义 slug>.json`，全小写。前缀：`sce-` 场景、`dem-` 需求、`int-` 意图、`cmp-` 竞争、
  `evi-` 证据、`ent-` 实体、`cnt-` 内容、`idx-` 索引、`cit-` 引用、`act-` 行为、`msr-` 测量、`cpl-` 合规。
- 引用：`*Ids` / `refId` 字段填目标条目的文件名（不含 `.json`），断链会在 `/gaps/` 报告。
- 演示数据：`fixture: true`，仅用于跑通链路；真实数据写 `fixture: false` 或不写。
- 字段说明见 `/schema/` 页面或 `src/lib/schemaDocs.ts`；强制校验见 `src/content.config.ts`（zod）。

### 最小示例（一条需求）

```json
{
  "title": "钛合金 Grade 5 CNC 加工供应商（英文采购词）",
  "scenarioIds": ["sce-titanium-overseas-buyer"],
  "keyword": "titanium grade 5 cnc machining supplier",
  "type": "keyword",
  "text": "titanium grade 5 cnc machining supplier",
  "market": "北美",
  "source": "客户提供",
  "volume": 1200,
  "fixture": false
}
```

## 目录结构

```
data/            12 个模块的数据（Git 唯一真相源）
src/content.config.ts   12 个集合的 zod schema
src/lib/modules.ts      模块注册表（名称 / 层级 / 前缀 / 表格列）
src/lib/loader.ts       统一取数入口（新增集合在此加一个 case）
src/lib/chain.ts        链路图谱节点坐标与引用边定义
src/lib/schemaDocs.ts   数据字典字段说明
src/generated/          校验派生产物（已 gitignore，prebuild 自动生成）
scripts/validate.mjs    确定性校验：字段 / 枚举 / 引用 / 六要素 / 断点
```

### 新增一个模块（如果需要扩展）

1. `data/<新模块>/` 建目录，写出第一批 JSON。
2. `src/content.config.ts` 增加 `defineCollection` 并加入 `collections` 导出。
3. `src/lib/loader.ts` 的 `switch` 增加一个 `case`。
4. `src/lib/modules.ts` 增加模块定义；`scripts/validate.mjs` 的 `RULES` 增加校验规则。
5. `src/lib/schemaDocs.ts` 补字段说明。

## 校验规则（确定性，不联网）

1. id 前缀、必填字段、枚举值、数组 / 布尔类型。
2. 跨模块外键完整性：`*Ids`、`refId` 指向的条目必须存在，否则记为「断链」警告。
3. 证据六要素完整率：`source / data / publishedAt / subject / url / conflicts` 平均完整度。
4. 环节断点：需求无意图承接、内容无证据支撑、内容无索引记录、内容无引用记录。
5. 有 error 时阻止构建；warnings 只进入 `/gaps/` 报告。

## 部署（Cloudflare Pages）

纯静态输出（无 adapter）：

- Pages 连接 Git 仓库，构建命令 `npm run build`，输出目录 `dist`。
- 或本地执行 `npx wrangler pages deploy dist`。

> 注意：Astro 6+ 的 `@astrojs/cloudflare` 适配器已不支持 Pages（推荐 Workers）。本项目为纯静态，
> 无需适配器即可部署 Pages；若后续增加写入 API / SSR，需要迁移到 Cloudflare Workers。

## 当前阶段与边界

- 阶段 1（已完成）：只读看板、12 模块、校验、链路图、断点报告、数据字典。
- 阶段 2（未开始）：单模块能力（意图标注工具、证据入库校验、指标打分面板）。
- 阶段 3（未开始）：局部 LLM 辅助（内容生成、事实复核）。
- 阶段 4（未开始）：写入 API / 团队协作 Web 后台。
