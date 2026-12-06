# 规格 → 规则覆盖矩阵

用途：回答"`spec.md` 里的每条规则，在真正进入模型上下文的 `rules/*.md` 里有没有落点"。
判据是**行为是否存在**，不是 id 字符串是否出现；本表是唯一映射来源，规则正文只引用操作相关编号，不为了对齐而堆 id。

生成方式：`spec.md` 中的 `R-<n>.<m>` 全量枚举（67 条）→ 在 `rules/*.md` 中查编号 → 无编号的逐条人工判定行为落点。

| 判定 | 含义 |
|---|---|
| CITED | 规则正文直接引用了该编号 |
| BEHAVIOR | 未引用编号，但对应行为已在某处写成硬约束；本表给出落点 |
| META | 架构/实现/成本论据类规则，**不应**在技能正文里复述；落点在 `index.js`、包结构或守门脚本 |
| PATCHED | 审计时发现行为缺失，已补进规则（本表记录补丁位置） |

## 汇总

- 总计 67 条：CITED 36（补丁后 R-6.3 纳入编号，计入 CITED）、BEHAVIOR 23、META 6、PATCHED 2（R-3.1、R-3.6）。
- 审计前 32 条无编号，其中仅 3 条真正缺失行为描述——补丁后 R-6.3 获得编号并归入 CITED；剩余 29 条的行为已在其他位置写死，或本身即为元规则。
- 规则正文不做编号回填。编号是规格的索引，正文只写行为；定位某条规则出处，查本表即可。

## 未引用编号的逐条落点

