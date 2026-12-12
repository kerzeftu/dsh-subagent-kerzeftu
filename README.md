# dsh-subagent-kerze

**DeepSeek Harness 的子代理编排插件。** 当开发任务能拆成互不依赖的几块时，主 Agent 先写清目标、验收标准和各自可改的文件范围，经人确认后调用 DSH 原生子代理并行执行，最终统一验收。小修和串行任务由主 Agent 直接处理，不为编排而编排。

当前为开发预览版（`1.8.0-alpha.2`）。**现有工作流由主 Agent 按规则推进；宿主尚不能自动接管、派发或恢复。** 插件不新增模型工具，不授予文件权限。`dsh-subagent-kerze` 是唯一安装包，不限定模型，也不替用户修改 preset。

| 我想了解 | 从这里开始 |
|---|---|
| 安装并试一次 | 下方快速开始、[第一次编排](<examples/first-run.md>) |
| 为什么这样拆任务，哪些能力还没有 | [架构与边界](<docs/architecture.md>) |
| 接手维护，知道该改什么、怎么验 | [贡献指南](<CONTRIBUTING.md>) |
| 找一项下一步工作 | [路线图](<docs/roadmap.md>) |
| 派给 Agent 维护本项目 | [仓库级指引](<AGENTS.md>) → [子代理手册](<subagent.md>) |

## 快速开始

1. 先准备一个能安装本地 bundle 的 DSH 测试 profile，要求 Node.js 22 及以上。在源码根目录执行 `npm run build`。完整自检需要 Node.js 22.15+、Python 3 和 libzstd，无需 `npm install`。注意：当前版本不会自动清理子会话。
2. 在 **DSH 会话**中调用 `plugin_manager`，参数填 `action: install_bundle`、`target: dsh-subagent-kerze@link:<源码目录的绝对路径>`，把尖括号部分替换为本机实际路径。这一步不是在 shell 里执行 `plugin_manager`，也不是从 npm 安装。操作会影响整个 profile；如果管理器返回 `restart-required`，重启原 DSH 后刷新 Web 设置页即可。卸载时使用 `remove_bundle`，目标指向 `dsh-subagent-kerze`。
3. 在项目会话中说：「先写方案，不派发：把三个独立模块迁移到新接口，列清各自写入范围和验收。」收到后先审阅方案和依赖关系，确认无误再明确授权实现——方案确认不等于文件授权。单文件小修直接做，不必拆成子任务。
4. 支持宿主命令的会话可输入 `/subagent-check`：仅显示当前沙箱模式，不启动模型、不读写任务文件、不申请权限。该回执既不是路径授权，也不代表自动调度已就绪。

## 它注册了什么

| 类型 | 名称 | 内容 |
|---|---|---|
| 系统提示段 | `subagent-orchestration` | `rules/orchestrator.core.md` + 生效配置摘要（配置子模型时附能力门提示） |
| 技能 | `subagent-orchestration-plan` | `rules/plan.rules.md` |
| 技能 | `subagent-orchestration-split` | `rules/split.rules.md` |
| 技能 | `subagent-orchestration-subagent` | `rules/subagent.template.md` |
| 技能 | `subagent-orchestration-merge` | `rules/merge.rules.md` |

技能名带 `subagent-orchestration-` 前缀，避免与其它 bundle 的技能重名互覆。

## 触发与命令词

**只为并行加速，不为多职能**：生产类任务（实现 / 修缺陷 / 重构 / 补测试 / 写文档 / 迁移）预估 ≥12 文件或 ≥4 模块，能拆成 ≥3 个互不依赖、写入路径不重叠的任务，且并发和预算足够、并行收益明确时，主 agent 主动进入 PLAN，无需用户先说「用 subagent」。串行依赖链、决策与调研直接执行；文件和模块两条阈值都未达到才算规模不足。默认配置下，10 文件/4 模块和 12 文件/2 模块均过规模门，11 文件/3 模块不过；过门仍须满足独立任务条件。仅要文档/方案时走 `plan_only`，不自动派发。角色是执行形态不是分工：默认全部 `implementer`，只有需要独立验证或外部检索时才派生 reviewer / researcher。用户说「别拆 / 别用 subagent」时遵循。命令词（`/plan`、确认开始、重新拆分、暂停、继续、加预算、收尾、状态、取消）由骨架定义，模型按词表响应，不是宿主斜杠命令。

## 配置

实际生效的只有两层半：

