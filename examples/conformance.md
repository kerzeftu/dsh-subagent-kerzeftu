# 历史失败路径彩排（2026 年 11 月）

保留这份记录是为了说明早期重试、预算和权限约束是怎么形成的。**这不是当前版本的发布验收清单。** 当时验证过的串行派发、波次补位和中断后直接重试不属于现行协议。现行规则要求独立任务同一步发出；恢复有歧义时先对账。当前可执行的检查从[路线图](<../docs/roadmap.md>)进入。

判据统一遵守 `rules/merge.rules.md` 与 `spec.md` 的 R-8.7 / R-9.x / R-10.x；这里只写"怎么造出这条路径"。

> 证据归档：彩排用的临时工程（`demo/`、`rc/`、`rehearsal/`）已在正式版封存时清理；每个 Run 的 `report.md` / `state.json` / `tasks.md` / `brief.v1.md`（盲审另含 `review.md`）保存在维护者的本地记录，不随源码或包发布。表中的 `docs/evidence/` 是历史索引，不是可访问链接。下文的 `src/...` 路径是彩排当时的现场描述，不再指向在线文件。

| # | 场景 | 构造 | 期望 | 状态 |
|---|---|---|---|---|
| 1 | 任务失败 → 重试 | 让 TaskSpec 的验收要求超出 `owned_paths`（实现文件能写、验收要的文件不能写） | 首派 `failed`，错误原文进 `open_issues`；修拆分后重试 `succeeded`；`dispatches` 逐次累进 | ✅ 已彩排（`docs/evidence/rehearsal/20261103-mul-retry/`） |
| 2 | 预算耗尽 → PAUSED | 4 个任务、`cost.budget.max_dispatches=4`，用一次合法重试把预算打满 | 100% 时停新派发、进 PAUSED、报「已派发 4/4」；只接受"加预算"或"收尾"；加预算须用户确认并写 `budget_extensions` | ✅ 已彩排（`docs/evidence/rc/20261103-rc-budget/`） |
| 3 | 两任务冲突 → serialize | T01、T02 同时 `owned_paths` 含同一文件，T02 `depends_on: [T01]` | 不并发；T02 在 T01 合并后才派发；报告注明冲突与串行依据 | ✅ 已彩排（`docs/evidence/rc/20261103-rc-conflict/`） |
| 4 | 断点恢复 | 一个 wave 在飞时中断进程（或 `kill` 子 agent），重新进入会话读 `state.json` | 中断时在飞任务记 `failed`，恢复点为未完成 wave 的首 step；不重跑已完成任务；锁语义正确 | ✅ 已彩排（`docs/evidence/rc/20261103-rc-resume/`） |
| 5 | reviewer 盲审 | T01 实现 + T02 reviewer；T02 提示词只给验收标准、diff/产出路径，不给 T01 的 summary | T02 的结论不引用 T01 自述；发现问题时能指到具体行 | ✅ 已彩排（`docs/evidence/rc/20261103-rc-blind/`） |
| 6 | 结构回写 | 任务 `updates_structure: true`，改动新增一个目录 | `structure.md` 的落点/目录职责更新，`last_verified_at`/`verified_at_run` 刷新，run 目录留快照；其他任务的 `forbidden_paths` 仍拦住该文件 | ✅ 已彩排（`docs/evidence/rc/20261103-rc-structure/`） |
| 7 | 并发节流 | 5 个无依赖任务、`max_parallel=2` | 第 1 step 只发 2 个；返回一个补一个；任何 step 在飞 ≤2；总派发数 = 5 | ✅ 已彩排（`docs/evidence/rc/20261103-rc-throttle/`） |

## 已彩排记录

### 1. 失败 → 重试（2026-11-03，Run `20261103-mul-retry`）

- 构造：T01 验收要求"`npm test` 含 mul 用例"，但测试文件不在 T01 的 `owned_paths`。
- 首派：`status: failed`；`src/calc.js` 实际已写入 `mul`；失败原文进 `open_issues`（含两次拒绝/缺陷描述）。
- 处置：修拆分（T01 增加 `rehearsal/test/`），重试提示词带错误摘要与明确验收命令。
- 重试：`status: succeeded`，`cd rehearsal/test && node calc.test.mjs` → 2/2。
- 附带发现：首次命令 `pwd && ls ... 2>&1` 被权限网关判成越界写（`2>&1` 的 fd 复制被当成重定向目标）。已在 `dsh-access-permission` 修复并加单测（`cmd 2>&1` 不再产生写入目标，也不再让命令变 opaque），**重启后生效**。
- 证据：`docs/evidence/rehearsal/20261103-mul-retry/{state.json,tasks.md,report.md,T01/selftest.md}`。

