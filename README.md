# 出海 B2B 制造企业 · 营销 + 算法 + AI 询盘增长站

面向出海制造企业的 B2B 独立站，核心是 **免费前端 AI 可见度诊断 Demo → 留资 → 高客单全案** 的转化漏斗。

## 技术栈
- Astro 5（静态输出，可直接部署 Cloudflare Pages）
- Preact + `@astrojs/preact`（交互岛，纯前端，零后端大模型成本）
- Tailwind CSS v4（`@tailwindcss/vite`，CSS-first 配置）

## 命令
```bash
npm install
npm run dev      # 本地开发 http://localhost:4321
npm run build    # 静态构建到 dist/
npm run preview  # 预览构建产物
npx astro check  # TypeScript 类型检查
```

## 路由
| 路由 | 说明 |
|---|---|
| `/` | 首屏价值主张 + 迷你诊断器 + 代运营对比表 + 三大闭环 + RFQ 弹窗 |
| `/services/` | 三段式高客单价全案交付拆解 |
| `/algorithms/` | Intent-Filter™ / GEO-Rank™ / Spec-Graph™ 三模型 |
| `/products/` | AI 工具矩阵 + 关键词清洗器 Demo |
| `/tools/` | Demo 1（AI 可见度诊断器）+ Demo 2（关键词清洗器） |
| `/tools/ai-visibility-audit/` | Demo 1 独立页，支持 `?kw=&url=&market=` 带参运行 |
| `/case-studies/` | 实战案例数据矩阵 |
| `/insights/` | 工业出海洞察列表 |

## 待确认配置（集中在 `src/config/site.ts`）
- `brand` / `legalName`：品牌名与公司主体（当前占位 `NEXFORGE INDUSTRIAL`）
- `siteUrl`：正式域名（影响 canonical 与 Organization JSON-LD）
- `contact.*`：邮箱 / 微信 / WhatsApp
- `rfqEndpoint`：表单提交端点，默认 `/api/rfq`（Cloudflare Worker）

## 表单接收
- `src/worker.ts`：Cloudflare Worker 入口，处理 `/api/rfq`，其余请求交由 `ASSETS` 静态资源绑定。
- 设置环境变量 `RFQ_WEBHOOK_URL`（飞书 / 企业微信 / 自建 CRM）即自动转发；未设置时仅打印日志。
- 若使用 PHP 主机：将 `PUBLIC_RFQ_ENDPOINT` 指向 `/submit-rfq.php`。

## 诊断评分逻辑
`src/lib/industrialLexicon.ts` 为纯前端工业语义词库（材质 / 工艺 / 标准 / 公差 / 采购意图 / 零售信号 / 信任证据），
`AiVisibilityScanner` 基于词库命中率 + 稳定散列确定性计算三项指标，同一输入始终得到同一结果。
