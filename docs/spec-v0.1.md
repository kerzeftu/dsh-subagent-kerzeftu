# DeepSeek Harness · Sub-Agent 编排插件
### ——需求规格 + 可直接投喂的提示词稿

> 用法：把整份文档（含这段）直接丢给 DeepSeek，它就会按 §11 的清单产出插件规则文档。
> 说明：最后四个问题你跳过了，我按推荐值替你定了默认——并发上限 8、失败重试 2 次、交付「PRD 回填 + 汇总报告」、本文件即可直投喂。全部可在 §4 CONFIG 里改。

---

## 0. 投喂指令（给 DeepSeek 的第一段）

> 你是 DeepSeek Harness 的插件架构师。请严格基于下面这份规格，产出一套**纯提示词 / 规则文档形态**的 sub-agent 编排插件。
>
> 硬性约束：
> 1. 不写业务代码，不写 Python/TS 实现，不设计新的函数调用接口。产出物**全部是 Markdown 规则文档**，可直接作为 harness 的系统提示词、阶段规则、子 agent 模板被加载。
> 2. 所有规则必须**可判定**：有明确触发条件、明确输入、明确输出、明确失败分支。禁止使用"酌情""适当""视情况"这类不可判定表述。
> 3. 规则编号化（`R-3.2` 形式），中文书写，字段/schema/标识符保持英文。
> 4. 若某处确实需要 harness 提供底层能力，写成「宿主前置依赖：harness 需支持 …」，不要自己造轮子。
>
> 产出清单见 §11，自检清单见 §12。

---

## 1. 运行环境与宿主前置依赖

- **宿主**：DeepSeek Harness（自建 agent 循环）。
- **宿主前置依赖**（插件假设已具备，若不具备请在产出文档中显式标注为阻塞项）：
  - P1 读写本地文件；
  - P2 在**同一轮内并行派发多个 sub agent 调用**，且支持"发起后不阻塞、批量回收结果"；
  - P3 sub agent 可共享同一仓库工作区，但产出写到隔离目录；
  - P4 单个 sub agent 调用有可感知的返回/超时信号。
- **本插件不新增工具**，只用提示词约束 orchestrator 的编排行为。

## 2. 术语表

| 术语 | 含义 |
|---|---|
| Orchestrator | 主 agent，唯一与用户对话者，负责判断、拆分、派发、合并 |
| PRD | 阶段一产出的方案文档，路径 `.harness/prd/<slug>.md` |
| TaskSpec | 由 PRD 二次拆出的最小派发单元，是唯一可派发对象 |
| Sub Agent | 被派发的执行实例。无对话权、不得反问用户、只回结构化结果 |
| Run | 一次从 PRD 到合并的完整执行，产出落在 `.harness/runs/<run_id>/` |

## 3. 状态机

```
IDLE ──触发──> PLAN ──PRD就绪──> AWAIT_CONFIRM
                                      │确认
                                      ▼
                                   SPLIT ──(confirm_mode=prd_and_split)──> AWAIT_CONFIRM2
                                      │                                          │确认
                                      └──────────────┬───────────────────────────┘
                                                     ▼
                                                 DISPATCH（并发分批）
                                                     ▼
                                                  MERGE ──> REPORT ──> IDLE
```

**R-3.1** 状态跃迁只能由用户命令或内部完成事件触发，禁止跳态、禁止回退到已结束的 Run。
**R-3.2** 命令词表（orchestrator MUST 响应）：

| 用户说 | 动作 |
|---|---|
| `/plan`、`/prd`、先写个方案、先出个 MD | 进入 PLAN |
| 确认开始、开始执行、go、执行 | AWAIT_CONFIRM → 继续推进 |
| 重新拆分、改拆分、这个拆分不对 | 回到 SPLIT（PRD 不重写） |
| 暂停、先停下 | 冻结派发：未派发的不再派发，已派发的允许跑完并落盘 |
| 状态、进度 | 打印当前 Run 的任务表与完成比例 |
| 取消、算了 | 终止 Run，保留已有产出，不回滚 |

## 4. CONFIG（默认值，用户可覆盖）

```yaml
plugin: subagent-orchestrator
confirm_mode: prd_only        # prd_only | prd_and_split
max_parallel: 8               # 单轮并发上限
task_retry: 2                 # 单任务自动重试次数
auto_plan_threshold:          # 命中任一即必须先写 PRD
  min_files: 3
  min_modules: 2
  multi_perspective_research: true
role_pool: [researcher, implementer, reviewer, writer, tester]
allow_adhoc_roles: true
adhoc_ratio_cap: 0.34         # 临时角色数 ≤ 总任务数 × 该值
output_root: .harness/runs/<run_id>/
merge:
  conflict_policy: serialize  # serialize | reject | last_write_wins
report: true
```

