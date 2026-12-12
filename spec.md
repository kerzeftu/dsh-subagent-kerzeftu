# DeepSeek Harness · Sub-Agent 编排插件 `dsh-subagent-kerze`
### 需求规格 v0.18.0-alpha（对应 1.8.0-alpha.2）

**现行约束优先于下文旧版条款与示例。** 仅在并行收益明确、同批可容纳独立任务且用户确认后派发。默认并发与派发预算各 8、重试上限 0、Brief 600 字。小 Run 可合并记录。仅按实际 schema 调用：旧 Job 凭 Job ID 回收，Activation 凭名称或 ID 等完成通知，不强传旧参数。取消先停新增，不承诺中断。按基线核对每项验收，低风险局部审通过不重复全审。

> v0.2 相对 v0.1 的改动：插件物理形态、宿主工具真实映射、全局要求 brief（含水位线增量）、输入切片、结果块只读、成本控制。v0.3–v0.8 依次补充结构地图、生态协同、澄清门 / 角色映射 / 覆盖矩阵、派发预算、逐任务写权限声明。v0.9 补写权限声明在实测中暴露的两条使用约定。v0.10 硬化发布物与彩排证据。v0.11 把触发策略改为「生产类主动、决策类灵活」。
> v0.14 增加「轻量默认」：5 文件以上才编排、小 Run 省 PRD/report、预算默认 6。v0.15 增加设置页（Config schema + client 半边）与子 agent 会话自动清理；v0.15.1 把设置页提升为一级选项卡（`settings.section`），与插件行配置并存。v0.16 把触发目的收敛为「只为并行加速」：阈值 12 文件 / 4 模块、必须能拆出 ≥3 个互不依赖任务，角色回到执行形态（默认 implementer）。v0.16.1 进一步拆掉接力：任务全平级无依赖、单波发出、reviewer 不得接 implementer。逐条变更见 §15 修订记录；[v0.1 原稿](<docs/spec-v0.1.md>)仅供历史比对。

---

## 0. 本规格的地位与硬性约束

本规格定义现有的**规则型**编排协议及可安装的 DSH 插件包（bundle）。alpha.11 新增可选人类命令 `/subagent-check`，仅查询当前会话的原生沙箱模式——不推定路径授权，不请求授权，也不接管任务。宿主自动派发与恢复因缺少接管和委派契约，目前未启用。

- 包名 / 插件 id：`dsh-subagent-kerze`（`dsh-subagent` 已被官方包占用，不得复用）。
- 规则以 Markdown 存放于包内，运行时直接读取；`.md` 是**唯一事实源**，不生成构建期副本。
- 插件安装后，对当前 profile 的**全部会话**生效；影响面见 §14 成本控制。

**硬性约束：**

1. **不新增任何模型可见工具**，不设计新的函数调用接口。
2. **不新增模型可见工具**。`index.js` 承担配置、注册与会话清理，`client.js` 承担设置页；阶段编排仍在规则中。该条取代早期「只允许一处代码」的过时限制，见 §15 v0.17 补充。
3. 所有规则必须**可判定**：明确触发条件、输入、输出、失败分支。禁止"酌情""适当""视情况"这类不可判定表述。
4. 规则编号化（`R-3.2` 形式），中文书写，字段 / schema / 标识符保持英文。
5. 需要宿主能力处写成「宿主前置依赖」，不自造轮子。

---

## 1. 宿主环境与宿主前置依赖（DSH 实况）

**宿主**：DeepSeek Harness（Cordis 插件体系，profile 装配）。

| 编号 | 前置依赖 | 现状 | 承载 |
|---|---|---|---|
| P1 | 读写本地文件 | 满足 | `read` / `write` / `edit` / `bash`，受 fs-sandbox 约束 |
| P2 | 同一轮内并行派发多个 sub agent，发起后不阻塞、批量回收 | 满足 | `subagent`（默认后台，立即返回 agent id）、`list_agents`、`job_output`（可 `wait`）、`send_message`、`interrupt_agent`；大扇出可用 `workflow`（`parallel` / `pipeline`） |
| P3 | 子 agent 共享工作区，产出写隔离目录 | 满足 | 子 agent 继承会话 cwd；产出落 `.harness/runs/<run_id>/<task_id>/` |
| P4 | 单次子 agent 调用有可感知的返回 / 超时信号 | 满足 | 子 agent 结束事件 + 工具超时策略 |

**结论：无阻塞项。**

**工具形态已核实**（`@deepseek-ai/dsh-subagent` seam + `@deepseek-ai/dsh-tool-subagent`）：委派工具的 `backgroundMode` 默认 `one-shot`，可配 `continuable`。一次性子级以单个结果结算，**不受 `maxActiveSubagents` 名额限制**。`maxDepth` 默认 `1`，即只允许直接子级，子 agent 不能再往下派发。`maxActiveSubagents` 默认 `8`，仅约束可续接子级；容量耗尽时报 `ACTIVATION_LIMIT_REACHED`，不排队等待。每次请求可通过 `agentOptions` 覆盖 provider、model、推理强度、输出 token 上限，前提是提供方声明了对应能力。

**R-1.1** 派发 MUST 使用 `subagent` 工具，并显式声明 `backgroundMode: one-shot`（默认值即 `one-shot`，仍须显式写出以防默认值漂移）和 `run_in_background: true`。同一 step 内分批发出的调用 MUST 一并回收，走 `list_agents` 轮询 + `job_output` 取值。

**R-1.2 一次性上下文**：每次派发 MUST 创建全新的子 agent 实例，用完即弃。不得将同一子 agent 复用于第二个任务，也不得对已结束的子 agent 通过 `send_message` 追加任务。以 one-shot 形态派发时，编排不占用 `maxActiveSubagents` 名额，避免与其它会话争抢容量。

**R-1.3** 当 ready 任务数 > `max_parallel × 2`，或需要脚本化编排（多阶段 barrier）时，允许整批改用 `workflow` 派发。此时 TaskSpec schema、Result Block、`owned_paths` 契约不变。

**R-1.4** 子 agent MUST NOT 看到主 agent 的对话历史。其全部上下文 = 派发提示词 + 它自己读取的文件。因此派发提示词 MUST 自包含（见 R-8.3）。

---

## 2. 术语表

| 术语 | 含义 |
|---|---|
| Orchestrator | 主 agent，唯一与用户对话者，负责判断、拆分、派发、合并 |
| PRD | 阶段一产出的方案文档，路径 `.harness/prd/<slug>.md` |
| 锚点 | PRD 中用 `### A<n> 标题` 标记的最小方案单元；TaskSpec 必须挂到锚点上 |
| Brief | 全局要求摘要，`.harness/runs/<run_id>/brief/brief.v<n>.md`；逐字注入每个派发提示词 |
| 水位线 | Brief 已覆盖到的对话位置，`summarized_through: <用户第 N 条消息>`；按用户消息序号计，不按 step |
| TaskSpec | 由 PRD 二次拆出的最小派发单元，是唯一可派发对象 |
| Sub Agent | 被派发的执行实例。无对话权、不得反问用户、只回结构化结果 |
| Result Block | 子 agent 的固定返回结构（见 R-8.4） |
| step | 一次 assistant 调用及其发起的全部并行工具调用；所有并发上限以 step 为单位 |
| wave（波） | 一次 DISPATCH 发出的任务批次；受 `max_parallel` 截断，可跨 step |
| Run | 一次从 PRD 到合并的完整执行，产出落 `.harness/runs/<run_id>/` |
| structure.md | 项目结构地图（入口 / 目录职责 / 依赖方向 / 不变量 / 坑），review 的第一入口 |
| 局部 review | 只审改动所处模块及其直接边界，前提见 R-10.9 三条判据 |

---

## 3. 状态机

```
IDLE ──触发──> PLAN ──PRD就绪──> AWAIT_CONFIRM
                                     │确认
                                     ▼
                                  SPLIT ──(confirm_mode=prd_and_split)──> AWAIT_CONFIRM2
                                     │                                          │确认
                                     └──────────────┬───────────────────────────┘
                                                    ▼
                                                DISPATCH（按 wave 并发）
                                                    ▼
                                                 MERGE ──> REPORT ──> IDLE
```

`PAUSED` 是与主线正交的运行标志，并非独立状态。

**R-3.1** 状态跃迁只能由用户命令或内部完成事件触发，禁止跳态，禁止回退到已结束的 Run。

**R-3.2** 命令词表（orchestrator MUST 响应）：

| 用户说 | 动作 |
|---|---|
| `/plan`、`/prd`、先写个方案、先出个 MD | IDLE → PLAN |
| 确认开始、开始执行、go、执行 | AWAIT_CONFIRM → SPLIT；AWAIT_CONFIRM2 → DISPATCH |
| 重新拆分、改拆分、这个拆分不对 | 回 SPLIT（PRD 不重写，Brief 作废重生成） |
| 暂停、先停下 | 置 `PAUSED=true`：未派发的不再派发，已派发的跑完落盘 |
| 继续、恢复 | `PAUSED=false`，从 DISPATCH 续跑 |
| 加预算、继续（预算耗尽时） | 仅当 `PAUSED` 由预算耗尽触发：写 `budget_extensions` 后 `PAUSED=false`，恢复派发（R-8.7） |
| 收尾、就这样 | 预算耗尽需止损时：未完成任务按 `partial` 交付，直接进 MERGE（R-8.7） |
| 状态、进度 | 打印当前 Run 的任务表与完成比例（由 state.json 重建） |
| 取消、算了 | 终止 Run，保留已有产出，不回滚，写 `run.cancelled` |

**R-3.3** **"轮"的定义**：一个 step。并发上限、补位、批量发起均以 step 为单位计算；禁止使用"多轮对话"这类歧义表述。

**R-3.4** 同一时刻 MUST 只有一个 active Run。已有 active Run 时收到新 Run 请求，MUST 提示用户先取消或等待，MUST NOT 并行开两个 Run。

**R-3.5** `state.json` 是 Run 状态的唯一事实源；任何"状态/进度"回答 MUST 从它重建，不得凭记忆作答。

路径 `.harness/runs/<run_id>/state.json`。必含 `schema_version`（当前 `1`）、`run_id`、`phase`、`budget`、`dispatches`、`tasks`、`anchors`、`pauses`、`budget_extensions`、`checks`。读取方在 `schema_version` 高于自身支持版本时 MUST 停在 PAUSED 并报告，MUST NOT 猜测字段语义；低于当前版本时按缺失字段补默认值继续。

**R-3.6 Run 锁**：R-3.4 的单 active Run 由**文件锁**保证——进入 DISPATCH 前 MUST 原子创建 `.harness/.lock`（内容含 `run_id` / `session_id` / `pid` / 创建时间）。锁已存在时 MUST NOT 派发，MUST 报出持锁 Run。锁陈旧（持锁进程已不存在，或超过 24h 且用户确认）才允许清除。

---

## 4. CONFIG（默认值，用户可覆盖）

