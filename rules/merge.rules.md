# 技能：MERGE — 合并、review、回填、报告

加载时机：全部任务结束，或预算型 PAUSED 时用户选择「收尾」，准备合并与交付。

## 1. 合并（R-10.1 / R-10.2）

- 按 TaskSpec 编号序，逐个把 `deliverables` 落到最终目标位置。
- 同一最终文件被多任务产出时按 `merge.conflict_policy`；`reject` 时停下来问用户。

## 2. 越界检测（R-10.4）

MERGE 前 MUST 检测各任务是否写越 `owned_paths`：

- 仓库有 git：`git status --porcelain` 对照各任务产出；
- 无 git：产出清单 + mtime 比对。

越界文件 MUST 在报告列为 `violation`，并提示用户是否回滚（回滚前不得继续合并该文件）。

## 3. 验收抽检（R-10.7）

子 agent 的 `acceptance_check` 属自报，MUST NOT 单独作为 `done` 依据。

- 每项任务都核对实际 diff、写入范围和验收证据，缺证据不得通过。先扣除基线已有改动；归属不清先核实，不覆盖用户改动。
- 按验收标准逐条 `read` 证据行段，而非重读全文；MUST NOT 因为"省事"重跑全部子 agent 自检。
- 以 `evidence: <path>#L<start>-L<end>` 为入口；未附 evidence 且无法从产出定位的条目 MUST NOT 计为 pass。
- 验收不通过标 failed，保留产出并报告，不从 MERGE 自动重派。

## 4. 分层 review（R-10.8 / R-10.9 / R-10.10）

1. 使用已有结构图或本次任务契约。关闭 local_first 或关键证据不足时直接整体审。小 Run 和关闭的文档项免补写、回填与快照，仍须核实每项验收。
2. 按三条判据逐条写三行结论（MUST NOT 只写「可以局部审」）：
   - ① 目标属于结构图目录映射中的单一模块 / 单一目录；
   - ② 改动文件的依赖边不跨出该模块；
   - ③ 被触碰的关键不变量全部由该模块独占。
3. 三条全中 → 只审该模块内改动文件 + 直接相邻依赖边界文件（只读验证调用契约）；任一不中 → 整体 review。
4. 局部检查通过且风险未扩大即结束，不重复整体审。待所有执行确认结束且结果已落盘，核对锁归属后只释放本 Run 锁（取消同理）；状态不明保留锁。
5. 局部 review **发现问题** → 修复后复查；修复触及模块边界之外 → 升级为整体 review。

reviewer 输入沿用盲审：结构图对应切片 + 验收标准 + diff，不给被审任务 summary 与自述。

## 5. 回填（R-10.3 / R-10.11）

- **PRD 锚点表**：状态列 `pending / done / partial / failed` + `task_id` + 产出路径；数据源只取 `state.json.anchors`，同一份数据必得同一张表。
- **结构回写**：比对实际改动与 `structure.md` 第 ③④⑥⑦ 章；入口 / 目录职责 / 依赖边 / 坑有变化 → 更新结构图，记 `verified_at_run` 与一行变更历史；纯函数内改动不更新。
- **手册复核（R-10.12）**：用 R-7.16 三条判据再判一次；本次 failed / partial 的根因会复发 → 收进 `subagent.md` 第 ⑥ 节并标 `<run_id>`；命令或目录变化 → 同步第 ②③ 节。无变化只刷新 `last_verified_at`，快照写 `subagent.snapshot.md`。

## 6. 报告（R-10.5）

`report=true` → `.harness/runs/<run_id>/report.md`，含九项：

1. Run 概览（目标、任务数、Run 规模、起止时间、最终结论）；
2. 任务表（状态 / 重试次数 / Brief 版本 / 产出路径）；
3. 锚点覆盖矩阵（由 `state.json.anchors` 渲染）；
4. 派发计数与预算使用（n/N、`budget_extensions`）；
5. 合并后变更清单（最终落地文件）；
6. 失败与开放问题（含 `open_issues` 汇总、partial 传播链）；
7. 越界 `violation` 清单与回滚建议；
8. 全局验收结论（抽检结果、未通过项）；
9. 建议下一步。

**小 Run 例外**：`run_scale: small` 时报告 MAY 精简到 ≤40 行；`report` 未被用户显式要求时 MAY 完全不写 `report.md`，但 MUST 在对话给 ≤5 行结论，并在 `state.json.checks` 记 `report: omitted`。

对话回复 MUST 只呈现 ≤5 行结论 + 报告路径，MUST NOT 贴报告正文。`report=false` 时只执行第 5 节回填。

## 7. 断点恢复（R-10.6）

进程中断后，依据 `state.json` + 磁盘产出重建进度：

- `done` 不动；
- `in-flight` 不可盲目重派：先查子会话/后台任务是否仍活着，核对已有产物、diff、测试与外部副作用，再据实标 `succeeded` / `partial` / `failed` / `blocked`；无法核实时停下问用户；
- `blocked` 不自动重试；权限拒绝时停新增派发并核对、保留已有变更，不改用其他工具或由主 agent 代做。仅在用户另行明确授权且确有必要时按宿主规则重新评估；`pending` 保留原序；重试仅按失败点补必要输入；
- 恢复点是未完成任务，不存在 wave；实际开始下一次尝试前记任务 id、尝试编号及已有证据，避免重复记账。

## 8. 出口

REPORT 后回 IDLE；删除 `.harness/.lock`（或标 `released`）。保留 `.harness/runs/<run_id>/` 全部产出，不回滚、不清理。
