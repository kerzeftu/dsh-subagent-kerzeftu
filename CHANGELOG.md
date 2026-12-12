# Changelog

## 1.8.0-alpha.2 — 默认并发与派发预算

- 默认并发上限和每次 Run 的派发预算均从 4 调至 8。保留已有显式配置、小 Run 预算规则及 7 项起额外确认要求。

## 1.8.0-alpha.1 — 兼容派发、配置更新与计量

- 按实际工具区分 Job、同步返回和 Activation。保留旧版入口，不要求现有会话新增工具字段。
- 每次渲染重新读取配置；显式思考档须配对模型。默认并发与次数预算由 8/6 改为 4/4，重试上限由 2 改为 0，Brief 由 1200 改为 600 字。已有合法覆盖保留。
- 缩短常驻提示，小 Run 合并记录，局部验收不重复全审。v1 历史只读，v2 支持整批预留，重派须核实终止。
- 采集器区分 API 估算、订阅等值及合计，排除继承历史，分开端到端与父活跃时间。新旧口径不能混算。

## 未发布 — GitHub 源码准备

- 项目以 MIT 协议发布，署名为 kerzeftu，随附的第三方许可须一并保留。严禁误发至 npm。
- 为新读者提供入口文档、架构说明、路线图、贡献指南及 Agent 手册；发布包已剔除本地原始证据与 Python 缓存。
- 基准采集器默认从当前用户目录读取 DSH 数据，编排行为与实测状态不受影响。

## 1.7.0-alpha.13 — 基准证据与设置保存

- 基准以 `data.turn` 计算活跃时间并集，逐日累加同一会话费用，损坏或不完整的日志直接拒绝。缺金额、用量、思考档一律不补零；完整三变体若缺关键指标，不下发布目标结论。
- 设置保存仅校验提交字段；若提交涉及模型字段，则联查 provider、model 和 effort。目录故障不拦截无关编辑。
- 自动编排的规模门取文件或模块任一达标，同时要求至少 3 个独立且不重叠的写任务。不改变宿主派发能力或当前 profile。

## 1.7.0-alpha.12 — 清理与权限安全修复

- 自动清理已停用，相关定时器和目录递归删除路径一并移除。旧版配置仍可读取，但不再产生实际效果；当前设置页会标示该功能已停用。注意：仍在运行的旧进程须加载新版后才会脱离旧代码。
- 派发与恢复规则：一旦权限被拒，立即停止，标记 `blocked` 并记录已有改动。不得换工具、代做、自动重派或提权。规则测试通过不等于宿主层面会强制拦截。

## 1.7.0-alpha.11 — 宿主权限诊断

- 新增人类命令 `/subagent-check`，用于查询当前会话的沙箱模式；无可用策略时显示"未知"。该命令仅做诊断，不执行任务、不申请授权、不启动模型轮次。
- 当前宿主缺少原子接管和可委派的路径授权，评估只能基于已提供材料进行；宿主自动派发与恢复不启用，也不修改用户 preset 或安装副包。
- `npm run check` 57 项通过；独立 Cordis 环境通过原生命令服务验证了缺少策略时的降级路径。运行中的 Web 会话未验。

## 1.7.0-alpha.9 — 2026-11-07（基准采集器与自动子路由）