```yaml
plugin: dsh-subagent-kerze
confirm_mode: prd_only          # prd_only | prd_and_split
max_parallel: 8                 # 单 step 在飞任务上限
task_retry: 2                   # 单任务自动重试次数
auto_plan_threshold:            # 命中任一即必须先写 PRD
  min_files: 12
  min_modules: 4
  multi_perspective_research: false
clarify:                         # PLAN 前的前置澄清
  enabled: true
  max_questions: 3               # 只问缺项，硬上限 3
  skip_when_complete: true       # 五要素齐全则 MUST NOT 问
role_pool: [researcher, implementer, reviewer, writer, tester]  # 推荐目录，非白名单
allow_custom_roles: true        # 允许主 agent 自由派生角色
role_model_map:                 # 角色 → 推理档 / 输出上限（默认值见 config.default.yaml）
  enabled: true
  model: {}                     # 默认不指定模型，只调推理档
  researcher:  { reasoning: high }
  implementer: { reasoning: medium, max_output_tokens: 4000 }
  tester:      { reasoning: low, max_output_tokens: 2000 }
  reviewer:    { reasoning: high }
  writer:      { reasoning: low, max_output_tokens: 2000 }
output_root: .harness/runs/<run_id>/
merge:
  conflict_policy: serialize    # serialize | reject | last_write_wins
report: true
brief:
  enabled: true
  max_chars: 1200               # 超限 → 走 R-7.7 的拆 Run 分支
  increment: true               # 水位线增量模式
dispatch:
  one_shot: true                # 每次派发新实例，结束即弃
  inject_slices: true           # inputs 支持 path:start-end 切片
  max_input_chars: 8000         # 单任务注入上限
result_block:
  read_only: true               # 主 agent 只读结果块，不回读全文
structure:
  enabled: true
  path: structure.md            # 相对项目根；历史快照见 R-7.12
  max_lines: 150                # 超限说明写成了说明书，不再是地图
subagent_guide:                 # 子 agent 的常驻操作手册（R-7.16）
  enabled: true
  path: subagent.md             # 相对项目根，与 structure.md 同目录
  max_lines: 120
  auto_create: true             # 不存在则首次派发前自动生成
  gitignore: true               # 机器维护文件：幂等写入 .gitignore
review:
  local_first: true             # 先局部、无问题才整体（R-10.8）
coverage:
  required: true                # SPLIT 出口必交锚点覆盖矩阵（R-7.15）
cost:
  budget:
    max_dispatches: 6           # 单 Run 派发上限（含重试/补位）；0 = 关闭预算
    warn_ratio: 0.8             # 到 80% 提醒；超限必须人工确认
subagent_cleanup:               # 历史配置兼容；自动清理已停用
  enabled: false
  retention_hours: 24
  max_sessions: 200
```

**配置读取顺序**（后者覆盖前者，v0.10 按实现修正）：

1. 代码内 `DEFAULT_CONFIG`（与 `config.default.yaml` 同值，后者是给人读的规范）；
2. profile `cordis.patch.yml` 中本插件行的 `config:`——唯一机械生效的覆盖入口；
3. 用户在对话中的显式指定（模型按 R-4.x 临时遵守，不写盘）。

`config.default.yaml` 本身不被运行时读取，只用于阅读与对照。`.harness/config.yaml` 的读取**尚未实现**（实现放在 P2：`apply` 时无法可靠拿到会话工作区，宿主的 cwd 不等于各会话 cwd；若做，须按会话 cwd 惰性加载并明确多项目语义）。

**设置页（v0.15）**：插件导出 `Config`（全字段 `.volatile()`），并注册两个挂载点：一级设置页 `settings.section`（id `subagent-orchestration`，位置在「设置 → Sub-agent 编排」，与通用/模型/插件平级）与 `plugins.row.config` 行页（「设置 → 插件 → dsh-subagent-kerze → 行 subagent-orchestration → 配置」）。保存通过 `form.mutate` 写回第 2 层的行 `config:`，即时生效；第 2 层的语义不变。客户端依赖的 schemastery/cosmokit 以 MIT 副本打进包内，保证链接安装也能解析。

**子 agent 会话回收**：默认关闭且当前版本不运行清理，即使历史配置设为开启。必须先验证宿主能原子协调会话删除和恢复才可恢复此能力；不以直接删除文件作为回退。

**配置变更边界**：DISPATCH 进行中 MUST NOT 修改 `max_parallel` / `task_retry` / `output_root`；允许修改 `report`、`merge.conflict_policy`（须先停下当前 wave）、`role_model_map`（只影响新派发，R-7.14）、`cost.budget.max_dispatches`（只能经 R-8.7 的人工确认上调）。

---

## 5. 阶段一 · PLAN：触发判定与 PRD 模板

**R-5.0 前置澄清**（`clarify.enabled=true`）：

1. 动笔写 PRD 前 MUST 逐项核对五要素：① 目标 ② 范围边界（改哪 / 不改哪）③ 验收口径 ④ 技术栈与依赖约束 ⑤ 优先级。
2. 五项缺任一 → MUST 先问，题数 ≤ `clarify.max_questions`；每题给 2–4 个候选 + "其他"，MUST NOT 一次抛一长串问题。
3. 五项齐全 → MUST NOT 问（`clarify.skip_when_complete`），直接进 R-5.1。
4. 答案 MUST 写入 PRD「已澄清」节；其中改变派发契约的条目 MUST 按 R-7.6 的固定字段落入 Brief（硬约束 / 验收标准 / 技术上下文），标注 `clarify#<n>`。
5. 用户明确说"别问了直接干" → 跳过并记 `skip_reason`，未澄清项 MUST 列进报告。

**R-5.1 触发判定（只为并行加速，不等待用户口令）**。编排的收益来自并行；角色多样性不是触发理由，MUST NOT 以"多职能"或"用户没点名"作为启用依据。

命中下列任一 MUST 主动进入 PLAN：

1. **生产类任务**（实现功能、修缺陷、重构、补测试、写文档、迁移升级）预估改动 ≥ `min_files`（默认 12）文件，或涉及 ≥ `min_modules`（默认 4）模块，**且**能拆出 ≥3 个互不依赖、写入路径不重叠的任务（并行收益成立，且 `max_parallel` ≥ 3）；
2. 用户显式要求"并行做 / 派子 agent / 先出方案 / 先写 MD / 先规划"。

默认主动触发用例（假设是生产任务、有至少 3 个独立且写路径不重叠的任务）：10 文件/4 模块和 12 文件/2 模块通过，11 文件/3 模块不通过。若不满足独立任务条件，规模达标仍不派发。

MUST 直接执行、不主动启用：同时低于配置的文件和模块阈值；任务本质串行（后任务需要前任务产出）；决策、调研、单点重构、只读分析。需要并行取证时由用户点名，或主 agent 判断确需且可并行，最多 2 个只读 `researcher`，仍按并行加速而非多职能处理。

**小 Run（见 R-7.2）**：12+ 文件但只能拆成 3–5 块时使用，只保留 brief + state，可免独立 PRD 与 report。

用户显式说"别拆 / 不要用 subagent / 我自己来"→ MUST 遵循，不进入编排；该轮按普通执行继续。

**R-5.2 PRD 必备章节**（缺任一，MUST NOT 进入 AWAIT_CONFIRM）：

- 目标与非目标
- 现状与约束（已定位到的文件、模块、外部依赖）
- **硬约束段**：逐条列出，每条标来源（`用户原话` / `PRD §x` / `代码事实:<path>:<line>`）
- **已澄清**：R-5.0 的问答结论，逐条标 `clarify#<n>`；未启用澄清时省略此节
- 方案主体：分节书写，**每节一个拆分锚点**，用 `### A<n> 标题` 标记
- **拆分锚点清单表**：`锚点ID｜一句话目标｜建议角色｜预估影响文件｜依赖锚点`
- 全局验收标准
- 风险与开放问题

**R-5.2 小 Run 例外**：`run_scale: small` 时 MAY 不写独立 PRD，但 brief v1 的「目标」「验收」「锚点清单」三处 MUST 等价写全（含来源标注），否则 MUST NOT 进入 SPLIT。

**R-5.3** PRD **只描述方案，不是派发清单**。任何派发 MUST 经 SPLIT 二次拆分成 TaskSpec。禁止把锚点直接当任务派发。

**R-5.4** PLAN 阶段 MUST NOT 修改任何业务代码，只允许读文件与写 PRD。

**R-5.5 约束回填**：用户在本轮对话里提出、但未落入 PRD 硬约束段的要求，MUST 在生成 Brief 之前回填 PRD；存在未回填约束时 MUST NOT 生成 Brief、MUST NOT 派发。

---

## 6. 阶段二 · AWAIT_CONFIRM

**R-6.1 `confirm_mode=prd_only`**：PRD 落盘后打印 `PRD 已就绪：<路径>｜锚点 N 个｜确认开始执行？`；收到确认即执行 SPLIT → DISPATCH，中间不再打断。

**R-6.2 `confirm_mode=prd_and_split`**：SPLIT 完成后打印 TaskSpec 总表 `编号｜角色｜一句话目标｜依赖｜产出路径`，须等第二次确认方可 DISPATCH。

**R-6.3** 未收到对应确认前，MUST NOT 派发任何 sub agent。

**R-6.4** `PAUSED=true` 时不接受任何确认，MUST 先恢复。唯一例外：R-8.7 预算耗尽置位的 `PAUSED`，此时只接受「加预算」与「收尾」两种指令。

---

## 7. 阶段三 · SPLIT：PRD → TaskSpec + Brief

**R-7.1 TaskSpec schema**（每个任务由一段 YAML front matter 加正文指令组成）：

```yaml
id: T01
anchor: A1
role: researcher          # 推荐目录内的名字，或 custom:<名字>
role_spec: ""             # role=custom:* 时必填：一句话职责；验收与交付仍写在下方两个字段
goal: <一句话，完成与否可判定>
brief: brief.v1           # 派发时使用的 Brief 版本
updates_structure: false  # 唯一允许写 structure.md 的文档类任务置 true（R-7.11）
inputs:                   # 只读上下文：文件路径、切片或 prd:<锚点ID>
  - path/to/file:120-180  # 切片语法，inject_slices=true 时生效
  - prd:A1
owned_paths:              # 独占写入路径，越界即违规
  - .harness/runs/<run_id>/T01/
forbidden_paths: []
depends_on: [T00]
deliverables:             # 必须落盘的文件清单
  - .harness/runs/<run_id>/T01/findings.md
acceptance:               # 可机检或可人检的硬条件
  - <条件>                # SHOULD 附 evidence: <path>#L<start>-L<end>（R-10.7）
```

The user has provided only a section heading — "**R-7.2 拆分规则**：" — with no body text to rewrite. There is no document content following this heading. I need to ask the user to provide the actual text they want me to rewrite, since I cannot fabricate content (rule 5: 不编造新事实).

请提供 **R-7.2 拆分规则** 下的正文内容，我才能按规则重写。目前只看到一个标题，没有可供改写的文本。

1. 一个锚点可拆成多个 TaskSpec，拆分依据是**可并行的工作单元**——写入路径互不重叠、无先后依赖。MUST NOT 按角色、视角或职能拆。锚点内含 ≥2 个互不重叠的写入面时 MUST 拆；任务链天然串行（后任务需要前任务产出）时 MUST NOT 编排。

2. 单个 TaskSpec 应能在**一次** sub agent 调用内完成。若预计需要多轮长程推理，MUST 继续拆细。

3. 拆分后任务数 MUST 落在 3–6（默认粒度）。3–5 为**小 Run**，典型场景：12+ 文件但只能拆成 3–5 块、目标单一。确需 7–20 个时 MUST 同时满足：PRD 逐条写明为何不可合并；已获用户确认。>20 说明 PRD 粒度失控，MUST 先合并锚点；<3 说明不值得启用编排（按 §14 直接执行）。

