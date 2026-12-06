# 历史 Run 示例（早期协议，不要照此派发）

当前协议禁止依赖接力和波次派发，也不使用下文的 `backgroundMode` 工具参数。请读[现行入门示例](<first-run.md>)。

> 场景：给一个 TypeScript CLI 项目加 `--json` 输出并更新文档。改动 4 个文件、涉及 2 个模块 → 命中「何时启用」第 2、3 条。

## 0. 用户

> 给 `dsh-cli` 加 `--json` 输出，帮助页和 README 一起更新。

## 1. PLAN · 澄清

五要素核对：目标 ✅（加 `--json`）、范围边界 ✅（4 个文件）、验收口径 ❌、技术栈 ✅、优先级 ✅。

验收口径还差一项，直接问：

> 验收口径确认一下：`--json` 要求「所有子命令都支持」，还是「先支持 `run` 与 `status`」？
> A. 全部子命令 B. 先 run/status（其他）

用户选 B。PRD 写入「已澄清」：`json 先覆盖 run/status 两个子命令 | 影响 T01 与 T02 | clarify#1`。

## 2. PRD（节选）

```md
### A1 输出层 JSON 序列化
### A2 命令注册层接线
### A3 文档与帮助

| 锚点ID | 一句话目标 | 建议角色 | 预估影响文件 | 依赖锚点 |
|---|---|---|---|---|
| A1 | 提供 JSON 序列化工具 | implementer | src/output/json.ts | — |
| A2 | run/status 支持 --json | implementer | src/commands/run.ts, status.ts | A1 |
| A3 | 更新 README 与 --help | writer | README.md, src/help.ts | A1 |
```

打印：`PRD 已就绪：.harness/prd/dsh-cli-json.md｜锚点 3 个｜确认开始执行？`

## 3. SPLIT（小 Run，3 个任务）

```
T01 implementer  src/output/json.ts 序列化工具        depends: []      → .harness/runs/20261014-1/T01/
T02 implementer  run/status 接线 --json              depends: [T01]   → .harness/runs/20261014-1/T02/
T03 writer       README + help 更新                  depends: [T01]   → .harness/runs/20261014-1/T03/
run_scale: small（3 任务）→ budget = 3 + 2 = 5，写入 state.json.budget
```

Brief v1（节选，每条带出处）：

```md
summarized_through: 用户第 1 条消息
# 目标
新增 --json，先覆盖 run 与 status（来源：用户原话 / clarify#1）
# 非目标
不改其他子命令（PRD §A2）
# 硬约束
- 输出必须是合法 JSON，不含日志行（来源：用户原话）
- 不新增运行时依赖（来源：代码事实:package.json:12）
# 验收标准
- `dsh run --json` 输出可被 `node -e 'JSON.parse(...)'` 解析（PRD §7）
```

生成后对账 PRD 目标 / 非目标 / 硬约束，结论写在总表末尾。

`structure.md` 七章节写出后，`git status --porcelain` 确认 `.gitignore` 已含 `structure.md`（幂等）。

## 4. DISPATCH · 第一个 wave

ready 置为 T01 一个，`min(1, 8) = 1`，同一步骤内发出 1 个 `subagent` 调用（`backgroundMode: one-shot`、`run_in_background: true`），`state.json.dispatches = 1`。

T01 的提示词（自包含，不依赖对话上下文）：

```
## 全局（Brief 全文，逐字复用）
<brief.v1.md 内容>

## 本任务
任务：T01｜锚点：A1｜角色：implementer
目标：实现 src/output/json.ts，提供 serialize(value) 与稳定字段顺序
上游结果：无
输入切片：
- prd:A1
- src/output/index.ts:1-40
写权限：.harness/runs/20261014-1/T01/、src/output/json.ts
禁区：structure.md、.harness/prd/**、其他任务产出
交付物：
- src/output/json.ts
- .harness/runs/20261014-1/T01/selftest.md
## 返回格式（Result Block，YAML，不要额外解释）
task_id: T01
status: succeeded | failed | partial
deliverables: [...]
summary: <≤150字>
open_issues: []
acceptance_check:
  - item: <验收项>
    passed: true
    evidence: <path>#Lx-Ly
```

T01 返回：

```yaml
task_id: T01
status: succeeded
deliverables: [src/output/json.ts, .harness/runs/20261014-1/T01/selftest.md]
summary: 新增 serialize()，稳定键序，3 个单测通过；未处理循环引用，已在 open_issues 标注。
open_issues: [循环引用未处理]
acceptance_check:
  - { item: 导出 serialize, passed: true, evidence: src/output/json.ts#L1-L24 }
```

## 5. 第二个 wave

T02、T03 的依赖已结束，ready = 2，同一 step 并发发出；`dispatches = 3`。下游注入只给 T01 的路径 + ≤200 字摘要 + `status`，不给全文。

## 6. MERGE

- 越界检测：`git status --porcelain` 对照，无越界。
- 抽检：3 个任务全 succeeded 且 <8，按规则跳过，不额外消耗 token。
- PRD 锚点表回填：A1 done / A2 done / A3 done，附 task_id 与路径。
- 结构回写：新增 `src/output/json.ts`，目录职责表与「改动落点」各加一行，记 `verified_at_run`。
- 报告 `.harness/runs/20261014-1/report.md` 九项齐全。

对话只回：

> Run 完成：3/3 成功，预算 3/5。
> 新增 src/output/json.ts；run/status 已支持 --json；README 与 --help 已更新。
> 遗留：循环引用输出会抛错（T01 open_issues），不影响本次验收。
> 报告：.harness/runs/20261014-1/report.md