- 新增 `scripts/collect-metrics.py`：将一次 Run 的父/子会话日志（多帧 zstd，逐帧解压）与 cost-meter 台账转换为 `compare-runs.mjs` 所需记录。父输入仅计父会话，子会话归入总成本与 `evidence.all_*`。日志缺失、台账行缺失、父会话混用路由——任一情况均以退出码 2 终止，不估算、不填零。已用真实子会话复算验证（input 19,503 / cacheRead 58,240 / output 2,024 / $0.004315）。
- `docs/benchmark-protocol.md` 补「采集」一节：数据源位置、各指标口径、严格失败条件。
- 宿主侧自动子路由：`tool-subagent` 仅存在于 preset 内部（profile 层 214 条目中无该 row），patch 的 `config` 又是整体替换，因此**只能**修改 preset 内的 row。已对 `preset-standard` 的 `tool-subagent` 加入 `agentOptions: {provider: deepseek-official, model: deepseek-flash, reasoningEffort: max}`（配置值作为最低优先级默认，逐次显式参数仍可覆盖）；`tool-subagent-fork` 保持继承不变。改动经 `--dump-config` 核对，仅在组合树中出现一次，需重启后对新会话生效。
- **单环境原生选路实验**：修改测试 preset 后，新父会话使用 GPT-6 Sol / medium，未传路由参数的子会话实际走了 DeepSeek Flash / max，排除继承父路由的可能。该次 Run 父输入 18,973 tokens、¥0.020765、活跃 4.35 s；非成对基准。该环境无需重启即可在新会话验证 preset 改动，但这不代表插件能独立自动选路，也不构成其他环境的安装要求。
- `wall_ms` 口径修正：改为活跃轮次之和（`turn/start`→`turn/end`），日志首尾跨度移至 `evidence.parent_log_span_ms`；同一会话从 79,672,749 ms（隔夜挂起）纠正为 241,842 ms。
- `npm run check` 增加 `python3 -m py_compile scripts/collect-metrics.py`；48/48 通过，规则 core 2039/2100、总量 16996/20000。

## 1.7.0-alpha.8 — 2026-11-07（根服务与嵌套路径分别设闸）

- **已验收**：重启后在真实 Web 壳中确认——设置导航出现「subagent 设置」，三级下拉可展开并联动，模型目录正常加载，无失败红框，改值保存后重进页面读回新值。

- 重启后页面已能渲染，但模型目录报 `unavailable: cannot get property "remote.session" without inject`。Cordis 对根服务与嵌套路径分别设闸：`ctx.remote` 需要 `remote`，读 `ctx.remote.session` 还需要 `remote.session`，只补根服务仍会在第二层抛错。
- `inject` 定为 `['slots','configForms','locale','remote','remote.session']`；`readSession` 改为先试 `ctx.remote?.session`（异常吞掉），再回退无闸的 `ctx.get('remote.session')`，两者都无才降级为「宿主未提供模型目录」。
- 测试的严格 inject 代理扩展到嵌套路径：读 `remote.session` 时要求 `inject` 含 `remote.session`，与真实 Cordis 行为一致，并断言两项都在 `inject` 中。48/48 通过，规则 core 2039/2100、总量 16996/20000。
- 宿主在激活时缓存 client bundle 字节，本次仍需重启原 DSH 后刷新页面。

## 1.7.0-alpha.7 — 2026-11-07（真实根因：inject 根服务）

- alpha.6 页面红框回传了确切错误信息：`remote.session service: Error: cannot get property "remote" without inject`。根因在于 Cordis 的 `inject` 仅声明嵌套路径 `remote.session`，此时读取 `ctx.remote` 会直接抛错，`apply` 因此失败，Web 壳报 `dsh-subagent-kerze: failed`。
- 修复方式：改为注入根服务 `remote`（`inject: ['slots','configForms','locale','remote']`），需要时惰性解析 `ctx.remote.session`，缺失则回退 `ctx.get('remote.session')`；两者均不可用时，模型目录降级为「宿主未提供模型目录」，不再阻塞激活。
- `configForms.get`、两层 slot 注册、locale 注册与 `bind` 依旧逐步容错；`apply` 不再抛穿 Web boot，失败信息写入右下角红框（`[data-dsh-subagent-error]`）。
- 测试新增严格 inject 代理：mock ctx 像真实 Cordis 一样拒绝未声明根服务的属性读取，并断言 `inject` 含 `remote`，防止同类回归。48/48 通过，规则 core 2039/2100、总量 16996/20000。
- 仍需重启原 DSH 后刷新页面验证（宿主激活时会缓存 client bundle 字节）；真实浏览器渲染与交互证据待页面复核。