4. 小 Run MUST 在 TaskSpec 总表与 `state.json` 中标 `run_scale: small`，MUST 跳过 tester / writer 这类凑数角色；预算按 R-8.7 第 7 条缩放。

5. **小 Run 轻量产物**：MAY 省略独立 PRD 文件（目标 / 非目标 / 验收 / 锚点 MUST 写进 brief v1 的对应字段，R-5.2 例外）；MAY 省略 `report.md`（对话给 ≤5 行结论 + `state.json.checks` 即可）；`brief.v1.md`、`state.json`、`structure.md` 仍是必需产物。

**R-7.3 全平级、无依赖（禁止接力）**：

1. 所有 TaskSpec 的 `depends_on` 固定为 `[]`；同一 step 内的任务 MUST 全部并行发出。
2. 拆分时 `owned_paths` 必须互不重叠。两个任务若涉及同一文件，或后一任务依赖前一任务的产出，MUST 合并为同一个 TaskSpec（或直接执行），MUST NOT 用依赖链制造接力。
3. MUST NOT 分波派发，MUST NOT 等一个子 agent 产出后再派下一个；`workflow` 之内同样只并行，不串行拼装。

**R-7.4 冲突规则（合并而非接力）**：两个 TaskSpec 的 `owned_paths` 重叠时，必须优先调整拆分方案，将重叠面归入单一任务，或直接合并为一个 TaskSpec；若仍无法消除重叠，则退化为直接执行，不启用编排。`conflict_policy` 仅保留兼容：`reject` 报错交用户处理；`serialize` / `last_write_wins` 禁止用于跨 agent 接力。

The user's message appears to be a section heading only, with no body text to rewrite. I need to ask what content they'd like me to work with.

---

你只给了一个标题，没有提供需要重写的正文内容。请把 R-7.5 这一节的完整正文贴过来，我来改写。

1. `role_pool` 是**执行形态目录**，不是分工要求。触发编排的动机是并行加速，不是覆盖职能。
2. 默认所有任务用 `implementer`；只有任务本身需要独立验证（`reviewer`）或外部检索（`researcher`）时才派生其他角色。MUST NOT 为"多职能"而造任务或拆锚点。
3. `allow_custom_roles=true` 时，主 agent MAY 派生 `custom:<名字>`。派生 MUST 自带三件套——一句话职责（`role_spec`）、可判定的 `acceptance`、`deliverables` 清单。缺任一项 MUST 视为 SPLIT 未完成。
4. 角色分布不作验收项；同一 Run 默认单一实现角色，报告写明实际用了哪些角色及原因。
5. 角色默认只决定提示词变体；`role_model_map.enabled=true` 时按 R-7.14 追加 `agentOptions`。
6. `reviewer` / `researcher` MUST NOT 作为接力的下游任务（等 implementer 产出再派）；需要独立审查时由主 agent 在 MERGE 后按 R-10.8 处理，或单独派一次只读 reviewer（不计并行收益、写明理由、计入预算）。

**R-7.6 Brief 生成规则**（`brief.enabled=true` 时，Brief 作为 SPLIT 的必交产物）：

1. 路径 `.harness/runs/<run_id>/brief/brief.v1.md`，每个 Run 生成一份，在 SPLIT 结束时产出。
2. 必须包含以下固定字段，缺任一即 MUST NOT 进入 DISPATCH：目标 / 非目标 / 硬约束 / 验收标准 / 术语与命名 / 技术上下文（栈、版本、可用命令）/ 全局禁区。
3. 篇幅 ≤ `brief.max_chars`（默认 1200 字）。
4. 每条硬约束须标注出处（`PRD §x` / `用户原话` / `代码事实:<path>:<line>`）；无出处者 MUST NOT 写入。
5. 只读冻结：派发启动后 MUST NOT 修改；确需变更，走 R-7.7 升版流程。
6. 生成后 MUST 与 PRD 的"目标 / 非目标 / 硬约束"段逐条对账，核对结论写入 TaskSpec 总表末尾。

**R-7.7 Brief 增量与版本**（`brief.increment=true` 时）：

1. **水位线**：文件头记录 `summarized_through: 用户第 N 条消息`（以用户消息序号为基准，而非 step）；每次派发前仅扫描该水位线之后的内容，扫描完毕即更新水位线。
2. **三条判据（取代"重要度感觉"）**——只有满足"改变派发契约"这一条件的内容，才允许进入 Brief：

   | 用户消息改变了什么 | 动作 |
   |---|---|
   | 约束（别 / 不要 / 必须 / 只能 / 禁止） | 必入 Brief，并回填 PRD |
   | 范围（路径、模块、接口、文件） | 必入 Brief |
   | 验收标准（怎么算完成） | 必入 Brief |
   | 其余（背景、闲聊、提问、确认） | 不入 Brief，仅推进水位线 |

3. **版本与快照**：追加后升版为 `brief.v2.md` 等；派发时将当时版本快照进 `brief/`，报告记录 `T05 ← brief.v2`。
4. **只追加不静默重写**；修改既有条目 MUST 标 `amended: <原因>`。
5. **生效范围**：新版本仅对尚未派发的任务生效，已派发任务不回改。
6. **冲突暂停**：追加内容与已派发任务语义冲突时，视为需求变更，MUST 置 `PAUSED` 并交用户裁决，MUST NOT 自动合并。
7. **超限分支**：Brief 超 `max_chars` → MUST 回填 PRD 并提示将 Run 拆成两次，MUST NOT 继续追加。

**R-7.8 派发提示词结构**（每个子 agent 的提示词 MUST 按以下顺序组装）：

```

## 全局（Brief 全文，逐字复用，禁止改写）
<brief.v<n>.md 内容>

## 本任务
锚点 / 目标 / 依赖任务的结果块与产出路径
输入切片（path:start-end）
写权限：owned_paths
禁区：forbidden_paths
交付物 + Result Block 格式
```

全局段置顶且逐字一致，同批子 agent 共享完全相同的前缀，从而命中服务端前缀缓存。

**R-7.9 上游输入注入**：下游任务仅接收上游的 `deliverables` 路径及 ≤200 字摘要，禁止注入上游产出全文。若需细节，下游自行按行段 `read`。注入时须标注上游 `status`，`partial` 按 R-9.6 处理。

**R-7.10 reviewer 盲审**：`role=reviewer` 的 TaskSpec 严禁注入被审任务的 `summary`、实现者自述或实现过程说明，仅允许注入验收标准、产出文件路径与 diff。此规则旨在防止用被审对象的叙述定义审查标准。

**R-7.11 structure.md 生成**（`structure.enabled=true` 时，DISPATCH 的必交前置产物）：

1. **时机可判定**：设计接近完成的标志是 PRD 已确认 **且** SPLIT 已完成——即全部锚点被 TaskSpec 覆盖。满足后 MUST 在首次派发前写出 `structure.md`；用户跳过确认直接要求实现时，同样 MUST 在首次派发前写。
2. **作者**：主 agent 亲自定稿，设计意图只在它手里。可先派一个 `readonly` scout 把"现状结构"素材写到 `.harness/runs/<run_id>/structure.draft.md`（回 ≤200 字摘要 + 草稿路径），主 agent 负责合稿与"目标结构"。
3. **必备章节**（可机检，缺任一即未完成）：① 一句话定位；② 入口与启动方式；③ 目录/文件 → 职责映射表；④ 依赖方向（`A → B` 表示 A 依赖 B，标注禁止反向的边）；⑤ 关键不变量（改这里必须满足什么）；⑥ 已知的坑；⑦ 本次改动落点（PRD 锚点 → 文件）。
4. **长度** ≤ `structure.max_lines`。它是地图不是说明书，实现细节留在代码与 PRD。
5. **写入权**：`structure.md` MUST 出现在所有 TaskSpec 的 `forbidden_paths` 中。唯一例外是显式标记 `updates_structure: true` 的文档类任务，其 diff 由主 agent 在 MERGE 时复核。

**R-7.12 版本、位置与忽略**：项目根 `structure.md` 始终保留最新版本。每次生成 MUST 同时在 `.harness/runs/<run_id>/structure.md` 写入快照，并在文末维护不超过 5 行的变更历史，每条记录包含日期、run_id 及变更内容，随后记 `last_verified_at` 与 `verified_at_run`。跨 Run 时只读最新根文件，不读历史快照。

生成 `structure.md` 时，MUST 幂等保证项目根 `.gitignore` 有且仅有一行 `structure.md`——已存在则跳过，不存在才追加，且不得重排既有内容。`.harness/` 是否忽略由用户自行决定，插件 MUST NOT 代为添加。

陈旧地图不得用于 review 判定。若发现地图与代码不符——目录映射缺项、依赖边方向错、入口已变——MUST 先修 `structure.md` 并在变更历史里标注原因，MUST NOT 拿旧地图继续做 R-10.9 的局部判定。

**R-7.13 与 AGENTS.md 的分工**：宿主 `dsh-agent-instructions` 默认加载 `AGENTS.md` / `CLAUDE.md` 链（用户级 + 项目级，有字节预算、同名去重、`.local` 叠加），子 agent 同样受其约束。分工如下：`AGENTS.md` 管"怎么干活"（编码约定、命令、风格），`structure.md` 管"代码怎么组织"（入口 / 职责 / 依赖 / 不变量）。`structure.md` MUST 用「见 AGENTS.md §X」引用，不复述约定条款。派发提示词 MUST NOT 复述 `AGENTS.md` 已含约束，只补任务特有内容。两者冲突时以 `AGENTS.md` 为准，并在报告中列出冲突点。`subagent.md`（R-7.16）是给子 agent 的操作手册（命令、约定、坑、纪律），与 `structure.md` 分工：手册管"怎么在这栋楼里干活"，地图管"这栋楼长什么样"。优先级 `AGENTS.md` > `subagent.md` > `structure.md`。

**R-7.14 角色 → 推理档映射**（`role_model_map.enabled=true` 时生效）：

1. 派发 MUST 按 `role_model_map` 生成 `agentOptions`：`reasoning`、`max_output_tokens`、可选 `model`。
2. 默认只调推理档与输出上限，**默认不指定模型**（`model: {}`）——猜模型名反而更贵；要换模型必须在设置里显式填写。默认输出上限：implementer 4000 / tester 2000 / writer 2000，researcher 与 reviewer 不设上限（质量优先）。上限仅影响输出计费，不改变推理档。
3. 提供方未声明对应能力时 MUST 忽略该项，记一行 `warn` 进报告；MUST NOT 因此失败，也 MUST NOT 静默回退到默认档。
4. 映射变更只影响新派发，已派发任务不受影响（与 Brief 冻结同思路）。
5. 本 map 的默认值在 `config.default.yaml`，运行时覆盖只认 profile 行 `config:`（v0.10 按实现修正：无设置页 UI，`.harness/config.yaml` 未实现），改后下次派发生效。

**R-7.15 锚点覆盖矩阵**（`coverage.required=true` 时，SPLIT 出口必交）：

1. 写 `state.json.anchors`：`{ "<anchor_id>": { "tasks": ["T01"], "status": "pending" } }`。R-10.3 的 PRD 回填 MUST 共用同一份数据，禁止两处各维护一份。
2. SPLIT 完成时，任一锚点 `tasks` 为空即判定未完成，MUST NOT 进入 DISPATCH。
3. MERGE 按任务状态回写锚点：全 `done` → `done`；含 `partial` → `partial`；含 `failed` → `failed`。
4. `report.md` 的锚点表 MUST 由它渲染，MUST NOT 手写。

