# 两级设置页交付与验收记录

版本：1.7.0-alpha.8 · 日期：2026-11-07

## 交付范围

- 一级导航显示「subagent 设置」，namespace/slot id `subagent-orchestration`、order 12、loader 与行配置 key 不变。
- 首页为默认子模型、会话清理六字段；「具体编排」内部二级页为触发与派发、预算与输入、文档与验收三组，共其余十六字段。
- 两个入口共用 SettingsShell 与宿主配置控制器。分页保存仅提交本页 dirty 字段；恢复需确认且仅 unset 本页公开字段。草稿跨页保留，外部 revision 变更暂停提交，失败不清草稿。
- 提供方与模型读取宿主 modelCatalog 并联动下拉选择，思考档位从所选模型 reasoning.efforts 生成（支持时包括 max）。无思考能力仅可继承，不再硬编码 Flash medium；历史不支持值仍可见但不能提交。打开页面自动加载、可刷新，空目录/失败/部分失败有提示，过期响应不能覆盖新目录。
- inherit 表示省略推理参数，不是实际档位；后端不再丢弃合法 max。恢复后可能仍继承 bundle 的 Flash 配置，不会删除宿主 allowlist。
- 未改调度器、状态持久化、硬预算、全局主模型或宿主模型授权。关闭或刷新会丢弃未保存草稿；未声称有宿主关闭拦截。

## 已验证证据

| 检查 | 结果与边界 |
| --- | --- |
| `npm run check` | exit 0，48/48 测试通过；规则 core 2039/2100，总量 16996/20000 |
| 编辑与目录逻辑测试 | 11 项覆盖分页保存/恢复、revision、数值、provider/model/effort 联动、支持时的 max、无思考能力、不可用历史值、目录错误/部分失败/过期响应、跨页保护；属于纯状态测试，不是实时供应商或浏览器实测 |
| 客户端 smoke | 加载实际 classic lazy factory 产物，检查挂载和首页；不是浏览器动作或视觉验收 |
| 浏览器构建 | 无新增依赖的固定两文件图构建；检查源码/helper/产物语法；`./client` 指向 `dist/client.js`，不向浏览器发送源码 ESM import |
| 包文件 | `npm pack --dry-run --json` 检查产物、helper、构建脚本、locale 与图标包含；未生成归档 |
| 管理器安装 | alpha.8 使用命名 link spec 安装，管理器返回 version 1.7.0-alpha.8、application restart-required、包管理 exitCode 0；不是 live-applied，不等于当前浏览器已加载 |
| 当前 Client slot | 重启后 `settings.section` 中 `subagent-orchestration` active/order 12，说明 client half 随新包激活；页面渲染结论见下节用户实测 |

最初使用裸路径/link 路径安装因管理器无法识别已有同路径目标而返回 `ambiguous-install`；改用带包名的 `dsh-subagent-kerze@link:<源码目录的绝对路径>` 后取得明确安装回执。

## 真实页面验收（2026-11-07 通过）

宿主侧可验证部分：alpha.8 由命名 link spec 安装（`version 1.7.0-alpha.8`、`restart-required`），`dist/client.js` 含 `inject: ['slots','configForms','locale','remote','remote.session']` 与新的 `readSession()`；重启后客户端 `settings.section` 仍可见 `subagent-orchestration`（order 12，active），说明 client half 已随新包激活注册。

浏览器内的实际渲染由用户在有认证的会话里确认，结论为**通过**：

1. 启动无 `Failed to load plugins`；设置导航出现「subagent 设置」，首页六字段与「具体编排」入口可用。
2. 提供方 → 模型 → 思考档三级下拉可展开并联动，模型目录正常加载（此前 `cannot get property "remote.session" without inject` 的报错消失）；当前 `deepseek-official / deepseek-flash` 正确回显。
3. 页面无 `[data-dsh-subagent-error]` 红框，即 `apply` 各步注册全部成功。
4. 修改后保存并重进页面，读回的是新值（分页保存路径打通）。

仍未覆盖：外部 revision 冲突的实机复现、恢复（unset）后的 bundle 继承值读回、明暗主题/窄屏/键盘焦点的视觉验收。这些属于交互与视觉细节，不在本次「页面可用」判定内；需要时按上面第 2–6 条逐项复验。

本次页面交付不改变完整效率设计的结论：自动路由接线、持久化状态与成对成本/速度/父输入基准仍未完成，不能宣称整体省钱或加速达标。

## 剩余三项的实机验收脚本（待执行）

以下三项请在实际登录的 DSH Web 界面操作，使用测试 profile；宿主侧探针不能替代。

1. **外部 revision 冲突**：打开「subagent 设置」，在二级页「触发与派发」把「并发上限」从 8 改成 7（不要保存）→ 另开一个标签页打开同一设置页，把同一字段改成 6 并保存 → 回到第一个标签页，应看到「配置已被外部更新，草稿保留、暂不能保存」，点「载入最新」后 6 应出现、草稿 7 被弃；或在复核后继续提交。反例（不通过）：草稿被静默覆盖，或仍在写入旧 revision。
2. **恢复与继承值**：在二级页「预算与输入」改一项并保存 → 点「恢复本页默认」→ 确认框说明只清本页 → 确认后该页字段回到当前测试 profile 的继承值（可能与源码默认不同）；事先记下首页的模型配置，确认它不受影响。
3. **明暗与窄屏**：切到深色主题，检查输入框、错误提示、红框不出现低对比；把窗口拉到 ~600px，字段行应换行而不是溢出横向滚动；Tab 键能从导航走到输入框，错误提示带 `aria-invalid`。

三项都通过后，把本节改为「已通过」并记录日期；任一项失败，记录复现步骤与预期，再回来改。