## 1.7.0-alpha.6 — 2026-11-07（激活自愈与失败可见）

- 修复 alpha.5 在真实 Web 壳中 `web boot: 1 entry did not activate / dsh-subagent-kerze: failed` 的问题。`apply` 的每一步——locale 服务、`remote.session`、locale 注册与 `bind`、`configForms.get`、两个 slot 注册——各自 try/catch，任何一步失败只记录不抛出，插件不再拖垮整页启动。
- 去掉 `configForms.whileServed` 包裹，直接 `slots.inject` 注册一级设置页，减少一层可失败组合；`locale` 缺失时退化为恒等翻译，不再因可选服务缺失而失败。
- 新增失败可见性：捕获到的错误逐条 `console.error`，并在页面右下角追加只读红框（`[data-dsh-subagent-error]`）显示 label + stack。Web 壳的启动浮层只报 entry 名并丢弃底层错误，这是唯一能把真实原因带出来的位置。
- 测试增至 48：新增「slot 注册抛错不逸出 apply」「configForms 不可用仍激活并上报」「locale 缺失退化为恒等翻译」三项回归。`npm run check` 48/48。
- 仍未取得真实浏览器端渲染与交互证据。本次改动需要重启原 DSH 进程后刷新页面才生效——宿主在激活时缓存 client bundle 字节。

## 1.7.0-alpha.5 — 2026-11-07（动态模型目录与思考能力）

- 复用宿主 modelCatalog：提供方与模型改为联动下拉框，思考档位由所选模型能力声明生成，支持时显示 max，去掉固定 low/medium/high 表和 Flash 特判。
- 进入页面自动读取、可刷新；加载失败/空目录/部分失败可见，旧 ID 和不再支持的档位保留并标错；刷新 generation 防止旧响应覆盖新目录，保存时重新验证当前目录。
- 修复后端固定思考枚举导致 max 被静默回退；接受安全档位 ID，实际模型支持与子代理授权仍由宿主校验，不冒充动态授权或实际运行。
- 45/45 静态测试通过，未增加依赖、RPC 或模型工具；真实浏览器操作仍需重启原进程并刷新后验收。

## 1.7.0-alpha.4 — 2026-11-07（两级设置与草稿保护）

- 一级导航更名为「subagent 设置」，namespace/id/order/loader 保持稳定。首页承载子模型与清理六字段，二级编排页分三组放置余下十六字段，行配置入口复用既有组件与控制器。
- 分页采用 dirty-only 保存，确认后执行 scoped unset；外部 revision 冲突受保护，失败时保留草稿，同步层面设双击防线。历史不支持的档位予以保留并报错，不会静默替换成 Flash medium。
- 纯编辑逻辑已拆出单独测试；新增一条无依赖的固定图构建，浏览器导出 classic lazy factory，测试直接加载该产物。导航接入 Client locale，长说明保留中文回退。42/42 测试通过，规则总量未增加。
- 管理器返回 restart-required，重启后的浏览器视觉与操作验收尚未完成——slot 注册或 stub 测试通过不等于视觉验收通过。调度器、硬预算、模型 allowlist 均未改动。

## 1.7.0-alpha.3 — 2026-11-06（状态边界补强，仍未接入派发）

- `run-state.js` 不再允许仅有 `reserved` 预留、尚无 agent_id 的尝试被结算成 `succeeded` 或 `partial`；启动前的 `failed`、`blocked`、`cancelled` 仍可正常结算。回归测试已补充，`npm run check` 33/33 全部通过。
- 该约束仅作用于纯函数状态模块；子请求路由、原子持久化及效率基准尚需在运行态中验收。

## 1.7.0-alpha.2 — 2026-11-06（离线成对基准分析器）