1. **默认值**：`config.default.yaml`（带注释，随包发布，是给人读的规范；运行时由 `index.js` 里的 `DEFAULT_CONFIG` 提供同一份值）。
2. **覆盖值**：profile `cordis.patch.yml` 里本插件那一行的 `config:`——请通过设置页修改。宿主更新 volatile 配置后，下一次渲染读取新值；运行中的任务沿用快照。包代码更新按管理器回执重启。`normalizeConfig` 只认已知键，未知键会被丢弃并**打一条 warn**；`validateConfig` 还会检查类型与取值范围（如 `max_parallel` ∈ 1–8），越界或类型错都在激活时告警。
3. **对话中的显式指定**（半个入口）：模型按你这轮说的话临时调整，不写盘、不改默认值。

**设置页（1.7.0-alpha.10）**：一级页改名「subagent 设置」（保留 `settings.section` 的 id `subagent-orchestration` 与 order 12），首页仅有默认子模型、会话清理六个字段和「具体编排」入口；二级页按「触发与派发 / 预算与输入 / 文档与验收」分组展示其余十六个字段。插件行配置入口共用同一页面组件与共享配置控制器。页内往返保留草稿，每页只保存自己的 dirty 字段；外部 revision 变化保留草稿并暂停提交，须明确载入最新或复核后重比对。恢复需确认，仅 unset 本页公开字段，不动隐藏配置、另一页或宿主 allowlist；继承的 bundle 值不一定是源码默认。关闭或刷新会丢弃草稿。保存期望路由不代表授权或实际执行，运行中 Run 固定参数不追溯。`Config` schema 随包发布，`vendor/schemastery` 是打进包内的 MIT 副本。项目级 `.harness/config.yaml` 仍**未实现读取**。

提供方、模型与思考强度均为下拉选择，读取宿主现有 `remote.session.modelCatalog()`，不新增 RPC、不读取凭据。选择提供方后立即从目录联动模型列表，同时清空旧模型并将思考档恢复为继承；模型能力声明哪些档位就提供哪些，包括声明支持时的 `max`，无思考能力仅提供继承。打开页面自动加载，可手动刷新；加载错误、部分提供方失败、空目录与不可用历史值均明确提示，保留原配置，未验证的路由不能提交。目录可用不代表子代理 allowlist 授权。后端不再把合法 `max` 静默回退；最终能力校验仍以宿主派发为准。

客户端先执行 `npm run build`：无新增依赖，将固定两文件图构建为 classic lazy factory [浏览器产物](<dist/client.js>)；`./client` 只导出产物，不直接向浏览器发送源码 ESM。文字经过 Client locale，主要导航有英文，规则说明仍以中文回退，不宣称完整英文翻译。

关键默认值：`confirm_mode=prd_only`、`max_parallel=8`、`task_retry=0`、`brief.max_chars=600`、`structure.max_lines=150`、`subagent_guide.max_lines=120`、`cost.budget.max_dispatches=8`（80% 预警）。默认一批 3–8 项，7 项起须额外确认，还受宿主可用容量限制。达到规模线但并行收益不明确时仍直接做。`child_model` 默认 `{provider:'',model:'',reasoning_effort:'inherit'}`；旧 `role_model_map` 是历史字段，其输出上限/思考档**未绑定子请求**，不能视作有效模型配置。

同一 Run 内的任务一次发出，不能有上下游依赖；拆不出独立写入面就直接执行。历史彩排里的波次和接力并非现行规则。

