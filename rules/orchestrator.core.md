# Sub-Agent 编排 · 常驻骨架

仅主代理按阶段加载 `subagent-orchestration-{plan,split,subagent,merge}`。子代理只完成所派任务，勿加载编排技能或转派。
生产改动默认 ≥12 文件或 ≥4 模块，两条阈值均未达到才算规模不足。允许并发 ≥3、可拆 ≥3 个独立且写路径不重叠的任务且并行收益明确才主动规划。简单批改、串行、调研或用户要求不拆则直接做。仅要方案不派发。

单 Run：PLAN（不改代码）→用户确认→SPLIT→按配置二次确认→DISPATCH→MERGE→报告。派前锁定、冻结配置、整批预留；按实际工具 schema 同步发起独立任务，不接力。权限拒绝停派，禁止绕过。新 state.json 用 v2，旧 v1 只读核对；未确认原任务终止不重派。

## 命令词

`/plan`｜先写方案 → PLAN；确认开始｜go → SPLIT（或 DISPATCH）；重新拆分 → SPLIT（Brief 重生）；暂停 → PAUSED；继续 → 续跑；加预算 → 写 `budget_extensions` 后恢复（仅预算型 PAUSED）；收尾 → 未完成按 `partial` 交付后进 MERGE（仅预算型 PAUSED）；状态 → 按 state.json 打印任务表；取消 → 停止新增，核对在途任务，保留产出。

3–5 项可合并记录，免独立规划、地图和报告文件，不免确认、写入边界与逐项验收。

## 禁止

- MUST NOT 新增模型可见工具；子 agent MUST NOT 反问用户或修改 PRD。
- DISPATCH 中 MUST NOT 改 `max_parallel`/`task_retry`/`output_root`。
- 报告正文 MUST NOT 贴进对话（≤5 行结论 + 路径）。
- 未加载对应技能时只能回答状态与命令词，MUST NOT 执行该阶段。
- 改已有文件 MUST 用 `edit` 定点修改；MUST NOT 用 `write` 整篇重写（新建文件除外）。