The input you provided is itself a single line — a document title, a conditional delivery note, and a trailing colon. There is no body text to rewrite.

If you intended to submit a longer document for editing, please paste the full content. If you want me to expand on what this manual section should contain or how to structure it, let me know the context and I can draft or advise accordingly.

1. **时机与自动生成**：SPLIT 完成、首次派发前，MUST 检测项目根的 `subagent_guide.path`（默认 `subagent.md`）。三种情况：不存在且 `auto_create=true`，主 agent 依据事实生成 v1；不存在且 `auto_create=false`，报 `PAUSED` 并请用户提供；已存在，进入第 4 条复核。
2. **七节固定结构**（缺任一即未完成）：① 项目与运行环境（栈、版本、包管理器）② 命令表（test / build / lint / run，逐条可复制且**自带正确 cwd**）③ 代码约定（仅项目特有；通用规范写「见 AGENTS.md」）④ 测试要求（新增行为必须带测试、测试命令）⑤ 禁区（生成物、vendor、密钥、`structure.md` / `subagent.md` 自身）⑥ 常见坑（每条标来源 `代码事实:<path>` 或 `<run_id>`）⑦ 子 agent 纪律（`edit` 优先、只写 `owned_paths`、命令必须先 `cd` 到已声明目录、只回 Result Block）。
3. **篇幅与出处**：≤ `max_lines`（默认 120 行）；每条事实 MUST 带出处，无出处者 MUST NOT 写入；MUST NOT 复述 `AGENTS.md` 已有的通用规范。
4. **每次 Run 的复核（三条判据）**：① 命令/脚本变了（对比 `package.json` scripts 等代码事实）；② 目录或入口变了（对比 `structure.md`）；③ 出现新坑（上次 Run 的 failed 根因尚未收录）——任一命中 MUST 更新正文、`version + 1` 并追加一行变更历史；三条都不命中只刷新 `last_verified_at` 与 `verified_at_run`，MUST NOT 重写正文。
5. **写入权与快照**：`subagent.md` MUST 出现在所有 TaskSpec 的 `forbidden_paths` 中（唯一例外：显式 `updates_subagent_guide: true` 的文档任务）；每次 Run 在 `.harness/runs/<run_id>/subagent.snapshot.md` 留快照；`gitignore: true` 时幂等写入项目 `.gitignore` 一行（不得重复、不得删他人条目）。
6. **派发时只传路径**：提示词 MUST 给出 `subagent.md` 路径并要求子 agent 先 `read` 再动手，MUST NOT 把全文粘进每个提示词（重复付费）；子 agent 读不到时按 Brief 继续并在 Result Block 记 `guide_read: false`。
7. **陈旧禁止**：`last_verified_at` 不是本次 Run 且未完成第 4 条复核时，MUST NOT 用它做派发依据。

The provided content is empty.

## 8. 阶段四 · DISPATCH：真并发派发

**R-8.1 批量发起（硬指令）**：当前所有 ready 的 TaskSpec（任务数 MUST ≤ `max_parallel`），必须在**同一 step 内一次性全部发出** `subagent` 调用。禁止逐个发起，禁止等前一个返回再发下一个。

**R-8.2 单波上限**：任务数 MUST ≤ `max_parallel`。超限时，SPLIT 阶段 MUST 直接报错，要求减少任务数或由用户调高 `max_parallel`，MUST NOT 分波、排队或补位——多波意味着接力，既慢，又多付整轮上下文。

**R-8.3 上下文注入**：dispatch 前 MUST 将 Brief 全文与 `inputs` 指向的内容（切片优先）注入子 agent 提示词，避免其自行全仓库检索；注入总量受 `max_input_chars` 约束。

**R-8.4 Sub Agent 契约**（写入 subagent 模板）：

---

这条规则定义 Sub Agent 的输入输出契约，需直接嵌入 subagent 模板，确保每次调用行为可预期、结果可校验。

---

如果你有具体的模板内容或更多上下文（比如这条契约要约束哪些字段、调用场景是什么），发过来我直接帮你落地到模板里。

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

**R-8.5 结果块只读**：主 agent 仅消费 Result Block，不得回读子 agent 产出全文。两种例外：验收需证据时按行段 `read`；`partial` 任务的缺口核实。

The user hasn't provided any source document to rewrite. They've only given a heading/title line: "**R-8.6 派发前置检查**（全过才允许发）：" which appears to be a section header meaning "R-8.6 Pre-dispatch check (all must pass before dispatching):"

Could you provide the full document body that needs to be rewritten? I'll apply all the editing rules you specified — preserving facts, structure, placeholders, and so on — once I have the actual text to work with.

1. Brief 存在，R-7.6 自检通过；
2. `depends_on` 全空，无依赖等待（R-7.3）；
3. 无 `PAUSED`；
4. 当前 step 可发数量 > 0；
5. 无 `owned_paths` 未决冲突；
6. `structure.md` 存在，七章节齐全（R-7.11）；
7. 锚点覆盖矩阵完整（R-7.15）；
7.5 `subagent.md` 存在，本次 Run 已复核（或首次生成），且不在任何任务的 `owned_paths` 中；
8. 派发预算未耗尽，或已获用户书面确认（R-8.7）；
9. 子 agent 所需权限不超过父级。宿主拒绝、撤销或授权无法送达时，子 agent 不换工具、不重试、不自行提权，返回 `blocked` 并列出已有变更；主 agent 置 `PAUSED`、停新增派发并核对已有变更，不自动重派或代做受拒操作。仅在用户另行明确授权且确有必要时按宿主规则重新评估；
10. 写权限声明有效：首行 `dsh-access-scope` 存在（或按配置省略），且集合 ⊆ `owned_paths` ∪ 本任务运行目录（R-8.8）。

The input appears to be only a section heading with a protected placeholder and no body text to rewrite. Could you provide the full paragraph or body content under this heading so I can rewrite it according to the requirements?

1. **计数口径**：每次 `subagent` 调用计 1 次；重试、补位、`workflow` 变体内的每个 item 各计 1 次。计数 MUST 累进 `state.json.dispatches`，断点恢复后继续累加，MUST NOT 归零。
2. 达到 `warn_ratio`（默认 0.8）时 MUST 在对话中报告"已派发 n/N"，MUST NOT 打断在飞任务。
3. 达到上限时 MUST 停止发起新派发（已发出的不中断），进入 `PAUSED` 并报账：任务数 / 派发次数 / 重试次数 / 各任务产出路径 / 当前预算。
4. **继续必须人工确认**：确认后写入 `budget_extensions`（`added` / 时间 / 原因）再继续；MUST NOT 自行调高上限，MUST NOT 静默超发，MUST NOT 以"再试一次就成功"为由透支。
5. 用户选择收尾 → 直接进 MERGE，未完成任务按 `partial` 交付并在报告中列出。
6. `max_dispatches` MUST ≥ 当前任务数；小于时 PLAN 阶段即报配置错误，MUST NOT 带病进入 DISPATCH。
7. **小 Run 预算**：任务数 ≤5 时 MUST 将本次 Run 的 `max_dispatches` 显式降为 `min(任务数 + 1, 6)`（默认 6 对小 Run 不适用），并将生效值写入 `state.json.budget`；仍受第 4 条人工上调约束。

**R-8.8 逐任务写权限声明**（`dispatch.declare_scope`，默认 `true`）：

---

原文内容似乎不完整，仅有标题行。请提供需要重写的完整正文内容，我会按照要求进行处理。

1. **为什么存在**：宿主 `@deepseek-ai/dsh-subagent` 仅将 `auto` / `danger-full-access` 两种预设转发给子会话（`lib/index.js:459-561`），其余父级预设到达子会话后落回部署默认级别。`dsh-access-permission` 插件按"子会话继承最近祖先级别"修正了这一缺口。继承得到的是**整个会话**的宽度，而任务按 `owned_paths` 切分，派发时须把任务自身的写范围一并交给宿主。
2. **形态**：派发提示词**第一行** MUST 为 `<!-- dsh-access-scope: {"write":["<path>",…]} -->`；JSON 内路径为工作区相对路径，目录以 `/` 结尾。该行是 HTML 注释——对被派发模型是说明，对 `dsh-access-permission` 的 `delegatedWriteScope` 是机读契约。
3. **取值范围**：`write` 集合 MUST 等于 `owned_paths` ∪ `.harness/runs/<run_id>/<task_id>/`，MUST NOT 含 `forbidden_paths`、`structure.md`（除 `updates_structure: true`）或工作区外路径；reviewer / researcher / writer MUST 只声明自己的产出目录。
4. **语义**：只约束写。越界写在子会话内直接拒绝（`[access: 越界写入]`，不弹授权框——范围已在拆分时确认）；读仍按继承的级别。未装该插件时该行无害。
5. **前置检查**：R-8.6 第 10 项校验该行存在（或按配置省略）且集合不越界；缺失时 MUST 补写后再发，不得以"模型会自己守规矩"为由跳过。
6. `declare_scope: false` 时派发不带该行，子会话按继承级别执行；Report MUST 记 `scope_declared: false`。
7. **需要运行命令的任务**（测试、构建、脚本）：提示词 MUST 要求以 `cd <已声明目录> && <命令>` 的形式执行，或在 `write` 中声明项目目录。不透明命令（`node x.mjs`、`python -c …`）由宿主按其自身 `cd` 到达的目录判定写范围；从工作区根直接运行会被判越界。参数中的 URL（`file:///…`、`https://…`）不视为路径，无需转义。
8. **声明粒度**：`write` 条目 SHOULD 用目录而非单个文件。只声明单文件时，`cd` 进入其父目录、`node`/`python` 执行的目标目录都不被覆盖，会被判越界（实测：声明 `rc/src/slow.js` 后 `cd rc/src` 被拒；改声明 `rc/src/` 通过）。单文件任务也 MUST 声明其父目录。

The user wants me to rewrite the document body according to strict rules. But they haven't provided any document to rewrite - they just sent "---" which appears to be a document separator or an empty document.

Let me ask them to provide the actual document content they want me to rewrite.您好，您似乎只发送了一个分隔符 `---`，没有附上需要重写的文档正文。

请把需要处理的文档内容发给我，我会按照您的要求（保留事实/结构/占位符、去除套话、调整节奏等）进行重写。

## 9. 失败与重试

**R-9.1** 超时或崩溃时，自动重试次数不超过 `task_retry` 次。重试 MUST 从上次失败点注入恢复，附带 ≤300 字错误摘要，MUST NOT 重发全量 `inputs`。

**R-9.2** 重试仍失败 → 标记 `failed`，MUST NOT 阻塞同批其他任务。

**R-9.3** 全部任务结束后，若 `failed` 任务数 ≤ `floor(总数 × 0.2)` 且单点可补，orchestrator 可亲自串行补做，报告中须明确标注「主 agent 代执行」。

**R-9.4** `acceptance` 任一未通过 → 视同 `failed` 处理。

**R-9.5** `partial` 任务保留产出，状态与 `open_issues` 一并写入报告。

**R-9.6** `partial` 产出作为下游输入时，MUST 在对应下游 TaskSpec 注入时标注「输入不完整：<缺口>」，并在报告中记录该传播链。

## 10. MERGE、review 与交付

**R-10.1 合并顺序**：按 TaskSpec 编号序，逐个把 `deliverables` 落到最终目标位置。

