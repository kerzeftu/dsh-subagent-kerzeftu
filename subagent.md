# 文档重写：版本信息与来源说明

当前版本为 7，最近一次验证时间是 2026-11-26。验证发生在文档维护与源码自检阶段，并非编排 Run。

验证所依据的来源包括：`package.json`、`rules/` 目录、`spec.md` 以及 `test/` 目录。

## 1. 项目与运行环境

- 包管理器：**零依赖**，无需 `npm install`；npm 随 Node 自带即可。（代码事实：package.json 无 dependencies）
- 要求 Node ≥22（`engines.node: ">=22"`），采用 ESM（`"type": "module"`）。
- 安装走 harness 的 `plugin_manager install_bundle`（link 到本目录），不走 npm 发布。（代码事实：README 安装节）

## 2. 命令表（每条自带 cwd）

在**本包根**执行：

```bash
npm run check        # 构建、Node/Python 语法、规则体积与单测；需要 Python 3
npm test             # 构建 + 单测，不替代完整检查
npm run build        # client.js/settings-editor.js → dist/client.js；不要手改产物
node --check index.js
node scripts/check-rules-size.mjs
```

必须用 `npm run check`，别只跑 `npm test`——体积守门和语法检查缺一不可，少了任何一项都可能让坏提交溜进去。

## 3. 项目特有约定

- `spec.md` 是需求事实源；行为变更 MUST 同步更新规则、README、CHANGELOG、`spec.md §15` 及版本号（SemVer）。
- 规则文件 `rules/*.md` 有字符预算（`scripts/check-rules-size.mjs`），新增条款前先确认余量；core 预算 2100。
- 不新增模型可见工具；`/subagent-check` 仅供人类使用，不得作为授权、派发或恢复入口。（代码事实：index.js、host-preflight.js）
- 通用编码规范见 `AGENTS.md`，本手册不再复述。

## 4. 测试要求

- 单测用 `node:test`，入口 `test/*.test.mjs`；按行为找同名测试。宿主探针和 UI 单测不代替真实 DSH 或浏览器验收。
- 新增配置项核对 `DEFAULT_CONFIG`、`Config`、参考 YAML 和验证逻辑，新增边界回归；只有适用时才更新 `RANGES`/`ENUMS`。
- 改规则或 index.js 后 MUST 跑 `npm run check`；规则总量预算 20000 字符。

## 5. 禁区

- `docs/evidence/**` 是历史 Run 证据，只读，不得修改。
- `spec.v0.1`（`docs/spec-v0.1.md`，历史原稿）同样不可改动。
- 不写 `.harness/`（运行产物），也不创建 `node_modules`。
- profile 中的 `package.json` / `cordis.patch.yml` 由 plugin_manager 管理，禁止手动修改。

## 6. 常见坑（每条带来源）

- Node 22 下 `node --test test/`（目录形式）会 `MODULE_NOT_FOUND`，必须用 glob `test/*.test.mjs`。（代码事实：package.json scripts）
- 改插件源码或规则**不会热重载**：`plugin_manager set_plugin` 只重跑 `apply()`，不重新 import；必须重启 DSH。（Run：2026-11-01 探针）
- 仅 `rules/orchestrator.core.md` 由 mtime 缓存热重读；其他技能正文在 `apply()` 时读盘，技能/index.js 改动需重启；client.js 需客户端 bundle 重建/刷新。（代码事实：index.js）
- 子 agent 的 bash 必须 `cd` 到已声明目录；在工作区根跑 `node --version` 也会被判越界写。（Run：20261101-verify-budget T03）
- `2>&1` 在 access 插件 1.1.0 后不再误判为重定向；1.0.x 会。（CHANGELOG 1.1.0）

## 7. 子 agent 纪律

- 修改已有文件用 `edit`；`write` 仅在需要新建文件时使用。
- 写入范围限定为 `owned_paths` 及自身 run 目录，不得触碰其他任务的文件。
- 所有 bash 命令统一以 `cd <已声明目录>` 起始。
- 任务结束时，只输出 YAML Result Block，包含以下字段：task_id / status / deliverables / summary / changed_paths / blocked_reason / open_issues / acceptance_check。
