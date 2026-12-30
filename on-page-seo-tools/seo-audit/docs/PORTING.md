# PORTING — 复刻到其它 Astro SSG 项目

> 目标读者：把本工具复制到**另一个 Astro 静态站**（`output: 'static'`）仓库里的人。
> 工具是**自含子项目**（自带 `package.json` / `astro.config.mjs` / `tsconfig.json` / 测试），
> 只有 1 个页面、无数据库、无登录，**不进入宿主生产站、不新增任何宿主 URL**。

---

## 1. 三步复刻

### 第 1 步：复制目录
把整个 `tools/seo-audit/` 复制到目标仓库的同一相对位置（保持 `tools/seo-audit/` 这一层，宿主的排除规则按这个路径写）。
**不要**复制：`node_modules/`、`dist/`、`.astro/`、`*.log`、`.tmp*`、`.env*`。

> 也可以用打好的包：解包后把 `seo-audit/` 放到目标仓库的 `tools/` 下，然后 `npm ci`。

### 第 2 步：宿主的 3 处最小排除

| 文件 | 改动 | 作用 |
|---|---|---|
| 宿主 `tsconfig.json` | `exclude` 增加 `"tools"` | 防止宿主的 `tsc` / `astro check` 扫进工具代码（工具用的是自己的 tsconfig） |
| 宿主 `.gitignore` | 增加 `tools/*/node_modules/`、`tools/*/dist/`、`tools/*/.astro/`、`tools/*/.vite/`、`tools/*/*.log` | 工具产物不入库 |
| 宿主 `data/systems/scope-map.json` | **仅 AstroFlow 需要**：`rules` 增加 `{ "prefix": "tools/", "system": "infra" }` | 让跨系统门禁把 `tools/` 归到 infra（永远允许） |

宿主**不需要**改：`src/**`、`astro.config.mjs`、`package.json`、`scripts/**`。

### 第 3 步：配置被审站点

编辑 `tools/seo-audit/config/sites.ts` 的 `DEFAULT_SITES`（参考中性模板 `config/sites.example.ts`）：
`id / label / domains / baseUrl / distDir / brandTerms`。

或**不改代码**，用环境变量（优先级高于 `sites.ts`）：

```powershell
SEO_AUDIT_SITES='[{"id":"mysite","label":"example.com","domains":["example.com"],"baseUrl":"https://example.com","distDir":"../../dist","brandTerms":["mybrand"]}]'
SEO_AUDIT_DIST_DIR_CNC=/srv/site/dist      # 覆盖单个站点的 distDir
SEO_AUDIT_BASE_URL_CNC=https://cnc.example.com
SEO_AUDIT_DIST_DIR=/srv/site/dist          # 全局 distDir 兜底
```

**`distDir` 规则（重要）**：
- 相对路径按**工具根目录**解析；Astro 默认产物在宿主 repo 根，所以 `tools/seo-audit/` 里写 `../../dist`。
- 目录不存在或页面文件缺失 → **自动降级**为白名单 HTTP 抓取该站 `baseUrl`（不报错退出）。
- 机器访问不到外网时，请把宿主的 `dist/` 同步到工具旁边，或把 `distDir` 指到绝对路径。

---

## 2. 安装与验证（在 `tools/seo-audit/` 内执行）

```powershell
cd tools\seo-audit
npm ci                 # 依赖只装在本子项目内，不进宿主
npm run check:portable # 可移植性自检（禁止宿主引用 / 域名只允许出现在 sites.ts 与测试夹具）
npm run typecheck      # tsc --noEmit
npm test               # vitest run（16 文件 / 91 用例）
npm run build          # astro build（output: 'server'，产物在 ./dist）
npm start              # node ./dist/server/entry.mjs（默认 4321 端口）
npm run dev            # 开发模式（默认 4322 端口）
npm run audit -- --site example --path /materials/grade-5/ --keywords "grade 5 titanium"
```

> 环境要求：**Node ≥ 22.6**（`engines` 已声明）。用到 `node:zlib`（gzip/brotli 本地估算）与原生 `.ts` 运行能力。
> 全部命令在 PowerShell 5.1 下逐行执行（`&&` 不可用，用 `;` 或分行）。

---

## 3. 复刻后的自检清单

- [ ] `npm run check:portable` 退出码 0
- [ ] `npm run typecheck` 退出码 0
- [ ] `npm test` 全绿（注意：`t7-page-source` 在**没有 `../../dist`** 时会自动跳过「本地优先」那一条，属预期降级）
- [ ] `npm run build` 输出 `Complete!`
- [ ] `npm run audit -- --site <你的id> --path <某路径> --keywords "<关键词>"` 能出报告（或给出可读中文错误）
- [ ] `git status --short` 只看到新目录 + 你的 3 处排除改动
- [ ] 宿主 `npm run build`（如 AstroFlow 的 7 步）仍全绿，产物 HTML 数不变