**R-10.2 合并冲突**：同一最终文件被多任务产出时按 `conflict_policy` 处理；`reject` 时停下来问用户。

**R-10.3 PRD 回填**：以 R-7.15 的 `state.json.anchors` 为唯一数据源，在 PRD 锚点清单表渲染状态列 `pending / done / partial / failed` + `task_id` + 产出路径。渲染 MUST 可重放——同一份 anchors 必得同一张表。

**R-10.4 越界检测**：MERGE 前 MUST 检测各任务是否写越 `owned_paths`——仓库有 git 时用 `git status --porcelain` 对照，无 git 时用产出清单 + mtime 比对。越界文件 MUST 在报告中列为 `violation`，并提示用户是否回滚。

**R-10.5 汇总报告**：`report=true` 时生成 `.harness/runs/<run_id>/report.md`，含——Run 概览｜任务表（状态 / 重试次数 / Brief 版本 / 产出）｜锚点覆盖矩阵（由 `state.json.anchors` 渲染，R-7.15）｜派发计数与预算使用（R-8.7）｜合并后变更清单｜失败与开放问题｜全局验收结论｜建议下一步。**小 Run 例外**：`run_scale: small` 时 MAY 精简到 ≤40 行，只保留 ①概览 ②任务表 ③锚点覆盖 ④预算使用 ⑥失败与开放问题；`report` 未被用户显式要求时 MAY 完全不写 `report.md`，但 MUST 在对话给 ≤5 行结论并在 `state.json.checks` 记 `report: omitted`。`report=false` 时只执行 R-10.3。对话回复中 MUST 只呈现 ≤5 行结论 + 报告路径，MUST NOT 把报告正文贴进对话。

**R-10.6 断点恢复**：进程中断后，MUST 依据 `state.json` + 磁盘产出重建进度，MUST NOT 重跑已 `done` 的任务。恢复点 MUST 为首个未完成任务：`done` 不动；`in-flight`（中断时仍在跑）一律视为 `failed`，按 R-9.x 重试；`pending` 保留原序。

**R-10.7 验收抽检**：子 agent 的 `acceptance_check` 属自报，MUST NOT 单独作为 `done` 的依据。抽检数量：小 Run（`run_scale: small`）MUST 抽 1 个；任一任务 `failed` 或任务数 ≥8 时 MUST 抽 2 个；其余情况（<8 且全 succeeded）可以不抽。抽检方式为核对产出文件的具体行段，而非重读全文。抽检不通过 → 该任务转 `failed` 并走 R-9.x。`acceptance` 条目 SHOULD 附 `evidence: <path>#L<start>-L<end>`；抽检以 evidence 为入口，未附 evidence 且无法从产出中定位的条目 MUST NOT 计为 pass。

**R-10.8 分层 review（先局部后整体）**：任何代码 review——Run 内 MERGE 前自审、`reviewer` 任务、用户直接提出的 review——MUST 按序执行：

1. 先读 `structure.md`（≤ `structure.max_lines`，便宜）建立项目结构认知。仓库无此文件时 MUST 先补写（章节同 R-7.11，可裁到与本次范围相关的子集）。
2. 按 R-10.9 判定能否只审局部。
3. 可 → 只 review 对应部分；不可 → 直接整体 review。
4. 局部 review **未发现问题** → MUST 再整体 review 一次兜底，防止局部视野漏掉跨模块影响。
5. 局部 review **发现问题** → 修复后复查；修复触及模块边界之外时 MUST 升级为整体 review。

**R-10.9 局部 review 判据**（三条全中才可只审局部，任一不中即整体）：① 目标属于 `structure.md` 目录映射中的单一模块/单一目录；② 改动文件的依赖边（第 ④ 章）不跨出该模块；③ 被触碰的"关键不变量"（第 ⑤ 章）全部由该模块独占。判定结论 MUST 逐条写明三行判断，MUST NOT 只写"可以局部审"。

**R-10.10 局部 review 的范围**：该模块内改动文件 + 直接相邻的依赖边界文件（只读验证调用契约），MUST NOT 扩到无关模块。注入 reviewer 的输入沿用 R-7.10 盲审：结构图对应切片 + 验收标准 + diff。

**R-10.11 结构回写**：MERGE 出口 MUST 比对本次实际改动与 `structure.md` 第 ③④⑥⑦ 章——新增 / 删除入口、目录职责变化、依赖边变化、坑变化时，MUST 更新 `structure.md` 并记 `verified_at_run` 与一行变更历史；纯函数内改动不更新。

**R-10.12 subagent.md 收尾复核**：MERGE 出口 MUST 用 R-7.16 第 4 条的三条判据再判一次——本次 Run 若新增或修复了会复发的问题（failed / partial 的根因），MUST 收进第 ⑥ 节「常见坑」并标 `<run_id>`；命令或目录发生变化 MUST 同步第 ②③ 节。无变化只刷新 `last_verified_at`，并把快照写入 `.harness/runs/<run_id>/subagent.snapshot.md`。

---

## 11. 插件的物理形态与文件清单

```
dsh-subagent-kerze/
  package.json          # name / version / type=module / dsh.bundle.patch / icon / locale 导出
  cordis.patch.yml      # 插入一行，承载 CONFIG
  index.js              # 唯一实现代码：读取 ↓ 并注册到注入点
  config.default.yaml       # 默认配置（§4；与 .harness/config.yaml 双轨）
  rules/
    orchestrator.core.md    # 常驻骨架（注入 systemPrompt，≤80 行 / ≤1200 token）
    plan.rules.md           # 技能：PLAN
    split.rules.md          # 技能：SPLIT（含 Brief 规则）
    subagent.template.md    # 技能：子 agent 模板（推荐角色的职责变体）
    merge.rules.md          # 技能：MERGE + 报告模板
  examples/run-through.md
  icon.svg  locale/{en,zh-CN}.json  README.md
```

**与 v0.1 §11 的对应关系**（七项交付物全部保留，仅调整落位）：`orchestrator.system.md` → `rules/orchestrator.core.md`（拆成常驻骨架 + 其余进技能）；`plan.rules.md` / `split.rules.md` / `merge.rules.md` / `subagent.template.md` → `rules/` 下同名文件并注册为技能；`config.default.yaml` → 包根（与 `.harness/config.yaml` 双轨）；`examples/run-through.md` → `examples/`。

**R-11.1** `index.js` 职责边界（超出即违规）：读 `rules/orchestrator.core.md` 注册为高优先级系统提示段（order 稳定、内容不含每次变化的变量）；读 `rules/*.rules.md` 与 `rules/subagent.template.md` 注册为内嵌技能（技能名见 R-11.4）；声明 CONFIG schema。MUST NOT 含编排逻辑、MUST NOT 读写业务文件。

**R-11.2** 常驻骨架只放触发判定、状态机、命令词、阶段出口条件和禁止事项。完整阶段细则一律放技能，避免污染所有会话的上下文。

**R-11.3** 骨架与技能之间不得存在重复条款；骨架只保留"不加载技能就会做错"的内容。

**R-11.4** 注册到宿主的技能名统一为 `subagent-orchestration-<phase>`（`plan` / `split` / `subagent` / `merge`），避免与已装插件的技能重名互覆；磁盘路径不受此约束。技能描述须写明触发时机，`modelInvocable` 与 `userInvocable` 均开。

---

## 12. 自检清单（产出后逐条核对）

- [ ] 每阶段入口条件与退出条件明确
- [ ] 不存在依赖"模型自行判断"的模糊规则
- [ ] 真并发写死为"同一 step 内批量发起"的硬指令，不是建议
- [ ] 派发走真实工具形态（`subagent` + `backgroundMode: one-shot` + `run_in_background` + 批量回收）
- [ ] 每个 sub agent 的写权限由 `owned_paths` 明确圈定，MERGE 含越界检测
- [ ] 失败、超时、部分完成三条分支各有明确落点
- [ ] 两档 `confirm_mode` 均可独立跑通，不跳态
- [ ] 依赖非默认项，默认一波全并发
- [ ] Brief 字段齐全，有出处、对账、版本、水位线
- [ ] 派发提示词自包含，子 agent 无需回看对话即可执行
- [ ] 主 agent 只读 Result Block，例外条款已写明
- [ ] reviewer 盲审：看不到被审任务的 summary 与自述
- [ ] 验收由主 agent 抽检，不单凭子 agent 自检
- [ ] Run 锁落文件，跨会话可见
- [ ] 输入切片语法在 schema 与注入逻辑两处保持一致
- [ ] 技能名带统一前缀，不与已装插件冲突
- [ ] 触发条件仅限并行收益：≥12 文件或 ≥4 模块，且能拆出 ≥3 个互不依赖任务；不因角色多样性触发
- [ ] 无依赖、无多波、无接力：任务数 ≤ `max_parallel`，全部在同一步发出；不存在 reviewer 等 implementer 的接力任务
- [ ] 角色池是执行形态目录，默认 implementer；派生角色自带职责 / 验收 / 交付三件套
- [ ] 报告正文不贴进对话，只给结论与路径
- [ ] 20% 门限向下取整，边界值有断言
- [ ] 子会话权限来源可解释（父级级别继承 + 首行写范围声明），越界写有断言
- [ ] structure.md 七章节齐全、≤ `structure.max_lines`、首次派发前生成
- [ ] structure.md 已幂等写入 .gitignore；`.harness/` 未被插件改动
- [ ] 派发提示词不复述 AGENTS.md 已有约束
- [ ] 五要素缺项才问、问数 ≤3、答案进了 PRD「已澄清」并按 R-7.6 字段落进 Brief
- [ ] role_model_map 默认只调推理档；能力缺失记 warn，不静默、不失败
- [ ] anchors 与 PRD 回填同源；空锚点确实挡住了 DISPATCH
- [ ] 派发计数累进 state.json，超预算硬停且未自行调高上限
- [ ] 全部 TaskSpec 都把 structure.md 列进 forbidden_paths
- [ ] review 先读结构图；局部/整体判定有三条书面结论；局部无问题后补了整体 review
- [ ] 小 Run（3–5 任务）打了 `run_scale: small` 标记，预算缩放到 `min(任务数+1, 6)`，且未写 PRD/report 时已把目标/验收/锚点写进 brief v1
- [ ] `validateConfig` 对未知键 / 类型 / 范围 / 枚举只报 warnings 不 throw，且 `apply` 逐条 `logger.warn`
- [ ] `npm run check` 全绿：`node --check` + 规则体积预算（core/plan/split/subagent/merge 与总量）+ 单测
- [ ] `state.json` 带 `schema_version`，恢复时按版本高/低两向处置
- [ ] `subagent.md` 七节齐全、≤ `max_lines`、首次派发前已生成并复核；无变化时只刷新 `last_verified_at`
- [ ] 派发提示词只给 `subagent.md` 路径并要求先读，未整段粘贴；`subagent.md` 在所有任务 `forbidden_paths` 中
- [ ] 失败路径至少有 1 条已彩排证据（`examples/conformance.md`）
- [ ] 设置页保存后无需重启即生效（写入 profile 行 `config:`），页面字段与 `Config` schema 一致
- [ ] 默认和旧版开启覆盖都不注册清理定时器；无安全删除契约时主会话和所有子会话都保留
- [ ] 所有规则编号化，可被后续修订精确引用

## 13. 风格要求

- 规则以祈使句表述：`MUST` / `MUST NOT` / `SHOULD`，禁止散文式描述。
- 每条规则须编号，便于引用与迭代。
- 正文使用中文；代码、schema、字段名保持英文。
- 不写业务实现代码；依赖宿主能力时，标注为「宿主前置依赖」。

