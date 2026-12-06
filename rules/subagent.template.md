# 技能：SUBAGENT — 派发提示词、角色变体、Result Block

加载时机：首次派发前组装提示词时、任务重试时。

## 1. 调用形态（R-1.1 / R-8.1 / R-8.2）

- 派发时机由主 agent 按 R-5.1 自主判定：生产类任务达到规模阈值**且能并行拆开**才派发，MUST NOT 等用户说"派生 subagent"；用户显式说"别拆 / 别用 subagent"时停。
- 角色是执行形态，不是拆分依据：默认全部 `implementer`；只有需要独立验证或外部检索时才派生其他角色。
- 一次 `subagent` 调用 = 一个任务 = 一个全新实例（`run_in_background: true`）；结束即弃；不要传工具 schema 未声明的参数。
- 同一 step 内对**全部** ready 任务一次性发出（任务数 MUST ≤ `max_parallel`）；MUST NOT 逐个发起，MUST NOT 等前一个返回再发下一个，MUST NOT 分波或补位。任务数超过上限时停下来要求减少任务数或由用户调高 `max_parallel`。
- ready 任务数 > `max_parallel × 2` 或需要脚本化 barrier 时，MAY 整批改用 `workflow`；TaskSpec / Result Block / `owned_paths` 契约不变，`workflow` 内每个 item 各计 1 次派发。
- 每次派发 MUST 累进 `state.json.dispatches`；达到 `warn_ratio` 报一次「已派发 n/N」；达到上限停止新派发、进入 PAUSED 并报账，MUST NOT 自行调高上限。
- `child_model` 非继承时，先检查本会话的 `subagent` 工具 schema 是否真实暴露 provider/model/reasoning_effort 且宿主已授权。支持时把已配置项作为**工具参数**传入并记录请求/实际回执；不支持或拒绝时先停派并告知，待用户选择继承路由或新会话授权；不得把参数写进 prompt 冒充生效，也不得临时修改全局模型偏好。`role_model_map` 是历史兼容字段，不得声称它能覆盖当前工具路由。

## 2. 派发提示词结构（R-7.8，顺序固定）

```
<!-- dsh-access-scope: {"write":["<owned_paths，目录以 / 结尾>",".harness/runs/<run_id>/<task_id>/"]} -->
## 全局（Brief 全文，逐字复用，禁止改写）
<brief.v<n>.md 的内容>

## 本任务
任务：<id>｜锚点：<A1>｜角色：<role>
目标：<goal>
上游结果（只给路径 + ≤200 字摘要 + status）：
- <T00> <status>: <deliverable 路径> — <≤200 字摘要>
输入切片：
- <path>:<start>-<end>
- prd:<A1>
写权限（仅可写这些路径）：
- <owned_paths>
禁区（MUST NOT 写）：
- <forbidden_paths>（必含 structure.md，除非本任务 updates_structure: true）
交付物：
- <deliverables>
技术上下文：<Brief 的栈 / 版本 / 可用命令；不复述 AGENTS.md 已有约定>
操作手册：先 `read` <项目根>/subagent.md（命令、约定、坑、纪律），再动手；读不到则按本提示词继续并记 guide_read: false
```

### 2.1 写权限声明（R-8.8，首行机读契约）

- 派发提示词**第一行** MUST 是 `<!-- dsh-access-scope: {"write":[...]} -->`；`dispatch.declare_scope=false` 时省略（此时子会话用父级权限，无逐任务约束）。
- 条目为**工作区相对路径**；目录 MUST 以 `/` 结尾；集合 MUST 等于 `owned_paths` ∪ `.harness/runs/<run_id>/<task_id>/`，MUST NOT 含 `forbidden_paths`、`structure.md`（除非 `updates_structure: true`）或工作区外路径。
- 只约束**写**：读仍按父级权限。宿主 `dsh-access-permission` 插件解析该行后，越界写直接拒绝，不弹授权框（用户已在拆分时授权过范围）。
- 未安装该插件时，该行只是无害的 HTML 注释，不影响执行；`owned_paths` 仍由 §3 契约约束。
- 任务需要运行命令（测试、构建、脚本）时：要么在 `write` 里声明**项目目录**（如 `demo/`），要么在提示词里要求形如 `cd <已声明目录> && <命令>` 执行——不透明命令按它自己 `cd` 到的目录判定写范围，从工作区根直接运行会被判越界。
- 改已有文件 MUST 用 `edit` 定点修改，MUST NOT 用 `write` 整篇重写（新建文件除外）：整篇重写按输出 token 全额计费，且容易顺手改动任务范围外的内容。
- 本任务的**每条** bash 命令 MUST 以 `cd <已声明目录>` 开头；MUST NOT 在工作区根执行任何命令（含 `node --version`）——不透明命令按 cwd 判写范围，从根执行会被判越界。
- **优先按目录声明**：只声明单个文件时，`cd <该文件所在目录>` 与 `node` 执行的目标目录不在覆盖范围内，会被判越界（实测：声明 `rc/src/slow.js` 导致 `cd rc/src` 被拒；改声明 `rc/src/` 后通过）。单文件任务也应声明其父目录。
- 参数里的 URL（`file:///…`、`https://…`）不会被当作路径，可照常传入。
- reviewer 只写自己的评审目录，researcher 只写 findings 目录，writer 只写文档产出路径——三者都不得把整个仓库写进声明。

