# 效率基准采集与汇总协议（1.7.0-alpha.13）

## 采集边界

设计来源：工作区 `.harness/prd/dsh-subagent-efficiency-design.md` §7.2。此工具只计算**人为提供的、可比的真实记录**；它不从子请求抓取价格或用量，也不证明模型路由已生效。`test/compare-runs.test.mjs` 的所有数字均为合成夹具，不可当成实测结论。

执行前固定模型和思考强度，独立隔离三组工作树并随机排列 `direct`、`v1.6.2`、`candidate` 的执行顺序；对八类任务各做至少三组匹配重复。运行结果从父子实际账单汇总到 `total_cost_yuan`（含规划、重试和验收）、从父会话活跃轮次的时间并集到 `wall_ms`、主 agent 累计请求输入到 `parent_input_tokens`。用户审批等待另记在原始证据中。缺失的实际用量填 `null`，**禁止**填零或估算冒充；每条记录需有原始回执、价格快照、工作树指纹、验收命令、脱敏日志路径以备人工复核。`quality_pass` 是固定验收套件结果，预期权限拒绝可标 true，但需记录判定依据。

八类 `case_id`：`small-fix`、`independent-three`、`cross-file`、`serial`、`long-build`、`access-block`、`deterministic-failure`、`recovery-retry`。仅确实可并行拆成独立写面的 case 才标 `parallel_eligible: true`；同一匹配组三种 variant 必须一致。至少三种适合并行的 case 各有三组匹配样本，才评估发布目标。小任务另对 direct 做中位数差异，不能拿便宜模型的收益冒充架构优化。cold/warm 缓存分别标注，比较组必须匹配。

## 单条 JSON 记录格式

整个文件是 JSON 数组，每条记录字段如下（示例数值只是结构示范，**非测量结果**）：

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
  "total_cost_yuan": null,
  "wall_ms": null,
  "parent_input_tokens": null
}
```

按 `(case_id,repetition)` 分组，必须各有 `direct`、`v1.6.2`、`candidate` 三条；`model_key`、`reasoning_effort`、`workload_hash`、`environment_key`、`cache_mode`、`parallel_eligible` 必须一致，否则拒绝比较。`repetition` 只是匹配编号，不能重用旧任务的输出。

运行：`node scripts/compare-runs.mjs <records.json>`。输出是 JSON；错误以退出码 2 拒绝。缺样本、验收失败、三种变体中任何已配对记录缺少指标或实际思考档时，`meets_targets` 为 null；`inherit` 和 `unknown` 都不视作已知思考档。仅在全部八类各三组、至少三个并行适用类别各三组、全部质量通过且指标完整时，才分别与设计目标 15%/20%/25% 比较。指标是**每个匹配组相对 v1.6.2 的下降比例之中位数**，并非声称统计显著性；结果 `targets_met_with_reported_data` 只是计算结论，绝非自动发布许可。人工仍需审查控制变量、质量、价格、缓存、随机顺序、异常和真实子请求路由回执。

## 采集：从真实会话取一条记录

`scripts/collect-metrics.py` 把一次 Run 的会话日志与 cost-meter 台账转成上面的记录，避免手抄数字：

```
python3 scripts/collect-metrics.py \
  --case small-fix --variant candidate --repetition 1 \
  --cache-mode warm --environment-key dev-flexnet-0.2.1 --workload-hash <commit> \
  --parent session-<父> --child session-<子> --child session-<另一个子> \
  --quality-pass [--parallel-eligible]
```

- 数据源默认是当前用户目录下的 `~/.dsh/sessions/<workspace-slug>/<sessionId>/session.v4.jsonl.zstd` 和 `~/.dsh/storages/cost-meter/ledger.json`；可分别用 `--sessions-root`、`--ledger` 指定。采集器用 `libzstd` 逐帧解码；台账的 `days[date].sessions[]` 存会话费用，`days[date]` 仅是聚合。不同 DSH 版本的存储格式可能不同。采集时使用获准读取的本地数据，不公开原始会话或台账。
- 只使用专门为该次基准创建且已结束的父、子会话，勿混入其他任务；不同日期的台账会按会话累计。`parent_input_tokens` 只取父会话输入；任一助手消息缺失输入计数即记 `null`；宿主只在必要时记录请求头，不用请求头条数推断调用次数。子会话计入 `evidence.all_*` 与总成本，不计入父输入。
- 成本按日期汇总父子会话 `costCny`，USD 明细另记；任何一行缺该货币金额，整项为 `null`，明确记录的 0 才算 0。
- `wall_ms` 按 `data.turn` 配对后取时间区间并集：排除空闲间隔，重叠只计一次；没有轮次则为 `null`。首尾跨度与轮数只作证据，不补作耗时。
- 拒绝缺失或重复会话、缺失台账行、损坏 zstd/JSON、未闭合轮次和混合父路由（退出码 2）；不会输出部分记录。实际思考档未披露时记录 `null`。
- 自检需 Node.js 22.15+、Python 3 与 libzstd；采集回归使用合成日志和台账，不是实测。