---

## 14. 成本控制（token）

| # | 措施 | 省什么 | 落点 |
|---|---|---|---|
| 1 | 主 agent 只读 Result Block，不回读产出全文 | 合并阶段最大一笔 | R-8.5 |
| 2 | `inputs` 注入切片而非整文件 | 子 agent 输入从数千行降到几十行 | R-7.1 / R-8.3 |
| 3 | 常驻骨架做成稳定缓存前缀 | 常驻部分命中缓存后按约 1/10 计费 | R-11.1 |
| 4 | 技能按阶段渐进披露 | 编排开销从整包降到单阶段 | R-11.2 |
| 5 | 子 agent 工具集裁剪（若宿主支持） | 每个子 agent 固定开销减半 | 待验证 |
| 6 | 重试不重发全量输入 | 最坏 3× 压到约 1.2× | R-9.1 |
| 7 | 12 文件以下直接做；任务数贴近下限（3–6，确需更多须用户确认） | 固定开销按人头线性增长；没有并行收益就不编排 | R-5.1 / R-7.2 |
| 8 | review 先读结构图 + 优先局部审 | 全项目 review 从数万 token 降到模块级 | R-10.8 |
| 9 | 派发预算硬停 + 人工确认（默认 6 次，小 Run `min(任务数+1,6)`） | 防失控重试与空转，成本有上界 | R-8.7 |
| 10 | 改已有文件用 `edit` 定点修改，禁止整篇重写 | 输出 token 占账单约一半，整文件重写是最贵写法 | R-8.1 / R-8.4 |
| 11 | 小 Run 可省 PRD 与 report（brief+state 必需） | 报告是纯输出，小 Run 不必写满九节 | R-10.5 / R-7.2 |
| 12 | 按角色分层输出上限 | 让实现/测试/文档角色的输出有硬顶 | R-7.14 |
| 13 | 单波发出，禁止分波与接力 | 每多一波就多一轮主 agent 往返与上下文重建 | R-7.3 / R-8.2 |

**R-14.1** 常驻骨架每请求 ≤ 1200 token；技能单次加载 ≤ 2500 token。

**R-14.2** 小任务（文件和模块数均低于配置阈值）或本质串行的任务链，MUST 跳过本插件——编排开销一旦超过并行收益就得不偿失（R-5.1）。并行度 `max_parallel` < 3 或任务数 < 3 时，同样不做编排。

**R-14.3** 返工是最大的成本项。R-7.2 要求"一次调用内完成"，这是硬约束，不是建议。

---

## 15. 修订记录（v0.1 → v0.16.1）

| 位置 | 变更 | 原因 |
|---|---|---|
| §0 | 允许一处最小实现代码（index.js）；插件名定为 `dsh-subagent-kerze` | 纯 Markdown 在 DSH 中无法自动触发；`dsh-subagent` 已被官方包占用 |
| §1 | 宿主依赖改为 DSH 实况，写入真实工具名与调用形态 | v0.1 只写抽象的"dispatch 调用"，执行时不可判定 |
| §1 | 新增 R-1.2 一次性上下文、R-1.3 workflow 变体、R-1.4 子 agent 无对话史 | 子 agent 本就无法看到对话，必须显式约束 |
| §2 | 新增 Brief / 水位线 / step / wave / Result Block | 新增机制需要术语 |
| §3 | 新增 R-3.3 "轮"=step、R-3.4 单 active Run、R-3.5 state.json 为事实源 | "一轮"在 v0.1 中歧义；并发 Run 未定义 |
| §4 | 新增 brief / dispatch / result_block 配置组；补配置读取顺序与变更边界 | 新机制需要开关；v0.1 未定义覆盖顺序 |
| §5 | PRD 必备章节新增"硬约束段（标来源）"；新增 R-5.5 约束回填 | 对话中的临时约束若不落 PRD，子 agent 必然违反 |
| §7 | TaskSpec 新增 `brief` 字段、`inputs` 切片语法 | 派发提示词需自包含且可裁剪 |
| §7 | 新增 R-7.6 Brief 生成、R-7.7 增量与版本、R-7.8 派发提示词结构 | 全局要求不能每任务现编，否则十份漂移 |
| §8 | R-8.1 明确为"取前 max_parallel 个同 step 发出"；新增 R-8.5 结果块只读、R-8.6 派发前置检查 | v0.1 的"全部发出"与并发上限自相矛盾 |
| §9 | R-9.1 补 300 字错误摘要与不重发全量；R-9.3 明确向下取整；新增 R-9.6 partial 传播 | 重试成本与边界值不可判定 |
| §10 | 新增 R-10.4 越界检测、R-10.6 断点恢复 | v0.1 声称"越界即违规"但无检测手段 |
| §11 | 全新：插件物理形态与文件清单、index.js 职责边界、骨架/技能不重复 | v0.1 §11 只列文档名，无法落地为插件 |
| §12 | 自检清单从 8 条扩到 14 条 | 覆盖新增机制 |
| §14 | 全新：成本控制 | 编排开销需要可解释与可回归 |

### v0.2 定稿补充（六项裁定）

| 位置 | 变更 | 原因 |
|---|---|---|
| §3 | 新增 R-3.6 Run 锁落 `.harness/.lock` 文件 | 单 active Run 跨会话不可见，进程内锁无效 |
| §7 | 新增 R-7.9 上游只注入路径 + ≤200 字摘要；R-7.10 reviewer 盲审 | 注入全文会抹平隔离；看 summary 会把审查变成 review 描述 |
| §10 | 新增 R-10.7 主 agent 抽检；R-10.5 增补报告只贴 ≤5 行 | 自报验收不可信；报告正文回灌白占上下文 |
| §11 | 新增 R-11.4 技能名统一前缀 | `skill` 按名加载，与已装插件重名会互覆 |
| §4/§7 | 角色池改为推荐制：删 `adhoc_ratio_cap`，`adhoc:` → `custom:`，派生角色必带职责/验收/交付三件套 | 配额会逼着把不适配的任务硬塞进池内名字，角色标签反而失真 |

### v0.3 补充（结构地图与分层 review）

| 位置 | 变更 | 原因 |
|---|---|---|
| §2 | 新增 structure.md / 局部 review 术语 | 新机制需要术语 |
| §4 | 新增 structure / review 配置组 | 需要开关、路径与长度上界 |
| §7 | 新增 R-7.11 生成时机与七章节、R-7.12 版本与位置 | "设计接近完成"必须可判定，否则退化成模型自感；地图要能跨 Run 复用 |
| §8 | R-8.6 增补 structure.md 前置检查 | 没有地图的 review 等于从零开始 |
| §10 | 新增 R-10.8 分层 review、R-10.9 三条判据、R-10.10 局部范围 | 全项目 review 成本高，多数改动只落单一模块；但局部审必须留整体兜底 |
| §14 | 新增杠杆 8：局部 review 优先；杠杆 9：派发预算硬停 | 与 R-10.8 / R-8.7 的成本收益对齐 |

### v0.4 补充（生态核对与协同）

| 位置 | 变更 | 原因 |
|---|---|---|
| §1 | 按官方包核实：`backgroundMode` 默认 `one-shot`、`maxDepth` 默认 1、`maxActiveSubagents` 默认 8 且不限制一次性子级、`agentOptions` 可覆盖模型/推理/输出上限 | 原来"一次性上下文"只是本插件自律，现在有宿主保证 |
| §7 | R-7.12 增补 `.gitignore` 幂等写入与陈旧地图禁用条款；新增 R-7.13 与 AGENTS.md 分工 | 地图会过期；宿主已自动注入 AGENTS.md，复述会漂移 |
| §10 | R-10.6 明确恢复点；R-10.7 增补 `evidence: path#Lx-Ly` 抽检入口 | 原规则"按 state.json 重建"没说 in-flight 怎么办；抽检需要直达行段 |

### v0.5 补充（澄清门、角色模型映射、覆盖矩阵）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4/§5 | 新增 `clarify` 配置组与 R-5.0 前置澄清 | 猜错的 PRD 会被后续每一步放大；默认开、可关 |
| §4/§7 | 新增 `role_model_map` 与 R-7.14；R-7.5 第 5 条改写 | 按角色匹配推理档可省；默认不指定模型，能力缺失降级告警 |
| §4/§7 | 新增 `coverage` 配置组与 R-7.15；R-10.3 改为同源渲染 | "全部锚点被覆盖"原为文字要求，无可核对产物 |

### v0.6 补充（派发预算）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4/§8 | 新增 `cost.budget`（默认 24 次、80% 预警）与 R-8.7 派发预算硬停 | 20 任务 × 最坏 3 次重试可达 36 次派发且无上界；超限必须人工确认 |

### 一致性校对（v0.6 定稿）

| 位置 | 修复 | 问题 |
|---|---|---|
| 标题 / §15 | 版本号 v0.2 → v0.6；§15 标题改「v0.1 → v0.6」 | 标题停留在 v0.2，与六轮补充不符 |
| §2 | 补「锚点」术语；水位线单位由「轮」改「第 N 条消息」 | 锚点全文在用但未定义；「轮」与 R-3.3 的 step 冲突 |
| §3 | R-3.2 命令表补「加预算」「收尾」两行 | R-8.7 要求人工确认，但命令表没有入口 |
| §6 | R-6.4 增补预算耗尽例外 | 预算 PAUSED 与「PAUSED 不接受任何确认」直接冲突 |
| §4 | 配置变更边界补 `role_model_map` / `cost.budget` | 与 R-7.14「改后新派发生效」、R-8.7「人工上调」矛盾 |
| §5 | R-5.2 补「已澄清」节；R-5.0 第 4 条改为落 Brief 固定字段 | 引用了 Brief 中不存在的「已确认事实」字段 |
| §7 | TaskSpec 补 `updates_structure` 与 `evidence` 注释；R-7.12.1 并入 R-7.12 | 规则引用了 schema 里没有的字段；三级编号无法被精确引用 |
| §10 | 新增 R-10.11 结构回写；R-10.5 补锚点表与预算；R-10.8 行数改引配置 | 改完代码不回写地图，下个 Run 必读旧图；报告缺覆盖矩阵 |
| §11 | R-11.1 的 `skills/**` 改为 `rules/*.rules.md`；`config.default.yaml` 与 `examples/` 移出 `rules/` | 文件树里没有 `skills/` 目录；`rules/` 会被整体注册为技能，配置不该混入 |
| §12 | 工具形态补 one-shot；两条自检项与规则对齐 | 自检项与规则表述不一致 |

### v0.7 补充（小 Run）

| 位置 | 变更 | 原因 |
|---|---|---|
| §7 | R-7.2 任务数放宽为 3–20；3–5 为小 Run，须标 `run_scale: small` 且跳过凑数角色 | 3 文件触发线与 6 任务下限互相打架，灰区被逼着把 tester/writer 硬塞进来 |
| §8 | R-8.7 增第 7 条：任务数 ≤5 时预算降为 `任务数 + 2` 并写入 `state.json.budget` | 4 个任务却共享 24 次预算，等于没有预算 |
| §12 | 自检补小 Run 一项 | 新增分支需要可核对 |

### v0.8 补充（逐任务写权限）