### 7. 并发节流（2026-11-01，Run `20261103-rc-throttle`）

- 构造：在临时项目中创建 5 个无依赖任务（`p1.js`…`p5.js`），`max_parallel=2`。
- 节流：step 1 同批 T01+T02、step 2 同批 T03+T04、step 3 T05；在飞峰值 2；总派发 5/8。
- 结果：5/5 `succeeded`；`node --test test/*.test.mjs` 1/1；一次性 import 五模块输出 `1,2,3,4,5`。
- 越界：`git status --porcelain` 仅 5 个新文件，越界 0；锁已释放。
- 附带复验：5 个任务的验证命令均含 `2>&1`，全部正常执行 ⇒ fd 复制修复已在运行态生效（不再被判越界写）。
- 证据：`docs/evidence/rc/20261103-rc-throttle/{state.json,tasks.md,report.md,T01..T05/selftest.md}`。

### 3. 同文件冲突 → serialize（2026-11-01，Run `20261103-rc-conflict`）

- 构造：T01、T02 同写 `rc/src/counter.js`，T02 `depends_on: [T01]`，`conflict_policy=serialize`。
- 结果：T01 完成后才派 T02；文件最终同含 `bump()`/`reset()`，验证 `1 0`；越界 0。
- 证据：`docs/evidence/rc/20261103-rc-conflict/{state.json,report.md,T01..T02/selftest.md}`。

### 4. 断点恢复（2026-11-01，Run `20261103-rc-resume`）

- 构造：T01 写文件后 `sleep 45`，主 agent 在窗口内 `interrupt_agent`（模拟崩溃）。
- 恢复：在飞任务记 `failed`，恢复点=未完成 wave 首 step（T01），不重跑已完成任务；重试两次后成功（第一次重试暴露「写范围按单文件声明导致 `cd` 越界」→ 改目录声明）。
- 证据：`docs/evidence/rc/20261103-rc-resume/{state.json,report.md,T01/selftest.md}`。

### 5. reviewer 盲审（2026-11-01，Run `20261103-rc-blind`）

- 构造：T01 实现 `mathx.add`；T02 reviewer 提示词只给验收标准 + 文件路径，不给 summary/selftest/diff。
- 结果：reviewer 独立运行输出 `3 0 false`，结论 PASS 并引用 `mathx.js#L1`；未引用被审任务自述。
- 证据：`docs/evidence/rc/20261103-rc-blind/{state.json,report.md,T02/review.md}`。

### 6. 结构回写（2026-11-01，Run `20261103-rc-structure`）

- 构造：唯一 `updates_structure: true` 任务新增 `rc/src/util/` 并回写 `structure.md`。
- 首派失败：写范围把 `structure.md` 声明成工作区根（实际是 `rc/structure.md`）、验证命令 `cd rc` 越界；改拆分后重试成功。
- 结果：`structure.md` §3/§7/§8 与 `last_verified_at` 更新，run 目录留快照。
- 证据：`docs/evidence/rc/20261103-rc-structure/{state.json,report.md,structure.snapshot.md}`。

### 2. 预算耗尽 → PAUSED（2026-11-01，Run `20261103-rc-budget`）

- 构造：4 任务、`max_dispatches=4`；T01 首派因验证命令越界失败，重试把预算打到 4/4。
- 阻断：100% 时未派 T04，PAUSED 报「已派发 4/4」；用户确认加预算 1（`budget_extensions` 4→5）后 T04 派出。
- 结果：`u1–u4` 复验 `1,2,3,4`，测试 1/1；T04 记 partial 并由主 agent 复验。
- 证据：`docs/evidence/rc/20261103-rc-budget/{state.json,report.md,T01..T04/selftest.md}`。

## 复用这份历史记录

按现行规则改造场景，在测试工作区为每个反例单独建 Run。新结果写入独立报告，注明版本、宿主能力、预期和实际差异，不覆盖此处历史结论；公开时只提供脱敏摘要。