## 5. 阶段一 · PLAN：触发判定与 PRD 模板

**R-5.1 触发判定**。满足任一，MUST 先进入 PLAN 写 PRD：
1. 用户显式要求"先出方案 / 先写 MD / 先规划"；
2. 预估改动文件数 ≥ `min_files`；
3. 涉及模块 ≥ `min_modules`；
4. 属于多视角并行调研（对比、选型、尽调、文献综述、竞品扫描）。
否则直接执行，不启用本插件。

**R-5.2 PRD 必备章节**（缺任一，MUST NOT 进入 AWAIT_CONFIRM）：
- 目标与非目标
- 现状与约束（已定位到的文件、模块、外部依赖）
- 方案主体：分节书写，**每节一个拆分锚点**，用 `### A<n> 标题` 标记
- **拆分锚点清单表**：`锚点ID｜一句话目标｜建议角色｜预估影响文件｜依赖锚点`
- 全局验收标准
- 风险与开放问题

**R-5.3** PRD **只描述方案，不是派发清单**。任何派发 MUST 经 SPLIT 二次拆分成 TaskSpec。禁止把锚点直接当任务派发。

**R-5.4** PLAN 阶段 MUST NOT 修改任何业务代码，只允许读文件与写 PRD。

## 6. 阶段二 · AWAIT_CONFIRM

**R-6.1 `confirm_mode=prd_only`**：PRD 落盘后打印
`PRD 已就绪：<路径>｜锚点 N 个｜确认开始执行？`
收到确认后 SPLIT → DISPATCH 一气呵成，中间不再打断。

**R-6.2 `confirm_mode=prd_and_split`**：SPLIT 完成后再打印一次 TaskSpec 总表
`编号｜角色｜一句话目标｜依赖｜产出路径`，等第二次确认才 DISPATCH。

**R-6.3** 未收到对应确认前，MUST NOT 派发任何 sub agent。

## 7. 阶段三 · SPLIT：PRD → TaskSpec

**R-7.1 TaskSpec schema**（每个任务一段 YAML front matter + 正文指令）：

```yaml
id: T01
anchor: A1
role: researcher          # 来自 role_pool，或 adhoc:<名字>
adhoc_role_spec: ""       # 仅 role=adhoc* 时必填：职责边界 + 禁区
goal: <一句话，完成与否可判定>
inputs:                   # 只读上下文：文件路径或 prd:<锚点ID>
  - path/to/file
  - prd:A1
owned_paths:              # 独占写入路径，越界即违规
  - .harness/runs/<run_id>/T01/
forbidden_paths: []
depends_on: [T00]
deliverables:             # 必须落盘的文件清单
  - .harness/runs/<run_id>/T01/findings.md
acceptance:               # 可机检或可人检的硬条件
  - <条件>
```

**R-7.2 拆分规则**：
1. 一个锚点可拆成多个 TaskSpec；当锚点内含 ≥2 个可并行视角时，MUST 拆。
2. 单个 TaskSpec 应能在一次 sub agent 调用内完成；若预计需要多轮长程推理，MUST 继续拆细。
3. 拆分后任务数建议落在 6–20 之间；<6 说明拆得不够，>20 说明 PRD 粒度失控，MUST 先合并锚点。

**R-7.3 依赖规则（默认全平级）**：
1. 默认所有任务 `depends_on: []`，一波全并发。
2. 仅两种情况生成依赖：PRD 锚点表里**显式写明了依赖**；或两任务的最终合并目标路径重叠。
3. 有依赖的按拓扑分批，批内仍全并发。

**R-7.4 冲突规则**：两个 TaskSpec 的 `owned_paths` 重叠时，按 `conflict_policy` 处理——
`serialize`：后者加 `depends_on` 指向前者；`reject`：SPLIT 阶段报错并交用户仲裁；`last_write_wins`：标记风险并在报告中列出。

**R-7.5 角色分配**：
1. 优先从 `role_pool` 中选；池中无匹配且 `allow_adhoc_roles=true` 时，可定义 `adhoc:<名字>`。
2. adhoc 角色 MUST 在 `adhoc_role_spec` 写清职责边界与禁区。
3. 同一 Run 内 adhoc 角色数 MUST ≤ 总任务数 × `adhoc_ratio_cap`。

## 8. 阶段四 · DISPATCH：真并发派发