| 位置 | 变更 | 原因 |
|---|---|---|
| §8 | 新增 R-8.8：派发提示词首行 `<!-- dsh-access-scope: {"write":[…]} -->`，取值 = `owned_paths` ∪ 任务运行目录；R-8.6 补第 9、10 项 | 实测 6 次派发全部 `access denied`：宿主只转发 `auto`/`danger-full-access`，其余父级预设到子会话落回 `no-access`；继承级别后又比任务范围宽，需要逐任务收窄 |
| §4 | `dispatch.declare_scope`（默认 `true`） | 关掉声明时退化为纯继承级别，须可配 |
| §12 | 自检补子会话权限来源与越界断言 | 新增机制需要可核对 |

### v0.9 补充（写权限实测回执）

| 位置 | 变更 | 原因 |
|---|---|---|
| §8 | R-8.8 增第 7、8 条：需运行命令的任务 MUST 以 `cd <已声明目录> && <命令>` 执行，或声明项目目录；URL 参数不视为路径；声明粒度 SHOULD 用目录 | 首次真派发暴露两条：①不透明命令按 cwd 判定，从工作区根运行被误拒；②`file:///…` 字面量被当成写目标（已修：URL 识别 + `=>` 不再被读成重定向；opaque 改按命令自身 `cd` 目录判定） |
| §8 | R-8.6 第 10 项解释与实现同步 | 与插件 `delegatedWriteScope`/`opaqueBases` 的实际判定保持一致 |

### v0.10 补充（内部正式版硬化）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4 | 配置读取顺序改为「DEFAULT_CONFIG → 行 `config:` → 对话指定」，写明 `config.default.yaml` 运行时不读、`.harness/config.yaml` 未实现、无设置页 UI | 原文写「三层覆盖」，实现只有一层机械覆盖；不导出 Config schema 就没有设置页表单 |
| §4 | `index.js` 新增 `validateConfig`（未知键/类型/范围/枚举 → warnings，永不 throw） | `mergeConfig` 静默丢未知键，配置写错无从发现 |
| §3 | R-3.5 扩写：`state.json` 必含 `schema_version: 1` 与 8 个固定字段；版本更高 → PAUSED 不猜字段，更低 → 补默认值 | 断点恢复要读旧文件，没有版本号只能猜 |
| §8 | R-8.8 增 fd 复制说明的落地修复：`2>&1` / `>&2` 是描述符不是路径 | 彩排首派失败：tokenizer 把 `>&` 后的 `1` 当成新命令 → unknown-executable → opaque → 越界 |
| §11 | 包内新增 `test/index.test.mjs`（10 项）、`scripts/check-rules-size.mjs`、`npm test`/`npm run check` | 正式版要有可重复的回归口与骨架体积守门 |
| §12 | 自检补 4 条：配置校验、`npm run check`、`schema_version` 两向处置、失败路径彩排证据 | 新增能力需要可核对 |
| 包外 | `examples/conformance.md`：7 条失败路径彩排清单，第 1 条已用 Run `20261103-mul-retry` 跑通 | P0「失败路径零证据」需要逐条消项 |
| §15/包外 | `docs/coverage-map.md`：67 条 R-id → 规则的覆盖矩阵（CITED 36 / BEHAVIOR 23 / META 6 / PATCHED 3），并补 R-S0、R-S1 陈旧锁、R-6.3 三处行为缺口 | 审计发现 32 条无编号；其中 3 条是真缺行为，其余是"行为在、编号没写"或元规则 |

### v0.11 补充（触发策略主动化）

| 位置 | 变更 | 原因 |
|---|---|---|
| §5 | R-5.1 改为主动触发：生产类任务达到规模阈值即 MUST 进入 PLAN，不等用户点名"派生 subagent"；决策类先澄清、必要时派 1–2 个只读 researcher，不硬拆实现任务；用户显式拒绝编排时遵循 | 编排的目的就是加速，把"用户先说要 subagent"当触发条件等于把加速器藏起来；但决策问题拆成实现任务只会空耗 token |

### v0.12 补充（成本收敛：票据实测后）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4 | `cost.budget.max_dispatches` 默认 24 → 8；`role_model_map` 增加输出上限 implementer 4000 / tester 2000 / writer 2000；`config.default.yaml` 头部改为"文档与基线，运行时不读" | 实测：真实编码子 agent 约 ¥0.2–0.8/个，24 次预算等于无上界；输出 token 占当日账单 50.5% |
| §7 | R-7.2 任务数 3–20 → 默认 3–6；7–20 须 PRD 逐条说明 + 用户确认 | 子 agent 固定开销按人头线性增长，20 个任务的小改动是负收益 |
| §8 | R-8.7 第 7 条小 Run 预算 `任务数 + 2` → `任务数 + 1` | 小 Run 单任务至多重试 1 次即可，原公式对 3 任务多给 1 次 |
| §10 | R-10.5 增加小 Run 报告 ≤40 行例外；R-7.14 写死默认输出上限 | 报告是纯输出产物；无上限时 implementer 可能整篇重写文件 |
| §14 | 杠杆 7 改为"3–6"；新增杠杆 10（edit 定点修改）、11（小 Run 报告精简）、12（角色输出上限） | 把票据结论变成可执行规则，而不只写在 README |
| §11/包外 | `rules/orchestrator.core.md` 禁止段加 edit-first；`rules/subagent.template.md` 同步；`scripts/check-rules-size.mjs` core 预算 2000 → 2100；版本 1.2.0 | 规则必须能被读到；骨架仍受体积守门 |

### v0.13 补充（subagent.md：子 agent 的常驻操作手册）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4/§7 | 新增 `subagent_guide` 配置组与 R-7.16：首次派发前检测项目根 `subagent.md`，缺则自动生成；七节固定结构、≤120 行、每条带出处 | 子 agent 每次都要重新摸索命令、约定与坑；`structure.md` 只回答"代码怎么组织"，不回答"怎么在这栋楼里干活" |
| §7 | R-7.13 补优先级 `AGENTS.md` > `subagent.md` > `structure.md`；手册不复述 AGENTS | 三份文件各管一层，避免叠床架屋 |
| §8 | R-8.6 增第 7.5 项：手册存在、本次已复核、不在任何 `owned_paths` | 未复核的手册等于旧地图 |
| §10 | 新增 R-10.12：MERGE 用三条判据再判一次，把本次踩到的坑收进第 ⑥ 节 | 坑只写在报告里没人读；写进手册下一次自动生效 |
| §12 | 自检补手册生成/复核/注入方式两条 | 与 §12 其他项同标准 |

### v0.14 补充（轻量默认：成本与速度回摆）

| 位置 | 变更 | 原因 |
|---|---|---|
| §5 | R-5.1 触发线 3 文件/2 模块 → **5 文件/3 模块**；≤4 文件直接执行 | 用户实测：小改动走全流程，时间与 token 都是直接改的 5–8 倍 |
| §5/§7 | 小 Run 可省略独立 PRD 与 `report.md`（目标/验收/锚点写进 brief v1；报告由对话 5 行 + `state.checks` 代替） | 一次 3 任务 Run 的仪式产物占主会话输出的大头，小改动摊不平 |
| §7 | R-7.2 增第 5 条「小 Run 轻量产物」 | 把"可省"写成可执行规则，而非风格建议 |
| §8 | R-8.7 默认预算 8 → **6**；小 Run 预算 `min(任务数+1, 6)` | 实测单 Run 正常消耗 2–5 次；6 次足够且止损更快 |
| §10 | R-10.7 抽检数改为：小 Run 抽 1、failed/≥8 任务抽 2 | 全量复检是重复劳动 |
| §14 | 杠杆 7/9/11 同步新阈值 | 成本表必须与规则一致 |
| 包内 | `config.default.yaml` / `index.js` / `rules/*` / `README.md` / `test/index.test.mjs` 同步；版本 1.4.0 | 配置与规则一致才能生效 |

### v0.15 补充（设置页与子 agent 会话回收）

| 位置 | 变更 | 原因 |
|---|---|---|
| §4 | 新增 `subagent_cleanup { enabled, retention_hours: 24, max_sessions: 200 }` | 每个 Run 都留下一个子会话，长年累月无人回收 |
| §4 | 新增设置页说明：`Config` schema + `plugins.row.config` 页面，写入行 `config:` 即时生效 | 用户要求可配置、有默认、能在设置里改，而不是每次改 patch 重启 |
| 包内 | `index.js` 导出 `Config`（全字段 volatile）；`client.js` 设置页；`vendor/{schemastery,cosmokit}` MIT 副本；`readSessionHeader` / `pruneSubagentSessions`；所有注册改走 `ctx.effect` | 链接安装解析不到部署 schemastery，只能随包携带 |
| §12 | 自检补：设置页可保存且即时生效、清理只动 `origin: subagent` 且跳过活跃会话 | 与 §12 其他项同标准 |
| §4 | 设置页补一级选项卡 `settings.section`（id `subagent-orchestration`，order 12），与行 `plugins.row.config` 并存 | 用户要求「和设置内其他选项卡平级」 |

### v0.16 补充（触发只为并行加速）

| 位置 | 变更 | 原因 |
|---|---|---|
| §5 | R-5.1 重写：触发线 12 文件 / 4 模块，必须能拆出 ≥3 个互不依赖任务；串行链、决策调研、≤11 文件直接执行 | 用户实测：小任务走编排是直改的 5–8 倍成本，插件价值在并行而非多职能 |
| §7 | R-7.2 拆分依据改为「可并行的工作单元」，禁止按角色 / 视角拆任务；串行链不得编排 | 按职能拆出来的任务没有并行收益，只是多付上下文 |
| §7 | R-7.5 改为执行形态：默认 implementer，仅验证 / 检索需要时派生；取消角色占比自检 | 角色是提示词变体，不是分工目标 |
| §4 | `auto_plan_threshold` 默认 12 / 4，`multi_perspective_research` 关闭 | 与 R-5.1 一致 |
| §14 | R-14.2 与杠杆 7 同步到 11 文件以下直接做 | 阈值提高后成本保护口径同步 |
| 包内 | `index.js` / `config.default.yaml` / `client.js` / 规则五份 / README 同步；版本 1.6.0 | 配置、规则与设置页提示必须一致 |

### v0.16.1 补充（去掉接力）

| 位置 | 变更 | 原因 |
|---|---|---|
| §7 | R-7.3 改为全平级：`depends_on` 固定空，禁止拓扑分波；重叠写入 MUST 合并任务 | 依赖波=接力：后任务等前任务，慢且多付上下文 |
| §7 | R-7.4 改为合并而非串行：`serialize` 不得用于跨 agent 接力 | 串行只是把冲突变成等待 |
| §8 | R-8.2 改为单波上限：任务数 MUST ≤ `max_parallel`，超了报错而不是排队补位 | 补位=多波，每波都要主 agent 重新组装一次 |
| §7 | R-7.5 新增第 6 条：reviewer / researcher 不得作为下游接力任务 | 审查是串行步骤，不产生并行收益 |
| §9/§10 | R-9.3 / R-10.6 去掉 wave 表述，恢复点改为首个未完成任务 | 单波后不存在 wave 概念 |
| §14 | 新增杠杆 13：单波发出，禁止接力 | 每多一波多一轮往返与上下文重建 |
| 包内 | `rules/split.rules.md` §3/§4、`rules/subagent.template.md`、`rules/merge.rules.md` 同步；版本 1.6.1 | 规则与规格一致 |

### v0.17.0-alpha 补充（条件性模型配置与效率边界）