| 规格 | 行为 | 落点 | 判定 |
|---|---|---|---|
| R-1.2 | 一次性实例、结束即弃、禁止复用与 `send_message` 追加 | `rules/orchestrator.core.md` R-S3 | BEHAVIOR |
| R-1.3 | ready > `max_parallel × 2` 可用 `workflow`，契约不变、每 item 计 1 次 | `rules/subagent.template.md` §1 | BEHAVIOR |
| R-1.4 | 子 agent 无对话史；提示词自包含 | `rules/orchestrator.core.md` R-S5 | BEHAVIOR |
| R-3.1 | 禁止跳态、禁止回退到已结束的 Run | `rules/orchestrator.core.md` R-S0 | PATCHED |
| R-3.2 | 命令词表 | `rules/orchestrator.core.md`「命令词」 | BEHAVIOR |
| R-3.3 | "轮" = step（术语定义） | 骨架与模板统一用 `step`；定义本身留在规格 | META |
| R-3.4 | 单 active Run | `rules/orchestrator.core.md` R-S1；`rules/plan.rules.md`「进入条件」 | BEHAVIOR |
| R-3.5 | `state.json` 为唯一事实源 | `rules/orchestrator.core.md` R-S2 | BEHAVIOR |
| R-3.6 | 锁落文件 + 陈旧锁需用户确认 | `rules/orchestrator.core.md` R-S1 | PATCHED |
| R-5.1 | 触发判定（四类任一） | `rules/orchestrator.core.md`「何时启用」 | BEHAVIOR |
| R-5.2 | PRD 八节，缺任一不得进 AWAIT_CONFIRM | `rules/plan.rules.md` §2 | BEHAVIOR |
| R-5.4 | PLAN 禁改业务代码 | `rules/plan.rules.md` §3；`rules/orchestrator.core.md` R-S7 | BEHAVIOR |
| R-6.1 | `prd_only`：确认后 SPLIT→DISPATCH 一气呵成 | `rules/plan.rules.md` §4 | BEHAVIOR |
| R-6.2 | `prd_and_split`：二次确认 | `rules/plan.rules.md` §4；`rules/split.rules.md` §9 | BEHAVIOR |
| R-6.3 | 未确认不得派发 | `rules/split.rules.md` §9 | PATCHED |
| R-6.4 | PAUSED 不接受确认；预算型例外只收「加预算」「收尾」 | `rules/plan.rules.md` §4 末条；`rules/orchestrator.core.md`「命令词」 | BEHAVIOR |
| R-7.7 | Brief 水位线、三条判据、升版、只追加、冲突 PAUSED、超限拆 Run | `rules/split.rules.md` §6 | BEHAVIOR |
| R-7.12 | `structure.md` 落点、run 快照、变更历史、`.gitignore` 幂等 | `rules/split.rules.md` §7 | BEHAVIOR |
| R-7.13 | 与 `AGENTS.md` 分工、不复述、冲突以 AGENTS 为准 | `rules/split.rules.md` §7 末条；`rules/subagent.template.md` §2/§4 | BEHAVIOR |
| R-7.15 | 锚点覆盖矩阵写进 `state.json.anchors`，空锚点挡派发 | `rules/split.rules.md` §8；`rules/orchestrator.core.md` SPLIT 出口 | BEHAVIOR |
| R-8.3 | Brief 全文 + `inputs` 切片注入，受 `max_input_chars` 约束 | `rules/subagent.template.md` §2/§5 | BEHAVIOR |
| R-8.5 | 主 agent 只消费 Result Block，例外仅抽检与 partial 核实 | `rules/orchestrator.core.md` R-S6；`rules/subagent.template.md` §3 | BEHAVIOR |
| R-9.4 | `acceptance` 任一不过 → 按 `failed` 处理 | `rules/subagent.template.md` §6 末条 | BEHAVIOR |
| R-9.5 | `partial` 保留产出，状态与 `open_issues` 进报告 | `rules/subagent.template.md` §6 末条 | BEHAVIOR |
| R-9.6 | `partial` 作输入时标「输入不完整」并记传播链 | `rules/subagent.template.md` §5 | BEHAVIOR |
| R-11.1 | `index.js` 职责边界 | 实现层：`index.js`；升级/回滚约束留在规格 | META |
| R-11.2 | 骨架只放触发/状态机/命令词/出口/禁止 | 实现层：`rules/orchestrator.core.md` 的实际选材 + `scripts/check-rules-size.mjs` 体积守门 | META |
| R-11.3 | 骨架与技能不重复 | 实现层：审阅约定；`test/index.test.mjs` 覆盖骨架体积 | META |
| R-11.4 | 技能名 `subagent-orchestration-<phase>` | 实现层：`index.js`；`test/index.test.mjs` 断言四个技能名 | META |
| R-14.1 | 骨架 ≤1200 token / 技能 ≤2500 token | 守门：`scripts/check-rules-size.mjs`（core 2000 字符 ≈ 1170 token） | META |
| R-14.2 | 小任务不启用插件 | `rules/orchestrator.core.md`「何时启用」末句 | BEHAVIOR |
| R-14.3 | 返工是最大成本；R-7.2「一次调用内完成」是硬约束 | `rules/split.rules.md` §2 第 2 条 | BEHAVIOR |

## 审计时补的补丁

| 补丁 | 文件 | 内容 | 原因 |
|---|---|---|---|
| R-3.1 | `rules/orchestrator.core.md` | 新增 R-S0：不得跳态、不得回退到已结束的 Run | 原文只有状态箭头，没有禁止语 |
| R-3.6 | `rules/orchestrator.core.md` | R-S1 追加陈旧锁判定（pid 不存在或超 24h 须用户确认） | 锁只写了"存在则不许派发"，进程崩溃后会永久卡死 |
| R-6.3 | `rules/split.rules.md` | §9 追加"未收到确认前不得派发" | 出口只写了"等确认"，没有禁止语 |

## 维护约定

1. 新增 `R-x.y` 时，在本表加一行。判定 META 必须写明落点——实现、脚本还是包结构——否则视为未落地。
2. 改规则正文无需回填编号；但若改了行为，须同步本表落点。
3. 本表与 `spec.md` 的编号集合应一致：`grep -o 'R-[0-9]*\.[0-9]*' spec.md | sort -u` 与本表行数相同。