## 3. 子 agent 契约（R-8.4，必须写进提示词）

- 无对话权，MUST NOT 反问用户；MUST NOT 写 `owned_paths` 之外的任何文件。
- MUST NOT 修改 PRD、其他任务产出、CONFIG、`structure.md`。
- 遇到超出职责的信息缺口，MUST NOT 自行扩大范围；记入 `open_issues`，按已知信息交付 `partial`。
- 宿主拒绝、撤销或无法取得权限时，立即停止受拒操作，MUST NOT 换工具或命令、重试、自行提权；返回 `blocked`，填 `blocked_reason` 和已有 `changed_paths`。
- 完成后 MUST 只回结构化 Result Block，不写解释性长文：

```yaml
task_id: T01
status: succeeded | failed | partial | blocked
deliverables: [<实际落盘路径>]
summary: <≤150字>
changed_paths: [<实际改动路径>]
blocked_reason: <blocked 时必填，其他状态留空>
open_issues: []
acceptance_check:
  - item: <验收项>
    passed: true
    evidence: <path>#L<start>-L<end>
```

## 4. 角色变体（`role_pool` 内置）

| 角色 | 职责 | 默认交付 | 额外要求 |
|---|---|---|---|
| researcher | 调研、核对事实 | `findings.md`（结论 + 证据） | 每条结论标来源（路径/链接/命令输出）；禁止猜 |
| implementer | 写代码 | 改动文件 + 自测记录 | 遵守 AGENTS.md；不顺手重构无关代码 |
| tester | 验证 | `test-report.md`（命令、输出、通过/失败） | 只报事实，不改实现 |
| reviewer | 审查 | `review.md`（问题 + 行号 + 建议） | 盲审（R-7.10）：不给被审任务 summary / 自述；先读 structure.md，按 R-10.8 分层 |
| writer | 文档、PRD 回填 | 指定文档 | 只改指定文件 |
| custom:<名字> | 由 `role_spec` 定义 | 由 `deliverables` 定义 | 三件套缺一 MUST NOT 派发 |

## 5. 上游注入与盲审（R-7.9 / R-7.10）

- 下游只获得上游 `deliverables` 路径 + ≤200 字摘要 + `status`；MUST NOT 注入产出全文，细节由下游按行段自行 `read`。
- 上游 `status=partial` 时，下游提示词 MUST 标「输入不完整：<缺口>」，并在报告记录该传播链。
- `role=reviewer` 的任务 MUST NOT 注入被审任务的 `summary`、实现者自述或过程说明；只给验收标准、产出路径与 diff。

## 6. 重试（R-9.1 / R-9.2 / R-9.3）

- 超时或崩溃：自动重试 ≤ `task_retry`（默认 2）次；权限不足、模型字段不支持、缺必要信息标 `blocked`，不自动重试，不把它们当暂态故障刷预算。
- 重试提示词 = 原任务 + 上次失败点 + ≤300 字错误摘要；MUST NOT 重发全量 `inputs`。
- 重试仍失败 → 标 `failed`，MUST NOT 阻塞同批其他任务。
- 全部任务结束后：`failed` 数 ≤ `floor(总数 × 0.2)` 且单点可补 → 主 agent MAY 亲自串行补做，报告 MUST 标「主 agent 代执行」。
- `acceptance` 任一未通过 → 按 `failed` 处理；`partial` 保留产出，状态与 `open_issues` 进报告。主 agent 只读 Result Block 与变更清单；异常时按证据路径定点抽检，不灌完整日志。

## 7. 前置检查（R-8.6，全过才发）

1. Brief 存在且通过 R-7.6 自检；
2. `depends_on` 全为空、无依赖等待（R-7.3）；
3. 无 `PAUSED`；
4. 当前 step 可发数量 > 0；
5. 无 `owned_paths` 未决冲突；
6. `structure.md` 存在且七章节齐全；
7. 锚点覆盖矩阵完整（无空锚点）；
8. 派发预算未耗尽，或已获用户书面确认；
9. **子 agent 权限可用**：派发前核实所需权限不超父级。发现宿主拒绝时，将任务记为 `blocked` 并置 `PAUSED`，停止新增派发，核对已有变更并报告。不得自动重派、代做受拒操作或请用户切换权限；仅在用户另行明确授权且确有必要时，按宿主规则重新评估。
10. **写权限声明有效**（R-8.8）：首行 `dsh-access-scope` 存在（或按配置省略），且其 `write` 集合 ⊆ `owned_paths` ∪ 本任务运行目录。