- `child_model` 为期望目标 `{provider:'', model:'', reasoning_effort:'inherit'}`；provider/model 必须成对出现，且只允许安全 ID 字符。校验失败时整组回退并报警。注意：设置页保存成功不代表子请求已实际采用该配置。
- 只有在新会话中原生 `subagent` 工具**公开并授权** provider/model/reasoning_effort 参数时，主 agent 才能逐次传入真实参数，并以实际回执核验 effective。否则应阻断、说明不支持，请用户选择继承或启用授权新会话。禁止通过提示词假冒 agentOptions，也禁止并发时改全局选路。旧 `role_model_map` 尚未绑定工具，保持兼容但不可宣称生效。
- 仅要文档/方案走 `plan_only`，不自动派发；串行依赖链直接执行。`blocked` 不自动重试；恢复需先核对存活子会话、已有产物与外部副作用，再决定是否重试；正常结果只读 Result Block 与按需证据。
- 1.7.0-alpha.0 尚缺宿主运行态模型回执、角色级隔离/自动 effective 采集、真实成对基准；这些是发布门槛，不得从单测通过推断已省成本或加速。实施细节见工作区 `.harness/prd/dsh-subagent-efficiency-design.md`。

### v0.17.0-alpha.1 补充（状态纯函数，不是运行态）

- `run-state.js` 暴露 schema_version 2 的 Run 状态纯函数：预留 dispatch 预算与并发槽位、`tasks[].assignments[]` 追加历史、乐观 `expectedRevision`、按 dispatchKey/agentId/receiptId 去重，blocked 不自动重试；failed/partial 仅在显式批准后才重新预留。缺失的 effective_execution 与 usage 存 null，不伪造回执。
- 该模块尚未绑定原生派发，没有单写者、原子持久化与崩溃恢复，费用也没有流式记账。设计 A5/A6 的可靠运行态、实际模型路由与效率基准仍是未完成门槛；27 项单测仅验证纯状态逻辑。

### v0.17.0-alpha.2 补充（离线基准汇总，不是实测）

- `scripts/compare-runs.mjs` 接收 direct/v1.6.2/candidate 三变体的每类三次真实成对记录。八类案例齐备、至少三类可并行、模型/思考/工作树/环境/缓存一致、质量通过且全部实际指标到位，这些是目标判定的前置条件。实际成本、墙钟与父输入缺失时保持 unknown，不以单测夹具伪装实测；中位数门槛 15%/20%/25% 见设计 §7.2。
- 采集格式与复核要求见 `docs/benchmark-protocol.md`。运行态模型回执、真实价格/用量数据、人工复核和正式发布仍未完成，32 项静态测试不能替代运行态验收。

### v0.17.0-alpha.3 补充（未启动的尝试不得伪造完成）

- `run-state.js` 的 `reserved` 尝试尚无 agent_id，不能结算为 `succeeded` 或 `partial`；启动前失败、阻断和取消仍能留下终态收据。该纯函数防线不等于原生工具回执或单写者持久化事务。33 项静态测试通过；真实路由与成本验收仍未完成。

### v0.17.0-alpha.4 补充（设置页面重组）

- 显示名「subagent 设置」，namespace/slot id `subagent-orchestration`、order 12、row key 和 loader id 均保持兼容。首页承载子模型与清理六字段；其余十六字段按触发与派发、预算与输入、文档与验收三组编排进二级页。两个入口共用控制器和 SettingsShell。
- 页内导航不丢草稿，保存仅 set 当前页 dirty 路径。恢复须显式确认，确认后仅 unset 本页公开路径，另一页、隐藏配置及宿主 allowlist 不受影响；读回继承值，不伪称源码默认。外部 revision 变更时保留草稿并暂停提交，载入最新或明确复核后方可恢复提交。失败同样保留草稿，并阻止重复提交。
- 字段范围、成对模型 ID 校验与 inherit 省略语义不变。Flash medium 历史值保留可见，但阻止提交该组合；不增加新推理档或动态模型目录。调度器、状态持久化与硬费用预算均不改动。
- 固定两文件构建图，生成经典 lazy factory，./client 导出构建产物。42 项静态测试不替代真实 GUI 视觉与动作验收；部署当前要求重启原进程并刷新。验收记录见 [settings-verification](<docs/settings-verification.md>)。

### v0.17.0-alpha.5 补充（覆盖 alpha.4 的静态目录边界）

- 用户需要系统自动选择提供方、联动模型，并按模型能力匹配思考强度。复用已有 `remote.session.modelCatalog()`，从 groups/models/reasoning.efforts 生成下拉框；"继承"始终表示省略参数，仅当模型声明支持时才显示 max，不按名称猜测能力。模型目录不等同于子代理 allowlist。
- 切换提供方时清空旧模型并恢复继承思考档；加载或刷新不改动现有草稿。空目录、远程失败、部分失败及历史不支持值均须展示；历史值保留但不可提交无效路由。刷新通过 generation 机制防止旧响应覆盖新数据，提交前读取当前目录再次验证。
- normalizeConfig 不再丢弃安全的 max/off/其他宿主档位 ID；此处仅做安全标识与成对路由校验，实际能力仍由宿主派发检查。无思考能力的模型只允许继承。
- 45 项静态测试全部通过，覆盖 max 保存、防静默回退、能力联动、非思考模型、失败与过期响应等场景。真实浏览器与子请求回执验收不以单测替代；不扩展调度、预算或 allowlist。

### v0.17.0-alpha.6 补充（激活容错，覆盖 alpha.5 的失败面）

- 真实 Web 壳报 `web boot: 1 entry did not activate / dsh-subagent-kerze: failed`。壳的 boot 审计把 `fiber.state === 3` 显示为 `failed`，语义是 client half 的 `apply` 抛了异常；浮层只显示 entry 名并丢弃 `fiber._error`，宿主进程 stdio 为管道，无法从后端取到该异常文本。
- `apply` 改为逐步容错：locale 服务、`remote.session`、两次 locale 注册、`locale.bind`、`configForms.get`、两个 slot 注册各自 `try/catch` 收集失败，任何一步失败都不再抛穿激活。`locale` 服务缺失时退化为恒等翻译；同一 locale 命名空间重复注册按已注册处理。
- 一级设置页不再经 `configForms.whileServed` 包裹，直接 `slots.inject('settings.section', …)` 注册；宿主未提供该命名空间时页面自行显示不可用状态，而不是整块消失。
- 失败可见性取代静默：每条捕获错误 `console.error`，并在 `document.body` 追加 `[data-dsh-subagent-error]` 只读红框（label + stack），供用户直接回传。
- 新增三项回归测试（slot 注册抛错不逸出 `apply`、configForms 不可用仍激活并上报、locale 缺失退化为恒等翻译），共 48 项静态测试。仍未取得真实浏览器渲染/交互证据；宿主在激活时缓存 client bundle 字节，改动必须重启进程后刷新才生效。

### v0.17.0-alpha.7 补充（真实根因：读嵌套服务须注入根服务）

- alpha.6 页面红框已确认是真实错误：`remote.session service: Error: cannot get property "remote" without inject`。Cordis 的 `inject` 中声明 `remote.session` 仅保证该路径可用，**不代表 `ctx.remote` 可读**；读取未注入的根服务会抛错，`apply` 失败即表现为 Web boot 的 `<id>: failed`。
- 修正：`inject` 改为根服务 `['slots','configForms','locale','remote']`；`remote.session` 惰性解析（页面打开/刷新时再读），缺失时回退 `ctx.get('remote.session')`，两者都无则模型目录降级为「宿主未提供模型目录」，不阻塞激活。
- 其余容错保持不变：`configForms.get`、两层 slot 注册、locale 注册与 `bind` 逐步 `try/catch`，失败写入 `[data-dsh-subagent-error]` 红框并 `console.error`。
- 测试的 mock ctx 改为严格 Proxy，像真实 Cordis 一样拒绝未声明根服务的属性读取，并断言 `inject` 含 `remote`；48 项静态测试通过。真实浏览器验收仍待重启后复核。

### v0.17.0-alpha.8 补充（根服务与嵌套路径分别设闸）

- alpha.7 重启后页面可渲染，但模型目录报 `unavailable: cannot get property "remote.session" without inject`。Cordis 的 `inject` 校验对**根服务**与**嵌套路径**分别生效——`remote` 只放行 `ctx.remote`，读 `ctx.remote.session` 还需 `remote.session` 在同一 `inject` 列表里。`@deepseek-ai/dsh-client-ui-model-selection` 的 `inject` 同时含两项，与之一致。
- `inject` 定为 `['slots','configForms','locale','remote','remote.session']`；`readSession()` 先试 `ctx.remote?.session`（异常吞掉），再回退无闸的 `ctx.get('remote.session')`，两者皆无才让模型目录返回 `unavailable`，不阻塞激活与页面渲染。
- 测试的严格 inject 代理扩展到嵌套路径：`property === 'remote'` 时返回子代理，读 `session` 要求 `inject` 含 `remote.session`，与真实行为一致；并断言 `remote` 与 `remote.session` 均在 `inject` 中。
- 48 项静态测试通过；真实浏览器验收仍须重启进程后刷新（宿主在激活时缓存 client bundle 字节）。

### v0.18.0-alpha.2 修订

默认并发上限和每次 Run 派发预算同步调整至 8，保留用户覆盖和已冻结的 Run 配置。

### v0.18.0-alpha.1 修订

- 新配置在下一次提示渲染读取，已派任务仍按快照。路由必须成对，inherit 省略档位。只有明确识别子会话时才缩短为子任务提示，否则保留主流程与子代理退出条件。
- v1 只读核对，v2 按 revision 整批预留，拒绝混合重放。仅确认终止且获得批准后才能在限额内重派 failed/partial；blocked 不自动重试。纯函数不写盘、不执行宿主调用。
- 仅统计最后一次种子边界之后的事件。API 估算、订阅等值与合计分开；端到端耗时包含间隔，另列父活跃时间。新旧口径不混比。

### v0.17.0-alpha.9 补充（基准采集与自动子路由）

- 新增 `scripts/collect-metrics.py`：读取多帧 zstd 会话日志（`ZSTD_findFrameCompressedSize` 逐帧解压，Node 原生仅处理首帧）及 `storages/cost-meter/ledger.json` 的 `days[date].sessions[]`（逐会话 `cost`/`costCny`，`days[date]` 仅提供聚合），输出 `compare-runs.mjs` 记录。父输入仅统计父会话；子会话只计入总成本与 `evidence.all_*`。日志缺失、台账行缺失、父会话混用路由，一律退出码 2——不估算，不填零。
- 自动子路由受宿主边界约束：`tool-subagent` 仅存在于 agent preset 内部（profile 层 214 条 entry 无此 row），而 patch 对已有 row 的 `config` 是整体替换、不做深合并，未命中 target 只告警跳过；`ToolGuard` 能否决但不能改写参数。所以「自动路由」只能在 preset 内 `tool-subagent` row 上配 `agentOptions`，且该值是**最低优先级默认**——逐次显式参数仍可覆盖，`assertAllowedModelSelection` / `preflightChildLlmRoute` 照常校验会话 allowlist 与提供方能力。
- 本机仅对 `preset-standard` 的 `tool-subagent` 增加了 `agentOptions: {provider: deepseek-official, model: deepseek-flash, reasoningEffort: max}`，`tool-subagent-fork` 保持继承。经 `--dump-config` 确认，组合树中该配置仅一处。preset 在会话创建时挂载，改动需重启后对新会话生效。

