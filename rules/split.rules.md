# 技能：SPLIT — TaskSpec、Brief、structure.md

加载时机：PRD 已确认（或用户跳过确认直接要求实现），准备拆任务。SPLIT 的全部产物齐备才允许 DISPATCH。

## 1. TaskSpec schema（R-7.1）

每个任务一段 YAML + 正文指令：

```yaml
id: T01
anchor: A1
role: researcher            # role_pool 推荐名，或 custom:<名字>
role_spec: ""               # role=custom:* 时必填：一句话职责
goal: <一句话，完成与否可判定>
brief: brief.v1             # 派发时使用的 Brief 版本
updates_structure: false    # 唯一允许写 structure.md 的文档任务置 true
inputs:                     # 只读上下文
  - path/to/file:120-180    # 切片；inject_slices=true 时生效
  - prd:A1
owned_paths:                # 独占写入路径，越界即违规
  - .harness/runs/<run_id>/T01/
forbidden_paths:
  - structure.md            # 所有任务都必须列（R-7.11）
depends_on: []
deliverables:               # 必须落盘的文件清单
  - .harness/runs/<run_id>/T01/findings.md
acceptance:                 # 可机检或可人检的硬条件
  - <条件>（evidence: <path>#L<start>-L<end>）
```

## 2. 拆分规则（R-7.2）

1. 拆分依据是**可并行的工作单元**：任务之间写入路径不重叠、无先后依赖；MUST NOT 按角色 / 视角 / 职能拆任务。锚点内含 ≥2 个互不重叠的写入面时 MUST 拆。任务链天然串行（后任务需要前任务产出）时 MUST NOT 编排——直接执行，没有并行收益。
2. 单个 TaskSpec 应能在**一次** sub agent 调用内完成；预计需要多轮长程推理 → MUST 继续拆细。
3. 任务数 MUST 落在 3–6（默认粒度）：3–5 为**小 Run**（12+ 文件但只能拆成 3–5 块、目标单一）。确需 7–20 个时必须同时满足：PRD 逐条写明为何不可合并；已获用户确认。<3 说明不值得编排（直接执行），>20 说明 PRD 粒度失控（先合并锚点）。
4. 小 Run MUST 在 TaskSpec 总表与 `state.json` 中标 `run_scale: small`；角色默认全部 implementer（R-7.5）；预算按 R-8.7 第 7 条缩放为 `min(任务数 + 1, 6)`；报告可精简或省略（见 merge 技能）。
5. 小 Run 轻量产物：MAY 省略独立 PRD（目标/验收/锚点写进 brief v1）与 `report.md`；`brief.v1.md` + `state.json` + `structure.md` 必交。

## 3. 依赖与冲突（R-7.3 / R-7.4）

- 所有任务 `depends_on: []`，MUST 同一步全部发出；MUST NOT 分波、排队或等前一个返回——多波就是接力。
- `owned_paths` MUST 互不重叠；重叠时 MUST 收回一个任务或合并成一个 TaskSpec；仍无法消除 → 直接执行、不编排。
- 需要前任务产出的任务链 MUST NOT 编排（R-5.1 已排除串行链）。`conflict_policy` 仅兼容保留，`serialize` MUST NOT 用于跨 agent 接力。

## 4. 角色（R-7.5）

- `role_pool` 是**执行形态目录**，不是分工要求；触发编排的动机是并行加速，不是覆盖职能。
- 默认所有任务用 `implementer`；只有任务本身需要独立验证（`reviewer`）或外部检索（`researcher`）时才派生其他角色；MUST NOT 为「多职能」而造任务或拆锚点。
- `allow_custom_roles=true` 时 MAY 派生 `custom:<名字>`，MUST 自带三件套：`role_spec`（一句话职责）、可判定的 `acceptance`、`deliverables` 清单；缺任一项即 SPLIT 未完成。
- 角色分布不作验收项；同一 Run 默认单一实现角色，报告写明实际用了哪些角色及原因。
- `reviewer` / `researcher` MUST NOT 作为接力的下游任务（等 implementer 产出再派）；审查由主 agent 在 MERGE 后按 R-10.8 处理，或单独派一次只读 reviewer（不计并行收益、写明理由）。
- 角色默认只决定提示词变体；`role_model_map.enabled` 时按 R-7.14 追加 `agentOptions`（见 `subagent-orchestration-subagent`）。

## 5. Brief（`brief.enabled=true`，SPLIT 必交）

路径 `.harness/runs/<run_id>/brief/brief.v1.md`，每 Run 一份，SPLIT 结束时生成。

固定七字段，缺任一 MUST NOT 进 DISPATCH：目标 / 非目标 / 硬约束 / 验收标准 / 术语与命名 / 技术上下文（栈、版本、可用命令）/ 全局禁区。

- 篇幅 ≤ `brief.max_chars`（默认 1200 字）。
- **每条硬约束标出处**（`PRD §x` / `用户原话` / `代码事实:<path>:<line>`）；无出处者 MUST NOT 写入。
- 生成后 MUST 与 PRD 的「目标 / 非目标 / 硬约束」逐条对账，结论写入 TaskSpec 总表末尾。
- 只读冻结：开始派发后 MUST NOT 修改，确需修改走第 6 节升版流程。

### 6. Brief 增量与版本（`brief.increment=true`）

