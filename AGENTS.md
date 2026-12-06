# AGENTS.md — 维护 dsh-subagent-kerze

作用域：本插件目录。本文面向**插件源码修改**场景；在其他项目中运行编排时，以当次 Brief、TaskSpec 和 [阶段规则](<rules/>)为准。陌生读者从 [README](<README.md>) 进入，子代理另读 [subagent.md](<subagent.md>)。

## 先定位再修改

- Host 配置见 [index.js](<index.js>)、[cordis.patch.yml](<cordis.patch.yml>)，Web 配置见 [client.js](<client.js>)、[settings-editor.js](<settings-editor.js>)。浏览器加载的是构建产物 `dist/client.js`，改动源文件后须重新构建，不要直接修改产物。
- 行为以源码、测试和 [阶段规则](<rules/>) 为准。契约变更时同步更新 [规格](<spec.md>) 与 [变更日志](<CHANGELOG.md>)，人类文档的同步矩阵见 [贡献指南](<CONTRIBUTING.md>)。
- 运行环境要求 Node.js ≥22、ESM 模块，无需 npm 安装；`npm run check` 另需 Python 3。每次在包根目录执行 `npm run check`，涉及打包或清单变更时再跑 `npm pack --dry-run`。
- 不新增模型可见工具。宿主变动前，先核实公开的服务、事件和权限边界。注意：确认不等于授权，只读诊断不等于自动执行，阶段状态纯逻辑不等于持久账本。局部或静态测试不能写成实机验收结论。

## 写入与公开边界

- 仅修改明确归属的文件。不改动用户的 preset/profile，不绕过拒绝策略，不自动安装依赖，测试期间也不启动替代 GUI。
- 不编辑、暂存、打包或引用维护者本地的原始 Run、会话记录或台账。路径、ID、配置秘密一律不得写入公开文档；需要引用证据时，只写可公开的摘要和必要的复现条件。
- 不擅自提交或推送。保留项目 MIT 署名及第三方许可，不通过重写历史规格来掩盖差异。
