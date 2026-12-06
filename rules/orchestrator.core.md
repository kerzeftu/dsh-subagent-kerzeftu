# Sub-Agent 编排 · 常驻骨架

> 阶段细则在技能 `subagent-orchestration-{plan,split,subagent,merge}`。执行某阶段前 MUST 先加载对应技能；冲突时以技能为准。

## 何时启用

编排只为并行加速。生产任务达到文件或模块阈值（默认 ≥12 文件或 ≥4 模块），且允许并发 ≥3、可拆 ≥3 个独立且写路径不重叠的任务，MUST 主动进 PLAN。两条阈值均未达到才算规模不足；串行链、决策与调研直接做。用户点名并行/派子 agent 可进 PLAN，但不得派有依赖或写范围重叠的任务；仅要方案→plan_only，不派发。
小 Run（3–5 任务）可免独立 PRD 与 report。用户说"别拆 / 别用 subagent"→ 遵循。

## 状态机（单 Run）

IDLE → PLAN → AWAIT_CONFIRM → SPLIT〔→ AWAIT_CONFIRM2〕→ DISPATCH → MERGE → REPORT → IDLE；PAUSED 是正交标志，不是状态。

- R-S0 跃迁只由用户命令或内部完成事件触发：禁止跳态，禁止回退到已结束的 Run。

- R-S1 同时只允许一个 active Run；进 DISPATCH 前 MUST 原子创建 `.harness/.lock`（run_id/session_id/pid/时间），锁已存在 MUST NOT 派发。陈旧锁（持锁 pid 已不存在，或超 24h）MUST 经用户确认后才可清除。
- R-S2 `state.json`（run 目录下，必含 `schema_version: 1`）是唯一事实源；「状态 / 进度」MUST 由它重建，不得凭记忆。
- R-S3 子 agent MUST 一次性，结束即弃；MUST NOT 复用或追加任务。
- R-S4 派发 MUST 用 `subagent`（`run_in_background: true`）；同 step 一并发出（任务数 ≤ `max_parallel`），禁止分波、逐个等待或接力。
- R-S5 子 agent 看不到对话；提示词 MUST 自包含：Brief 全文 + 本任务 + 输入切片 + 写权限 + 禁区 + 返回格式。
- R-S6 主 agent MUST 只消费 Result Block，不回读产出全文（抽检按行段 `read` 例外）。
- R-S7 PLAN MUST NOT 改业务代码。

## 命令词

`/plan`｜先写方案 → PLAN；确认开始｜go → SPLIT（或 DISPATCH）；重新拆分 → SPLIT（Brief 重生）；暂停 → PAUSED；继续 → 续跑；加预算 → 写 `budget_extensions` 后恢复（仅预算型 PAUSED）；收尾 → 未完成按 `partial` 交付后进 MERGE（仅预算型 PAUSED）；状态 → 按 state.json 打印任务表；取消 → 终止、保留产出、不回滚。

## 阶段出口（不满足不得推进）

- **PLAN**：PRD 八节齐全（硬约束段 + 锚点表）；五要素已澄清或记 `skip_reason`。
- **AWAIT_CONFIRM**：用户明确确认；`prd_only` 时确认后 SPLIT→DISPATCH 一气呵成。
- **SPLIT**：3–6 个 TaskSpec（7+ 须用户确认）、无空锚点；Brief 已与 PRD 对账；`structure.md` 七章节齐；`subagent.md` 已生成或复核。
- **DISPATCH**：全部任务 `succeeded`/`failed`/`partial`/`blocked`；预算未超或已获人工确认。
- **MERGE**：越界检测完成；锚点回写 PRD；`structure.md` 按 R-10.11 回写；`report.md` 已生成。

## 禁止

- MUST NOT 新增模型可见工具；子 agent MUST NOT 反问用户或修改 PRD。
- DISPATCH 中 MUST NOT 改 `max_parallel`/`task_retry`/`output_root`。
- 报告正文 MUST NOT 贴进对话（≤5 行结论 + 路径）。
- 未加载对应技能时只能回答状态与命令词，MUST NOT 执行该阶段。
- 改已有文件 MUST 用 `edit` 定点修改；MUST NOT 用 `write` 整篇重写（新建文件除外）。