1. **水位线**：文件头记 `summarized_through: 用户第 N 条消息`（按用户消息序号计，不按 step）；每次派发前只扫描该水位线之后的内容，扫完更新水位线。
2. **三条判据**——只有改变派发契约的内容进入 Brief：

   | 用户消息改变了 | 动作 |
   |---|---|
   | 约束（别 / 不要 / 必须 / 只能 / 禁止） | 必入 Brief，并回填 PRD |
   | 范围（路径、模块、接口、文件） | 必入 Brief |
   | 验收标准（怎么算完成） | 必入 Brief |
   | 其余（背景、闲聊、提问、确认） | 不入 Brief，仅推进水位线 |

3. 追加后升版为 `brief.v2.md` 等；派发时把当时版本快照进 `brief/`，报告记录 `T05 ← brief.v2`。
4. 只追加不静默重写；修改既有条目 MUST 标 `amended: <原因>`。
5. 新版本只对尚未派发的任务生效，已派发任务不回改。
6. 追加内容与已派发任务语义冲突 → 视为需求变更，MUST 置 `PAUSED` 交用户裁决，MUST NOT 自动合并。
7. 超 `max_chars` → MUST 回填 PRD 并建议把 Run 拆成两次，MUST NOT 继续追加。

## 7. structure.md（`structure.enabled=true`，DISPATCH 必交前置）

**时机**：PRD 已确认 **且** 全部锚点被 TaskSpec 覆盖；用户跳过确认时同样在首次派发前写出。

**七章节**（缺任一即未完成）：
1. 一句话定位
2. 入口与启动方式
3. 目录 / 文件 → 职责 映射表
4. 依赖方向（`A → B` 表示 A 依赖 B；标注禁止反向的边）
5. 关键不变量（改这里必须满足什么）
6. 已知的坑
7. 本次改动落点（PRD 锚点 → 文件）

- ≤ `structure.max_lines`（默认 150）；它是地图不是说明书。
- 主 agent 亲自定稿；可先派 readonly scout 写 `.harness/runs/<run_id>/structure.draft.md`，回 ≤200 字摘要 + 草稿路径。
- 根 `structure.md` 始终最新；每次生成 MUST 在 `.harness/runs/<run_id>/structure.md` 留快照，文末维护 ≤5 行变更历史（日期 / run_id / 改了什么），记 `last_verified_at` 与 `verified_at_run`。
- 生成时 MUST 幂等确保根 `.gitignore` 含且仅含一行 `structure.md`；`.harness/` 的忽略由用户自行决定，插件 MUST NOT 代加。
- 陈旧地图不得用于 review 判定：发现与代码不符 MUST 先修图并标注原因。
- 与 `AGENTS.md` 分工：AGENTS 管「怎么干活」，结构图管「代码怎么组织」；用「见 AGENTS.md §X」引用不复述；冲突以 AGENTS 为准并在报告列出。

## 7.5 subagent.md（`subagent_guide.enabled=true`，DISPATCH 必交前置）

项目根的 `subagent.md` 是给**子 agent**的操作手册；`structure.md` 回答"代码怎么组织"，手册回答"怎么在这栋楼里干活"。首次派发前 MUST 检测：

- **不存在**：`auto_create=true` → 主 agent 依据代码事实生成 v1；`false` → PAUSED 请用户提供。
- **存在**：按三条判据复核——① 命令/脚本变了（对比 `package.json` scripts）② 目录/入口变了（对比 `structure.md`）③ 上次 Run 的 failed 根因未收录。任一命中才改正文、`version + 1`、追加一行历史；都不命中只刷新 `last_verified_at` / `verified_at_run`，MUST NOT 重写。
- **七节固定结构**：环境 / 命令表（**每条自带正确 cwd**）/ 项目特有约定 / 测试要求 / 禁区（含 `structure.md`、`subagent.md` 自身）/ 常见坑（标来源）/ 子 agent 纪律（`edit` 优先、只写 `owned_paths`、命令先 `cd`、只回 Result Block）。≤ `max_lines`（默认 120 行），每条事实带出处。
- **写入权**：`subagent.md` MUST 进所有任务 `forbidden_paths`（例外：`updates_subagent_guide: true` 文档任务）；`gitignore: true` 时幂等写一行；每次 Run 快照到 `.harness/runs/<run_id>/subagent.snapshot.md`。
- **派发只传路径**：提示词写 `subagent.md` 路径并要求先 `read`，MUST NOT 整段粘贴（重复付费）；读不到时按 Brief 继续并记 `guide_read: false`。

## 8. 锚点覆盖矩阵（`coverage.required=true`）

写 `state.json.anchors`：`{ "<anchor_id>": { "tasks": ["T01"], "status": "pending" } }`。

- SPLIT 完成时任一锚点 `tasks` 为空 → SPLIT 未完成，MUST NOT 进 DISPATCH。
- MERGE 按任务状态回写（全 done → done；含 partial → partial；含 failed → failed）。
- PRD 回填与 `report.md` 锚点表 MUST 由这份数据渲染，禁止两处各写一份。

## 9. 出口

打印 TaskSpec 总表：`编号｜角色｜一句话目标｜依赖｜产出路径｜Brief 版本`（小 Run 加 `run_scale: small`）。

- `confirm_mode=prd_and_split`：等用户确认后才 DISPATCH。
- `confirm_mode=prd_only`：与 AWAIT_CONFIRM 的确认合并，直接 DISPATCH。
- 未收到对应确认前，MUST NOT 派发任何 sub agent（R-6.3）。
