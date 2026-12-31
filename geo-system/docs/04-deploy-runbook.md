---
title: 部署手册（Cloudflare Pages）
description: geo-system 线上部署的唯一标准流程：本地构建 → wrangler 直传 → 线上核验；含授权、CDN 缓存与故障排查。
order: 4
audience: 开发者 / 运维 / AI 编程助手
---

# 部署手册（Cloudflare Pages Runbook）

> 线上域名：https://geo-system.pages.dev
> Pages 项目名：`geo-system`（**Direct Upload，无 Git 连接**；GitHub push 不会触发部署）

## 0. 关键事实（先读这一节）

- `geo-system/` 位于 `ai-b2b` 仓库目录下，但**不是独立 Git 仓库**（无 `geo-system/.git`），也**没有走 GitHub 自动构建**。
- Cloudflare 侧 `geo-system` 项目显示「无 Git 连接」，只能**本地直传**（Direct Upload）。
- 绑定 Git 的是 `ai-b2b` Worker（`ai-b2b.swhmsoft.workers.dev`），它构建的是仓库根目录站点，与本项目无关。
- 因此：**push ≠ 上线**。上线只认下面第 1 步。

## 1. 标准部署流程（已验证可用）

```powershell
cd C:\Users\User\Desktop\Myproject\ai-b2b\geo-system
npm run build
..\node_modules\.bin\wrangler.cmd pages deploy dist --project-name=geo-system --branch=main --commit-dirty=true
```

等价写法：`npm run deploy`（= `npm run build` + `npx wrangler pages deploy`）。

终端输出可能被吞掉时，用后台执行 + 日志落盘（实测可靠）：

```powershell
$a = '/c cd /d C:\Users\User\Desktop\Myproject\ai-b2b\geo-system && (npm run build > deploy_build.log 2>&1 && ..\node_modules\.bin\wrangler.cmd pages deploy dist --project-name=geo-system --branch=main --commit-dirty=true > deploy_pub.log 2>&1 && echo DONE > _deploy_done.txt || echo FAIL > _deploy_done.txt)'; Start-Process -FilePath 'cmd.exe' -ArgumentList $a -WindowStyle Hidden
Start-Sleep -Seconds 45
Get-Content .\deploy_build.log -Tail 20
Get-Content .\deploy_pub.log
Get-Content .\_deploy_done.txt   # DONE = 成功，FAIL = 失败
```

完成后删除临时文件：`deploy_build.log`、`deploy_pub.log`、`_deploy_done.txt`、`_probe.txt`。

## 2. 授权

- 使用根仓库已安装的 CLI：`ai-b2b\node_modules\.bin\wrangler.cmd`（wrangler v4），无需 `npx` 下载。
- 报未登录时二选一：
  - `npx wrangler login`（浏览器授权一次，之后复用会话）
  - 设置 `CLOUDFLARE_API_TOKEN`（权限：Account → Cloudflare Pages → Edit）与 `CLOUDFLARE_ACCOUNT_ID`
- **不要**因为"本机找不到凭据文件"就断言无法部署：先实际执行第 1 步，以 wrangler 的真实输出为准。

## 3. 线上核验

- 主域名：https://geo-system.pages.dev/
- 预览链接：见 `deploy_pub.log` 中 wrangler 输出的 `https://<hash>.geo-system.pages.dev`。
- CDN 缓存：部署成功后首次抓取可能仍是旧版，加 `?v=2`（递增）或强刷后再判定，避免误判为"没生效"。

## 4. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| push 之后线上不更新 | Pages 项目无 Git 连接 | 必须本地执行第 1 步直传 |
| 部署成功但页面还是旧版 | CDN 缓存 | 加 `?v=n` 或强刷再核验 |
| wrangler 报未认证 / 401 | 会话过期或无 token | `npx wrangler login` 或设置 token 后重试 |
| 上传文件数异常少 | 构建产物不完整 | 看 `deploy_build.log`，确认 `astro build` 完成且 `dist/` 完整 |
| `npm run build` 失败 | `prebuild` 校验未通过 | 按 `[validate]` 报错修正 `data/*.json` |

## 5. Git 同步（与上线无关）

代码仍在 `ai-b2b` 仓库提交推送：

```powershell
cd C:\Users\User\Desktop\Myproject\ai-b2b
git add -A
git commit -m "feat(geo-system): ..."
git push origin main
```

但推送**不会**更新 `geo-system.pages.dev`；改完代码要上线，仍需回到第 1 步。

## 6. Query Fan-Out 的模型环境变量（Pages Secret）

`/on-page-seo-tools/` 的动态查询扇出在 **Pages Function**（`functions/on-page-seo-tools/`）里执行，
模型密钥**只从服务端环境变量读取**，不会下发到浏览器，也不出现在构建产物里。

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `AI_API_KEY` | 是 | — | 模型服务密钥；未设置时页面明确标注「AI 语义扇出未执行」，不生成任何伪造结论 |
| `AI_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI 兼容端点根地址（请求路径固定为 `/chat/completions`） |
| `AI_MODEL` | 否 | `gpt-4o-mini` | 模型 ID |
| `AI_TIMEOUT_MS` | 否 | `25000` | 单次调用超时（3s–120s） |
| `AI_MAX_OUTPUT_TOKENS` | 否 | `3000` | 单次输出上限（请求侧还会被各阶段上限再夹一次） |
| `AI_REASONING_EFFORT` | 否 | 空 | 推理型模型可设 `low`/`medium`/`high`；不设则不下发该参数 |
| `AI_FANOUT_BUDGET_MS` | 否 | `90000` | 单次体检内扇出总时长预算（10s–240s），耗尽即熔断并标注未完成 |

设置方式（Direct Upload 项目用 Pages secret，**不要**写进仓库或 `wrangler.toml`）：

```powershell
cd C:\Users\User\Desktop\Myproject\ai-b2b\geo-system
..\node_modules\.bin\wrangler.cmd pages secret put AI_API_KEY --project-name=geo-system
..\node_modules\.bin\wrangler.cmd pages secret put AI_BASE_URL --project-name=geo-system
..\node_modules\.bin\wrangler.cmd pages secret put AI_MODEL --project-name=geo-system
..\node_modules\.bin\wrangler.cmd pages secret put AI_REASONING_EFFORT --project-name=geo-system
```

核验：部署后打开 `https://geo-system.pages.dev/on-page-seo-tools/`，
提交表单后报告页的「查询扇出」区块应显示 `模型：<model> @ <host>` 与 `有效查询 N 条`；
若显示「未配置（AI 未执行）」，说明 secret 未生效（secret 改动需重新部署或等生效）。

本地自测（不进构建、不落库）：

```powershell
cd C:\Users\User\Desktop\Myproject\ai-b2b\geo-system
node scripts/fanout-selftest.ts --live   # 真实模型；结果写入 scripts/fanout-selftest-result.json
```