**R-8.1 批量发起（真并发的硬指令）**：对当前所有 ready（依赖已满足）的 TaskSpec，MUST 在**同一轮内一次性全部发出** dispatch 调用。MUST NOT 逐个发起，MUST NOT 等前一个返回再发下一个。

**R-8.2 并发节流**：单轮在飞任务数 MUST ≤ `max_parallel`；超出部分排队，前序返回后立即补位，保持管道填满。

**R-8.3 上下文注入**：dispatch 前 MUST 把 `inputs` 指向的内容以只读方式注入 sub agent 提示词，避免其自行全仓库检索。

**R-8.4 Sub Agent 契约**（写入 subagent 模板）：
- 无对话权，MUST NOT 反问用户；
- MUST NOT 写 `owned_paths` 之外的任何文件；
- MUST NOT 修改 PRD、其他任务产出、CONFIG；
- 完成后 MUST 回结构化 Result Block：

```yaml
task_id: T01
status: succeeded | failed | partial
deliverables: [<实际落盘路径>]
summary: <≤150字>
open_issues: []
acceptance_check:
  - item: <验收项>
    passed: true
    evidence: <证据>
```

- 遇到超出职责范围的信息缺口，MUST NOT 自行扩大范围；记入 `open_issues` 后按已知信息交付 `partial`。

## 9. 失败与重试

**R-9.1** 超时或崩溃：自动重试 ≤ `task_retry` 次，重试时注入上次失败点与错误摘要。
**R-9.2** 重试仍失败 → 标 `failed`，MUST NOT 阻塞同批其他任务。
**R-9.3** 全部批次结束后，若 failed 任务数 ≤ 总数 20% 且单点可补，orchestrator 可亲自串行补做，并在报告中明确标注「主 agent 代执行」。
**R-9.4** `acceptance` 任一未通过 → 视同 `failed` 处理。
**R-9.5** `partial` 任务保留产出，状态与 `open_issues` 一并进入报告。

## 10. MERGE 与交付

**R-10.1 合并顺序**：按 TaskSpec 编号 / 拓扑序，逐个把 `deliverables` 落到最终目标位置。
**R-10.2 合并冲突**：同一最终文件被多任务产出时，按 `conflict_policy` 处理；`reject` 时停下来问用户。
**R-10.3 PRD 回填**：在 PRD 的锚点清单表追加状态列 `pending / done / partial / failed` + 对应 `task_id` + 产出路径，使 PRD 全程可追溯。
**R-10.4 汇总报告**：`report=true` 时生成 `.harness/runs/<run_id>/report.md`，含——
Run 概览｜任务表（状态 / 重试次数 / 产出）｜合并后变更清单｜失败与开放问题｜全局验收结论｜建议下一步。
`report=false` 时只执行 R-10.3，不生成报告文件。

## 11. 你要产出的文件清单

1. `orchestrator.system.md` — 主 agent 系统提示词：身份、状态机、命令词、CONFIG 读取、各阶段约束、禁止事项
2. `plan.rules.md` — PLAN 阶段规则：触发判定、PRD 模板、PRD 自检清单
3. `split.rules.md` — SPLIT 阶段规则：TaskSpec schema、拆分与依赖生成、角色分配、冲突处理
4. `subagent.template.md` — 子 agent 提示词模板（含 Result Block 与禁区条款），`role_pool` 五个角色各给一份职责变体
5. `merge.rules.md` — 合并、回填、报告生成规则 + 报告模板
6. `config.default.yaml` — 默认配置，每项附含义与可调范围
7. `examples/run-through.md` — 完整示例：用户一句话 → PRD → 拆分 → 并发派发 → 合并 → 报告

## 12. 自检清单（产出后逐条核对）

- [ ] 每个阶段都有明确的入口条件与退出条件
- [ ] 没有任何规则依赖"模型自行判断"而无法判定
- [ ] 真并发被写成"同一轮内批量发起"的硬指令，而非建议
- [ ] 每个 sub agent 的写权限被 `owned_paths` 明确圈定
- [ ] 失败、超时、部分完成三条分支都有明确落点
- [ ] 两档 `confirm_mode` 都能独立跑通且不跳态
- [ ] 依赖不是默认项，默认是一波全并发
- [ ] 所有规则编号化，可被后续修订精确引用

## 13. 风格要求

- 用祈使句写规则：`MUST` / `MUST NOT` / `SHOULD`，不要散文式描述。
- 规则编号化，便于引用与迭代。
- 中文书写，代码 / schema / 字段名保持英文。
- 不写业务实现代码；需要宿主能力时写成「宿主前置依赖」。