开发自检用 `npm run check`。它不替代真实 Web 验收或宿主运行态验证；细节见[贡献指南](<CONTRIBUTING.md#提交前验证>)。

[历史彩排](<examples/conformance.md>)记录过重试、预算和权限问题；它不是当前版本的端到端通过清单。当前能声称什么，见[验证记录](<docs/architecture.md#证据与限制>)。

## 子会话自动清理已停用

旧版仅检查当前进程是否持有子会话，无法排除其他进程正在使用它，也无法阻止它被恢复。现在不再注册清理定时器，也不直接删除会话目录。旧的开关与保留设置仍会显示，但不再执行；即使旧配置仍为开启状态，也不会自动删除会话。正在运行的旧版须由维护者重启原 DSH、加载新代码后，才会停止原有清理。

## 子 agent 权限：继承 + 逐任务写范围

以下仅描述旧版宿主与特定权限插件的配合，不适用于所有 DSH 版本。该环境中子会话没有独立的权限预设，宿主仅将 `auto` / `danger-full-access` 两种父级预设转发下去（`@deepseek-ai/dsh-subagent` `lib/index.js:459-561`），其余预设到子会话一律落回部署默认级别。本插件不复制这套逻辑，而是配合 `dsh-access-permission` 的两条约定：

1. **级别继承**：插件解析子会话级别时沿祖先链上溯到最近的祖先会话，子会话按父会话级别执行——用户在 GUI 选的 `workspace-write` / `full-access` 由此传导到派发出去的任务。
2. **逐任务收窄**：派发提示词第一行是 `<!-- dsh-access-scope: {"write":[…]} -->`，`write` = 任务 `owned_paths` ∪ 它自己的运行目录。越界写在子会话内直接拒绝（`[access: 越界写入]`），不弹授权框；读仍按继承级别。

没有对应权限组件时，该注释只是提示词约定，实际访问由当前宿主决定。`dispatch.declare_scope: false` 可关掉声明。

## subagent.md：子 agent 的操作手册（1.3.0）

`structure.md` 管「代码怎么组织」，`subagent.md` 管「怎么在这栋楼里干活」。标准 Run 启用手册时，主 agent 首次派发前检测项目根的 `subagent.md`：

- **没有就写**：`subagent_guide.auto_create=true` 时按代码事实生成 v1，共七节——环境 / 命令表 / 项目约定 / 测试要求 / 禁区 / 常见坑 / 子 agent 纪律——≤120 行，每条标注出处。
- **有就复核**：三条判据——命令变了、目录或入口变了、上次 Run 的失败根因未收录。命中任一条才改正文并 `version + 1`；全不命中只刷新 `last_verified_at`，不重写。
- **派发只传路径**：提示词要求子 agent 先 `read` 它，不把全文粘进每个提示词，省 token。它出现在所有任务的 `forbidden_paths` 里，仅由主 agent 在 MERGE 收尾时更新。
- `gitignore: true` 时幂等写一行 `.gitignore`；每次 Run 留 `subagent.snapshot.md`。与 `AGENTS.md` 冲突时以 AGENTS 为准，手册不复述通用规范。

## 子模型选择的能力边界（1.7.0-alpha.3）

一级设置页「子模型」中填写成对的 provider/model 及可选思考强度；留空并选 inherit 则沿用宿主默认。保存只记录**期望值**。旧版可能使用 `modelSelectionSettings`，新版使用 `modelSelection` 与 `modelDiscovery`。以新会话实际工具字段和授权目录为准；不能传入所需参数就停派。显式思考档必须同时指定提供方和模型；省略档位时，新版显式选路使用目标模型默认档。新顶层会话经 allowlist 授权后已验证可显式选用 `deepseek-official/deepseek-flash`，宿主实际思考档为 `high`（配置 `inherit` 时不传思考档，并非实际取值 `inherit`）。显式目标未获授权时应停派并询问用户选择继承或在新会话配置授权，不在提示词中伪称已生效，也不改全局设置临时切换。是否生效须核验子会话实际 provider/model/reasoning 回执；目前尚无自动读取 effective 的内部适配。角色级模型、金额硬预算、1.6.2 对照基准均未实现。`run-state.js` 的 schema v2 状态纯函数**尚未接入实际派发或落盘**，不能据此宣称具备运行态重试/预算事务能力。

## 成本

- 常驻骨架控制在 ≤1200 token，四个阶段规则按需加载，不常驻。
- 7 项起须另行确认。小 Run（3–5 项）预算不超过 `min(配置上限, 任务数 + 1)`，可省独立文档和快照，不能省验收。超时不自动重试。
- 输出上限旧角色字段尚未绑定到当前原生 `subagent` 工具，这些数值不能用来预测真实账单。改已有文件用 `edit`，MUST NOT 整篇重写。
- 子代理和主会话都产生费用，不能从零散历史调用推导节省比例——当前尚无满足[成对基准协议](<docs/benchmark-protocol.md>)的完整数据。
- 缓存卫生：改骨架或规则会破坏前缀缓存，且重启后才生效。长会话应及时开新会话，主会话的长上下文本身就是另一笔固定成本。
- 主 agent 只读 Result Block，不回读产出全文；review 先读 `structure.md`，能局部就不全局。

## 边界

- 旧工具明确支持时才传 `run_in_background`，拿到 Job ID 才用 `job_output`。Activation 记录名称或早期 ID，等待完成通知；启动回执不算完成。取消会停发新任务，不保证能中断已启动的任务。
- 不写业务代码，不改 PRD 之外的仓库文件，产出集中在 `.harness/` 与任务自身的 `owned_paths` 中。
- 与 `AGENTS.md` 的分工：AGENTS 管「怎么干活」，`structure.md` 管「代码怎么组织」，冲突时以 AGENTS 为准。

## 故障排查

- **没有 `/subagent-check`**：确认安装回执，按要求重启。宿主命令服务不可用时，常规工作流不受影响。
- **模型目录正常，但子代理用了非预期模型**：核查新会话的原生工具参数、宿主 allowlist 和子会话实际回执——只看设置页不算验证。
- **文件操作被拒绝**：子代理返回 `blocked`，记录已有改动，不重试、不换工具、不自行提权。主代理停止新增派发，核对现场，不代做受拒操作。没有宿主强制执行时，这属于模型工作流规则，不是跨工具隔离。

历史权限组件的命令边界（见规则 R-8.8；非所有后端的通用行为）：

- 不透明命令（`node x.mjs`、`python -c …`）按其自身 `cd` 到达的目录判定写范围；从工作区根直接运行会被判越界。需要跑命令的任务，要么声明项目目录，要么以 `cd <已声明目录> && <命令>` 执行。
- 参数里的 URL（`file:///…`、`https://…`）不是路径；把 URL 当写目标、`=>` 当重定向的误判已修，并已复验。
- `2>&1` / `>&2` / `2>&-` 是文件描述符复制，不是路径。修复前 `>&` 后的操作数会被当成新命令，导致只读校验命令被误判为越界写（彩排 Run `20261103-mul-retry` 的首派失败即此原因）；修复已并单测；重启后已在 Run `20261103-rc-throttle`（5 个任务的验证命令均含 `2>&1`）与 `20261103-rc-budget` 中复验进入运行态。

### 插件源码改动 ≠ 热重载

`plugin_manager action=set_plugin`（停用再启用）只重跑 `apply()`，**不会重新 import 模块**：Node 的 ESM 缓存按文件 URL 命中，进程内改完源码仍是旧代码。实测探针（在拒绝文案里注入调试字段）在停用/启用两次后依旧没有出现，证明确实是旧模块在跑。

所以：改 `index.js` 与技能正文要重启 DSH；仅改 `rules/orchestrator.core.md` 的骨架会按 mtime 在下一次请求重读。`config.default.yaml` 仅是文档，需同步 `index.js` 才有运行时效果；`client.js` 生效还取决于浏览器 bundle 构建与页面刷新。

设置页真机历史证据与待验项见[设置验收记录](<docs/settings-verification.md>)。单环境的原生路由实验，不证明插件可自动选路或跨环境兼容。

## 文件

```
package.json / cordis.patch.yml / index.js / config.default.yaml
rules/orchestrator.core.md          常驻骨架
rules/{plan,split,subagent,merge}   阶段技能（split 含 Brief、structure.md；subagent 含模板与契约）
examples/first-run.md               现行三任务入门示例
examples/run-through.md             历史协议示例，不作为操作指南
examples/conformance.md             历史失败路径彩排摘要
docs/coverage-map.md                规格 67 条 → 规则/实现/守门的覆盖矩阵
docs/spec-v0.1.md                   需求原稿（v0.1，留档）
docs/architecture.md / roadmap.md  架构边界、下一步与验收
test/index.test.mjs                 配置/规则单测
test/cleanup.test.mjs               4 项单测（会话头解析、过期/存活/上限清理）
test/client.test.mjs                客户端激活与挂载回归
test/run-state.test.mjs             预留预算、幂等与重试边界
test/compare-runs.test.mjs          5 项合成数据基准门测试
scripts/compare-runs.mjs            离线三变体匹配汇总器（不抓取真实用量）
docs/benchmark-protocol.md          基准采集格式与人工复核要求
run-state.js                        schema v2 状态纯函数；尚未接入实际派发或持久化
client.js                           设置页源码（两个入口共用 SettingsShell）
settings-editor.js                  分页草稿、校验、revision 与 mutation 纯逻辑
scripts/build-client.mjs            固定两文件图构建器，无新增依赖
dist/client.js                     唯一浏览器导出（classic lazy factory）
test/settings-editor.test.mjs       配置编辑状态回归
host-policy.js / host-preflight.js  纯权限判定 / 原生沙箱只读诊断
docs/settings-verification.md       本次验收记录与真实页面待验项
vendor/{schemastery,cosmokit}       Config schema 依赖的 MIT 副本（打进包内）
scripts/check-rules-size.mjs        规则体积预算守门
CHANGELOG.md  spec.md  README.md
locale/{en,zh-CN}.json  icon.svg
```

完整编号规则见[需求规格](<spec.md>)；[覆盖矩阵](<docs/coverage-map.md>)记录规则及实现落点，历史条目以其标明版本为准。

## 许可

项目采用 [MIT](<LICENSE>)，署名 **kerzeftu**。随附的 [Schemastery](<vendor/schemastery/LICENSE>) 和 [Cosmokit](<vendor/cosmokit/LICENSE>) 保留各自的 MIT 许可和署名。