- 新增 `scripts/compare-runs.mjs` 与 `docs/benchmark-protocol.md`：八类基准，每类至少 3 组三变体匹配，对模型、思考、工作树、环境、缓存做一致性检查。仅当三种以上并行适用类别满足覆盖、质量与实际指标齐全时，才计算相对 1.6.2 的成对降幅中位数及 15%/20%/25% 目标。无回执或缺指标保留 unknown，不填估算值；小修复另对 direct 比较。
- 增加 5 项纯数据测试，`npm run check` 32/32。测试数据为合成，**没有任何真实成本或加速结论**；模型授权、新会话真实子请求和成对采样仍待完成。

## 1.7.0-alpha.1 — 2026-11-06（纯函数状态模块，尚未接入运行态）

- 新增 `run-state.js`（schema_version 2 内存状态纯函数）：支持 attempt 追加历史、派发与并发预留、乐观 revision，以及按 dispatchKey/agentId/receiptId 去重；blocked 默认禁止重试，failed/partial 须显式批准重试；缺失的实际模型与 usage 保持 null。
- 新增 6 项状态测试，`npm run check` 27/27。注意：该模块**没有**接入原生 `subagent` 派发或 `.harness/state.json` 持久化——单写者、原子落盘、恢复事务、真实模型回执和硬费用帽均尚未实现，不得把单测通过等同于运行态保证。

## 1.7.0-alpha.0 — 2026-11-06（开发中，不可宣称路由已生效）

- 设计与任务链：`.harness/prd/dsh-subagent-efficiency-{design,tasks}.md`。串行依赖链不伪装并发 Run。
- 设置页新增子 agent 期望 provider/model/思考强度，成对校验，危险输入拒绝并回退。只有新会话原生 `subagent` schema 暴露且授权目标字段，才允许用真实工具参数派发；当前会话不支持时阻断，请用户选择继承或授权新会话。**配置保存≠模型实际生效**，无 per-role 模型覆盖，也无 effective 回执自动采集。
- 规则去掉不存在的 `backgroundMode`/`agentOptions` 调用宣称；仅要文档走 plan_only；blocked 不自动重试，恢复前先核对存活会话、产物及外部副作用；主 agent 不回灌完整日志。
- 单测增至 21 项，仍需真实新会话授权路由及成对成本/速度/上下文基准验证，未达设计文档 F1/F2 及效率目标，不作为正式发布。

## 1.6.2 — 2026-11-01

- 骨架状态机里残留的「DISPATCH（按 wave）」要去掉——1.6.1 已取消分波，措辞得跟新规则对齐。
- 技能目录文本同步更新：plan 触发条件改为「≥12 文件 / ≥4 模块」，split 改为「3–6 个平级任务（7–20 需确认）」，subagent/merge 的 whenToUse 不再提 wave。
- 生效配置行补上 `trigger=12 文件 / 4 模块`，触发阈值不再只藏在 schema 里。
- 骨架改为按需读盘：`systemPrompt.section` 的 `text` 是函数，`rules/orchestrator.core.md` 改动在下一次请求即生效，无需重启（技能正文仍在激活时读入，改技能要重启）。

## 1.6.1 — 2026-11-01

- **去掉接力**：所有任务 `depends_on` 固定为空，MUST 在同一步全部发出；`owned_paths` 重叠时合并任务，不得用 `serialize` 串行接力。
- **单波上限**：任务数 MUST ≤ `max_parallel`，超出即 SPLIT 报错（减少任务或调高并发），不再排队、补位、分波。
- `reviewer` / `researcher` 不得作为下游接力任务：审查由主 agent 在 MERGE 后处理，或单独派一次只读 reviewer 并说明理由（不计并行收益）。
- `R-7.3` / `R-7.4` / `R-7.5` / `R-8.1` / `R-8.2` / `R-8.6` / `R-9.3` / `R-10.1` / `R-10.6` / `R-14.2` / §14 杠杆 13 / §12 自检同步；规则总量 16512/20000（core 2052/2100）。

## 1.6.0 — 2026-11-01

