# subagent.md — dsh-subagent-kerze 子 agent 操作手册

version: 7
last_verified_at: 2026-11-26
verified_at_run: 文档维护与源码自检（非编排 Run）
sources: package.json、rules/、spec.md、test/

## 1. 项目与运行环境

- 包管理器：**无依赖**，不需要 `npm install`；本机 npm 随 Node 提供。（代码事实：package.json 无 dependencies）
- Node ≥22（`engines.node: ">=22"`）；ESM（`"type": "module"`）。
- 安装方式是 harness 的 `plugin_manager install_bundle`（link 到本目录），不是 npm 发布。（代码事实：README 安装节）

## 2. 命令表（每条自带 cwd）

在**本包根**执行：

```bash
npm run check        # 构建、Node/Python 语法、规则体积与单测；需要 Python 3
npm test             # 构建 + 单测，不替代完整检查
npm run build        # client.js/settings-editor.js → dist/client.js；不要手改产物
node --check index.js
node scripts/check-rules-size.mjs
```

MUST 用 `npm run check`，不要只跑 `npm test`——体积守门与语法检查同样会挡住坏提交。

## 3. 项目特有约定

- `spec.md` 是需求事实源；改行为 MUST 同步规则、README、CHANGELOG、`spec.md §15` 与版本号（SemVer）。
- 规则文件 `rules/*.md` 有字符预算（`scripts/check-rules-size.mjs`），新增条款前先看余量；core 预算 2100。
- 不新增模型可见工具；可选 `/subagent-check` 是人类命令，不能当作授权、派发或恢复入口。（代码事实：index.js、host-preflight.js）
- 通用编码规范见 `AGENTS.md`，本手册不复述。

## 4. 测试要求

- 单测用 `node:test`，入口 `test/*.test.mjs`；按行为找同名测试。宿主探针和 UI 单测不代替真实 DSH 或浏览器验收。
- 新增配置项核对 `DEFAULT_CONFIG`、`Config`、参考 YAML 和验证逻辑，新增边界回归；只有适用时才更新 `RANGES`/`ENUMS`。
- 改规则或 index.js 后 MUST 跑 `npm run check`；规则总量预算 20000 字符。

## 5. 禁区

- 不改 `docs/evidence/**`（历史 Run 证据，只读）。
- 不改 `spec.v0.1`（`docs/spec-v0.1.md`，历史原稿）。
- 不写 `.harness/`（运行产物）、不创建 `node_modules`。
- 不手动改 profile 的 `package.json` / `cordis.patch.yml`（由 plugin_manager 管理）。

## 6. 常见坑（每条带来源）

- Node 22 下 `node --test test/`（目录形式）会 `MODULE_NOT_FOUND`，必须用 glob `test/*.test.mjs`。（代码事实：package.json scripts）
- 改插件源码/规则**不会热重载**：`plugin_manager set_plugin` 只重跑 `apply()`，不重新 import；必须重启 DSH。（Run：2026-11-01 探针）
- 仅 `rules/orchestrator.core.md` 由 mtime 缓存热重读；其他技能正文在 `apply()` 时读盘，技能/index.js 改动需重启；client.js 需客户端 bundle 重建/刷新。（代码事实：index.js）
- 子 agent 的 bash 必须 `cd` 到已声明目录；在工作区根跑 `node --version` 也会被判越界写。（Run：20261101-verify-budget T03）
- `2>&1` 在 access 插件 1.1.0 后不再误判为重定向；1.0.x 会。（CHANGELOG 1.1.0）

## 7. 子 agent 纪律

- 用 `edit` 定点修改；`write` 只用于新建文件。
- 只写 `owned_paths` 与自己的 run 目录；不碰其他任务文件。
- 每条 bash 命令以 `cd <已声明目录>` 开头。
- 结束只回 YAML Result Block（task_id / status / deliverables / summary / changed_paths / blocked_reason / open_issues / acceptance_check）。