---

## 4. 目录契约（复刻时必须保持）

```
tools/seo-audit/
├── package.json / package-lock.json / astro.config.mjs / tsconfig.json / vitest.config.ts
├── README.md                 使用说明（含 V2 评分口径与校准记录）
├── docs/SPEC.md              规格（v0.1 + 附录 A V2.0 + 附录 B 校准轮）
├── docs/IMPLEMENTATION_PLAN.md  实施计划（阶段 0–4 + 落位决策记录）
├── docs/PORTING.md           本文件（复刻步骤）
├── config/sites.ts           站点白名单（+ distDir / 品牌词 / env 覆盖）
├── config/sites.example.ts   中性站点模板
├── config/seo-rules.ts       7 模块权重 / P0_CAPS / 阈值 / 意图与能力项 / Schema 规则
├── config/keyword-rules.ts   停用词 / 标准号保留 / 语义变体 / 术语白名单 / 密度榜参数
├── lib/audit-engine.ts       纯引擎主入口（auditPage）
├── lib/tokenize.ts           词法层（保留模式 / 停用词 / Intl.Segmenter / 3-gram Dice）
├── lib/doc-model.ts          DOM 抽取（链接 9 分类 / 图片 5 角色 / 体积字节 / 内容单元 / FAQ）
├── lib/scoring.ts            重复检测 + 关键词分析 + 逐项判分 + 模块装配
├── lib/schema-audit.ts       JSON-LD 质量（语法 / 实体关系 / 内容一致 / FAQ 逐条）
├── lib/intent.ts             搜索意图与内容覆盖（规则 + 本地启发式）
├── lib/demand.ts             需求承接 + 内链统计
├── lib/brand.ts              品牌词（按站点隔离 + TTL 缓存）
├── lib/page-source.ts        取页（本地优先 → 白名单 HTTP / SSRF / 10s / 2MB / ≤5 跳）
├── lib/size-profile.ts       体积构成 + gzip/brotli 本地估算 + 建议
├── lib/matrix.ts             多页对比矩阵（14 指标行 + 1 展开行）
├── scripts/audit-cli.ts      CLI
├── scripts/check-portable.mjs 可移植性自检
├── scripts/package.mjs       打包（zip + MANIFEST + sha256）
├── src/pages/index.astro     唯一页面（POST 同页返回）
├── src/components/{ReportView,MatrixView}.astro
├── src/styles/global.css
└── tests/t3…t18              vitest 用例
```

---

## 5. 硬约束（复刻时不要打破）

1. 工具内**禁止** `import` 宿主 `src/**` / `data/**`；禁止使用宿主路径别名（`@/`、`@lib/`、`@config/`）
2. 被审站点清单**只**出现在 `config/sites.ts`（与 `sites.example.ts` / 测试夹具）；其它文件不得写死域名
3. 引擎纯度：`lib/audit-engine.ts` 入参只有 `(html, url, profile, targetKeywords, brandTerms, transfer)`；
   禁止 `process.env` / `fs` / 网络 / `Date.now()` / `Math.random()`（`t8-engine-purity` 会扫源码）
4. 只有 **1 个页面路由**；不得新增 `/api/*`、`/report/[id]`、`/compare/[id]`、`/history`
5. 无 React islands、无持久化（不写 cookie / localStorage / 数据库）
6. 不接入任何模型或收费 API；语义变体靠本地词表、相似度靠字符 3-gram Dice
7. 宿主 `output` 必须保持 `'static'`（工具自己在 `tools/seo-audit/astro.config.mjs` 里用 `'server'`）

---

## 6. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| `npm run audit` 报 `Missing script` | 在仓库根目录跑了；先 `cd tools/seo-audit`（工具自带独立 `package.json`） |
| 页面显示「读取失败 [HTTP_STATUS] 500」 | 站点选错 / 该站没有这个路径；工具只报错不产报告（预期行为） |
| 提示 `HTTP_BLOCKED` | 目标主机解析到内网/回环，被 SSRF 保护拦截；本地构建产物优先请配好 `distDir` |
| `t7-page-source` 有一条被跳过 | 没有 `../../dist` 时「本地优先」用例会自动跳过，属预期降级 |
| Windows 控制台中文乱码 | 只是终端编码，先 `chcp 65001` |
| 首次 `npm ci` 很慢 | Astro/Tailwind 依赖较多；等完成后会生成自己的 `node_modules`（不影响宿主） |

---

## 7. 版本与评分口径

- 工具版本：`package.json` → `2.0.0`；报告内 `scoringVersion: '2.0'`
- **V1 → V2 分数不可直接对比**（模块权重、参考指标、封顶规则均变化）
- 校准记录见 `docs/SPEC.md` 附录 A（V2.0 改造）与附录 B（真实报告校准轮）