- **触发目的改为并行加速，不是多职能**：`auto_plan_threshold` 默认 12 文件 / 4 模块，且必须能拆出 ≥3 个互不依赖、写入路径不重叠的任务；串行依赖链、决策调研、≤11 文件一律直接执行。
- 拆分依据改为「可并行的工作单元」，禁止按角色 / 视角 / 职能拆任务（`rules/split.rules.md` §2）；串行链不得编排。
- 角色回到执行形态：默认全部 `implementer`，只有需要独立验证（reviewer）或外部检索（researcher）时才派生；取消角色占比自检，角色分布不作验收项。
- `R-5.1` / `R-7.2` / `R-7.5` / `R-14.2` / §14 杠杆 7 / §12 自检同步；设置页触发项提示改为「默认 12，只为并行加速」。
- 规则体积：core 2041/2100、split 5471/6000、总 16317/20000；18 项单测通过。

## 1.5.1 — 2026-11-01

- 设置页提升为一级选项卡：注册 `settings.section`（id `subagent-orchestration`，order 12，label「Sub-agent 编排」），与通用/模型/插件平级；原「插件 → 行配置」入口保留，两处共用同一份表单。
- 一级页通过客户端共享表单镜像 `ctx.configForms.get(ns)` 读取与写入，保存仍走 `mutate` 与 revision 校验；`whileServed` 保证宿主没装时不留空页。
- `client.js` 抽出 `SettingsForm`（RowPage / SectionPage 共用），测试增至 4 项（两个挂载点、概览格、字段组、一级页渲染）。

当时版本仅内部使用。当前许可见文件顶部条目；规则文件改动同样视为行为变更。

## 1.5.0 — 2026-11-01

### Added
- 设置页：`plugins.row.config` 槽位 + `client.js`，在「设置 → 插件 → Sub-agent 编排 → 配置」里编辑并发、预算、触发线、Brief、文档行数与清理策略；保存走 `form.mutate`，写入 profile patch 即时生效。
- `Config` schema（全字段 volatile）随包发布；`vendor/schemastery` + `vendor/cosmokit`（MIT）打进包内，避免链接安装解析不到部署依赖。
- 子 agent 会话自动清理：`subagent_cleanup { enabled, retention_hours: 24, max_sessions: 200 }`，每 6 小时扫描，只删 `origin: "subagent"` 且非活跃的会话；主会话永不删除。
- `test/cleanup.test.mjs`：会话头解析、origin 过滤、过期清理、上限淘汰，共 4 项。

### Changed
- `index.js` 的注册全部走 `ctx.effect(...)`，卸载即回收 section / 技能 / 定时器。

## 1.4.0 — 2026-11-01

轻量默认：终结"小改动走全流程"的尴尬。实测数据：一次 3 任务 Run 约 ¥0.25、5–15 分钟，直接改 3 个文件约 ¥0.03、1–2 分钟。

### Changed
- 触发线 `auto_plan_threshold`：3 文件 / 2 模块 → **5 文件 / 3 模块**；≤4 文件直接执行（R-5.1）。
- 小 Run 轻量产物：可免独立 PRD（目标/验收/锚点写进 `brief.v1.md`）与 `report.md`（对话 ≤5 行 + `state.checks` 记 `report: omitted`）；`brief` + `state` + `structure.md` 仍必交。
- `cost.budget.max_dispatches` 默认 8 → **6**；小 Run 预算 `min(任务数+1, 6)`。
- R-10.7 抽检：小 Run 抽 1 个；failed / ≥8 任务抽 2 个；其余可不抽。
- 规则与文档同步：`rules/orchestrator.core.md`、`plan`、`split`、`merge`、README；`spec.md` v0.14。

## 1.3.0 — 2026-11-01

新增 `subagent.md`：作为子 agent 的常驻操作手册，主 agent 自动检测其是否存在，缺失即生成，每次 Run 时复核。

