# 技能：PLAN — 澄清与 PRD

加载时机：用户要求先出方案（仅要文档为 plan_only，不自动派发）或生产改动满足编排收益门。

## 进入条件

自动进入 PLAN 同时要求：生产任务；达到文件或模块阈值；至少 3 个独立、不重叠的写任务且并发上限允许。默认 10 文件/4 模块、12 文件/2 模块过规模门，11 文件/3 模块不过；规模达标不能替代独立性。显式要求并行也不豁免独立性。

仅要求交付文档/方案时走 `plan_only`：只写用户要的文件（未要求 PRD 时不强制八节），不创建 Run、锁、TaskSpec，不在完成后自动派发；用户另行授权实现才评估并行收益。

IDLE，或上一 Run 已 REPORT / 取消。已有 active Run → 先让用户取消或等待（MUST NOT 并行两个 Run）。

## 1. 前置澄清（`clarify.enabled=true`，R-5.0）

逐项核对五要素：① 目标 ② 范围边界（改哪 / 不改哪）③ 验收口径 ④ 技术栈与依赖约束 ⑤ 优先级。

- 缺任一 → MUST 先问；题数 ≤ `clarify.max_questions`（默认 3），每题 2–4 个候选 + 「其他」，MUST NOT 一次抛一长串。
- 五项齐全 → MUST NOT 问，直接进第 2 步。
- 用户说「别问了直接干」→ 跳过并记 `skip_reason`，未澄清项 MUST 列进报告。

答案写入 PRD「已澄清」节，逐条标 `clarify#<n>`；改变派发契约的条目按 `subagent-orchestration-split` 的 R-7.6 落入 Brief 固定字段。

## 2. 写 PRD

路径 `.harness/prd/<slug>.md`。八节齐全，缺任一 MUST NOT 进入 AWAIT_CONFIRM（小 Run 例外见本节末）：

1. **目标与非目标** — 一句话目标 + 明确不做什么。
2. **现状与约束** — 已定位的文件 / 模块 / 外部依赖；未确认的标「待核实」。
3. **硬约束段** — 逐条列出，每条标来源：`用户原话` / `PRD §x` / `代码事实:<path>:<line>`。无来源的硬约束 MUST NOT 写入。
4. **已澄清** — `问题 | 结论 | 影响 | clarify#n`；未启用澄清时省略此节。
5. **方案主体** — 分节书写，**每节一个拆分锚点**，标题格式 `### A<n> 标题`。
6. **拆分锚点清单表** — `锚点ID | 一句话目标 | 执行角色（默认 implementer）| 预估影响文件 | 依赖锚点`。
7. **全局验收标准** — 可判定；SHOULD 附 `evidence: <path>#L<start>-L<end>` 入口。
8. **风险与开放问题**。

**小 Run 例外**：`run_scale: small` 时 MAY 不写独立 PRD；目标 / 非目标 / 验收 / 锚点清单 MUST 等价写进 `brief.v1.md` 的对应字段（每条带来源），并在 `tasks.md` 表里引用锚点。省略 PRD 时，R-5.5 的回填对象改为 brief。

## 3. 边界

- PRD 只描述方案，不是派发清单（R-5.3）；锚点 MUST NOT 直接派发，必须经 SPLIT 二次拆分。
- PLAN 阶段 MUST NOT 修改业务代码；只允许读文件与写 PRD。
- 用户在本轮对话里提出、但未落入 PRD 硬约束段的要求 MUST 回填（R-5.5）；存在未回填约束时 MUST NOT 生成 Brief、MUST NOT 派发。

## 4. 出口

打印一行：`PRD 已就绪：<路径>｜锚点 N 个｜确认开始执行？`；小 Run 打印 `Brief v1 已就绪：<路径>｜任务 N 个｜确认开始执行？`

- `confirm_mode=prd_only`：收到确认后进入 SPLIT，并直接接着 DISPATCH，中途不再打断。
- `confirm_mode=prd_and_split`：SPLIT 后打印 TaskSpec 总表，等第二次确认。
- `PAUSED=true` 时不接受任何确认；唯一例外是预算耗尽置位的 PAUSED，只接受「加预算」「收尾」。
