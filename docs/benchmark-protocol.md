# 效率基准采集与汇总协议（1.8.0-alpha.1）

## 采集边界

设计来源：工作区 `.harness/prd/dsh-subagent-efficiency-design.md` §7.2。本工具仅计算**人为提供的、可比的真实记录**，不从子请求抓取价格或用量，也不证明模型路由已生效。`test/compare-runs.test.mjs` 中所有数字均为合成夹具，不可作为实测结论。

执行前须固定模型与思考强度，独立隔离三组工作树，随机排列 `direct`、`v1.6.2`、`candidate` 的执行顺序，对八类任务各做至少三组匹配重复。运行结果按以下口径汇总：父子 API 估算归入 `total_cost_yuan`（含规划、重试和验收，并非实际扣款），全组首轮开始至末轮结束的跨度归入 `wall_ms`，主 agent 累计请求输入归入 `parent_input_tokens`。用户审批等待另记在原始证据中。缺失的实际用量填 `null`，**禁止**填零或估算冒充。每条记录需附原始回执、价格快照、工作树指纹、验收命令及脱敏日志路径，以备人工复核。`quality_pass` 为固定验收套件结果，预期权限拒绝可标 true，但须记录判定依据。

八类 `case_id`：`small-fix`、`independent-three`、`cross-file`、`serial`、`long-build`、`access-block`、`deterministic-failure`、`recovery-retry`。仅确实可并行拆成独立写面的 case 才标 `parallel_eligible: true`，同一匹配组内三种 variant 必须一致。至少三种适合并行的 case 各有三组匹配样本，方可评估发布目标。小任务另对 direct 做中位数差异，不能拿便宜模型的收益冒充架构优化。cold/warm 缓存分别标注，比较组必须匹配。

## 单条 JSON 记录格式

文件整体为 JSON 数组，每条记录的字段结构如下（示例数值仅做结构演示，**非实测结果**）：

```json
{
  "case_id": "independent-three",
  "repetition": 1,
  "variant": "candidate",
  "parallel_eligible": true,
  "model_key": "deepseek-official/deepseek-flash",
  "reasoning_effort": "high",
  "workload_hash": "同一输入与验收夹具的指纹",
  "environment_key": "包含宿主版本和价格快照的标识",
  "cache_mode": "cold",
  "quality_pass": true,
  "cost_basis": "api-estimate",
  "total_cost_yuan": null,
  "wall_ms": null,
  "parent_input_tokens": null
}
```

按 `(case_id,repetition)` 分组时，每组必须同时包含 `direct`、`v1.6.2`、`candidate` 三条记录；`model_key`、`reasoning_effort`、`workload_hash`、`environment_key`、`cache_mode`、`parallel_eligible` 六项须完全一致，不一致则拒绝比较。`repetition` 仅用于匹配编号，不得复用旧任务的输出。

运行方式：`node scripts/compare-runs.mjs <records.json>`。输出为 JSON，错误时以退出码 2 拒绝。若出现样本缺失、验收未通过、三种变体中任一已配对记录缺少指标或实际思考档等情况，`meets_targets` 置为 null；`inherit` 和 `unknown` 均不视为已知思考档。只有当全部八类各三组、至少三个并行适用类别各三组、质量全部通过且指标完整时，才分别与设计目标 15%/20%/25% 做对比。所报指标是**每个匹配组相对 v1.6.2 的下降比例之中位数**，不代表统计显著性；结果 `targets_met_with_reported_data` 仅为计算结论，不构成自动发布许可。人工审查仍须覆盖控制变量、质量、价格、缓存、随机顺序、异常以及真实子请求路由回执。

## 采集：从真实会话取一条记录

`scripts/collect-metrics.py` 将一次 Run 的会话日志与 cost-meter 台账直接转为上述记录，省去手抄数字的环节：

```
python3 scripts/collect-metrics.py \
  --case small-fix --variant candidate --repetition 1 \
  --cache-mode warm --environment-key dev-flexnet-0.2.1 --workload-hash <commit> \
  --parent session-<父> --child session-<子> --child session-<另一个子> \
  --quality-pass [--parallel-eligible]
```

- 数据源默认取当前用户目录下的 `~/.dsh/sessions/<workspace-slug>/<sessionId>/session.v4.jsonl.zstd` 和 `~/.dsh/storages/cost-meter/ledger.json`，也可分别通过 `--sessions-root`、`--ledger` 指定路径。采集器调用 `libzstd` 逐帧解码；台账中 `days[date].sessions[]` 保存会话费用，`days[date]` 仅做聚合。需注意，不同 DSH 版本的存储格式可能存在差异。采集时只使用获准读取的本地数据，不公开原始会话或台账内容。
- 仅使用为该次基准专门创建且已结束的父、子会话，不混入其他任务。不同日期的台账按会话累计。`parent_input_tokens` 只取父会话输入；若任一助手消息缺失输入计数，则记为 `null`。宿主只在必要时记录请求头，不用请求头条数推断调用次数。子会话计入 `evidence.all_*` 与总成本，但不计入父输入。
- `cost_basis: api-estimate` 按日汇总 `apiCostCny`。合计 `costCny` 记入 `evidence.combined_yuan`，差额记入 `subscription_equivalent_yuan`，不视为扣款。缺字段记 `null`，不能用合计补 API。旧版无口径标记的数据只能单独比较。
- `wall_ms` 取父子最早轮次开始到最晚结束的跨度，包含等待，任何会话无轮次则未知。`evidence.parent_active_ms` 只取父轮次区间并集，排除空闲。
- 有 `session/end-seed` 时只统计最后一个标记之后的数据，要求有毫秒 `createdAt`；检测到早于创建的请求、消息或轮次则拒绝。旧日志无边界和创建时间时，只可使用人工确认无继承的独立会话。
- 以下情况直接拒绝（退出码 2）：缺失或重复会话、缺失台账行、损坏的 zstd/JSON、未闭合轮次、混合父路由。不会输出部分记录。实际思考档未披露时记录 `null`。
- 自检环境要求 Node.js 22.15+、Python 3 与 libzstd；采集回归使用合成日志和台账，非实测数据。