### Added
- R-7.16：SPLIT 阶段检测项目根目录是否存在 `subagent.md`；若不存在，生成 v1 版本，包含七节内容——环境 / 命令表 / 项目约定 / 测试要求 / 禁区 / 常见坑 / 子 agent 纪律，总行数 ≤120，每条须标注出处。
- R-10.12：MERGE 阶段按三条判据（命令变更 / 目录入口变更 / 新坑未收录）重新判定，命中时才修改正文并 `version + 1`，否则仅刷新 `last_verified_at`；快照写入 `subagent.snapshot.md`。
- 配置 `subagent_guide { enabled, path, max_lines, auto_create, gitignore }`；`max_lines` 校验范围 20–300。
- R-8.6 第 7.5 项：确认手册存在、本次已复核、且不在任何 `owned_paths` 中；派发提示词只给出路径并要求子 agent 先 `read`，不粘贴全文。
- 优先级：`AGENTS.md` > `subagent.md` > `structure.md`；手册不复述 AGENTS 通用规范。

### Docs
- README 新增「subagent.md」章节；`spec.md` 升至 v0.13，涉及 §4 / R-7.13 / R-7.16 / R-8.6 / R-10.12 / §12 / §15。

## 1.2.0 — 2026-11-01

成本收敛：依据 2026-11-01 真实票据（¥10.54 / 1639 次请求）收紧默认值。

### Changed
- `cost.budget.max_dispatches` 默认 24 → 8（单 Run 上限，含重试与补位；超限仍须人工确认）。
- 任务数默认 3–6；确需 7–20 个时 MUST 在 PRD 逐条说明不可合并的理由并获用户确认。小 Run 预算 `任务数 + 2` → `任务数 + 1`。
- `role_model_map` 增加输出上限：implementer 4000、tester 2000、writer 2000；researcher / reviewer 不设上限。
- 小 Run（`run_scale: small`）报告可精简到 ≤40 行（概览 / 任务表 / 锚点 / 预算 / 问题）。
- 骨架禁止段与 `rules/subagent.template.md` 增加 edit-first：改已有文件用 `edit` 定点修改，禁止 `write` 整篇重写（新建除外）。
- `config.default.yaml` 头部改为「默认值文档与安装基线」：运行时不读该文件，生效值来自 `index.js` 的 `DEFAULT_CONFIG` 叠加 profile 行 `config:`。

### Verified
- Run `20261101-verify-budget`（3 任务，预算 4，报告 26 行）实测：3 个 one-shot 并发派发、`npm test` 1/1、越界 0；T03 因从工作区根跑 `node` 被判越界（文件已正确写入，主 agent 复验 `gamma()==='C'`），据此在 `rules/subagent.template.md` 补一条「每条 bash 命令必须以 `cd <已声明目录>` 开头」。

### Docs
- README 成本节补真实单价与单 Run 预期；`spec.md` 升 v0.12（§4 / R-7.2 / R-8.7 / R-10.5 / R-7.14 / §14）。
- `scripts/check-rules-size.mjs` core 预算 2000 → 2100（给 edit-first 留位置）。

## 1.1.0 — 2026-11-01

触发策略改为主动启用，编排不再等用户口令。

### Changed
- R-5.1：生产类任务达到规模阈值（≥3 文件或 ≥2 模块）时 MUST 主动进入 PLAN，不再以「用户提到 subagent / 要求编排」为启用条件。
- 决策类任务（取舍 / 排序 / 评估 / 风险）走灵活路径：先澄清，需要外部证据时派 1–2 个只读 researcher，不硬拆实现任务，PRD 可精简为「问题 / 选项 / 判据 / 证据来源」。
- 骨架「何时启用」与 `rules/subagent.template.md` 同步该策略；README 触发说明改写。
- 规则文件改动需重启 DSH 才进入运行态（ESM 缓存 + `apply()` 时读盘）。

## 1.0.0 — 2026-11-01

首个内部正式版。架构为「薄壳常驻 + 技能按需」：`index.js` 仅注册 1 个系统提示 section 与 4 个技能，编排逻辑全部在 `rules/*.md`。

### Added
- 七态状态机（IDLE→PLAN→AWAIT_CONFIRM→SPLIT→DISPATCH→MERGE→REPORT）、9 个命令词、单 active Run + 文件锁。
- Brief（七字段、≤1200 字、逐字复用、水位线与版本：`brief.v1.md` → `brief.v2.md`）。
- TaskSpec schema（含 `owned_paths`/`forbidden_paths`/`inputs` 切片/`acceptance.evidence`/`updates_structure`）。
- 派发协议：`subagent` one-shot、同 step 批量、`max_parallel` 节流、Result Block 契约、重试与代做、抽检、盲审。
- 逐任务写范围声明 `<!-- dsh-access-scope: {"write":[…]} -->`（R-8.8，配合 `dsh-access-permission`）。
- `structure.md` 结构地图（七章节、`.gitignore` 幂等、`forbidden_paths` 全量包含、分层 review）。
- 成本控制：`cost.budget.max_dispatches` 累进计数、80% 预警、100% 硬停 PAUSED。
- 配置校验 `validateConfig`：未知键、类型、范围、枚举 → 人类可读 warnings，永不 throw。
- `test/index.test.mjs`（10 项）与 `scripts/check-rules-size.mjs`；`npm test` / `npm run check`。
- `examples/run-through.md`（3 任务小 Run 走通）与 `examples/conformance.md`（7 条失败路径彩排清单）。
- `docs/coverage-map.md`：67 条规格规则 → 规则/实现/守门脚本的覆盖矩阵（CITED / BEHAVIOR / META / PATCHED）。
- 骨架补 R-S0（禁止跳态、禁止回退到已结束 Run）与 R-S1 陈旧锁判定；`split.rules.md` 补 R-6.3 禁止语。

### Changed
- README 配置节改为实际行为：`DEFAULT_CONFIG` → 行 `config:` → 对话指定；明说无设置页 UI、`.harness/config.yaml` 未实现。
- 安装说明：首次安装无需重启；改 `index.js` 或规则文件需重启。
- R-8.8 增第 8 条：写范围优先按目录声明（单文件声明会让 `cd <父目录>` 与命令执行被判越界；实测 Run `20261103-rc-resume` 与 `20261103-rc-budget`）。
- `state.json` 增加 `schema_version: 1` 与固定字段清单（R-3.5）。

### Conformance（7/7 已彩排，2026-11-01）
| # | 场景 | Run（工作区 `rc/`、`rehearsal/`） |
|---|---|---|
| 1 | 失败 → 重试 | `docs/evidence/rehearsal/20261103-mul-retry/` |
| 2 | 预算耗尽 → PAUSED → 人工加预算 | `docs/evidence/rc/20261103-rc-budget/` |
| 3 | 同文件冲突 → serialize | `docs/evidence/rc/20261103-rc-conflict/` |
| 4 | 断点恢复（中断在飞任务） | `docs/evidence/rc/20261103-rc-resume/` |
| 5 | reviewer 盲审 | `docs/evidence/rc/20261103-rc-blind/` |
| 6 | 结构回写 | `docs/evidence/rc/20261103-rc-structure/` |
| 7 | 并发节流（`max_parallel=2`，5 任务） | `docs/evidence/rc/20261103-rc-throttle/` |

### Fixed
- 骨架 section 体积压到 ≤2000 字符（约 1170 token）。
- `package.json` 移除不存在的 `locale/zh.json` 引用，补齐 `DEFAULT_CONFIG` 中缺失的键。

### Known limitations
- 子 agent 权限启动即固定；父级需为可写级别（`workspace-write`/`full-access` 或等价映射）。
- 写范围按**工作区根**解析相对路径；多项目工作区里的任务路径必须带项目前缀（如 `demo/src/…`）。
- 规则改动不会热重载：`set_plugin` 只重跑 `apply()`，不重新 import 模块。
