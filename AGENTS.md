# AGENTS.md — 维护 dsh-subagent-kerze

作用域：本插件目录。本文用于**修改插件源码**；在其他项目运行编排时，以当次 Brief、TaskSpec 和 [阶段规则](<rules/>)为准。陌生读者从 [README](<README.md>) 进入，子代理另读 [subagent.md](<subagent.md>)。

## 先定位再修改

- Host / 配置见 [index.js](<index.js>)、[cordis.patch.yml](<cordis.patch.yml>)；Web 见 [client.js](<client.js>)、[settings-editor.js](<settings-editor.js>)。浏览器加载的是生成的 `dist/client.js`；改源后运行构建，不直接改产物。
- 行为以源码、测试和 [阶段规则](<rules/>) 核对。修改契约时同步 [规格](<spec.md>) 与 [变更日志](<CHANGELOG.md>)；人类文档的同步矩阵见 [贡献指南](<CONTRIBUTING.md>)。
- Node.js ≥22、ESM、无 npm 安装前置；`npm run check` 另需 Python 3。每次在包根运行 `npm run check`；打包或清单变更再跑 `npm pack --dry-run`。
- 不新增模型可见工具。宿主变动先核实公开的服务、事件和权限边界。确认不等于授权；只读诊断不等于自动执行；阶段状态纯逻辑不等于持久账本。不要把局部或静态测试写成实机验收。

## 写入与公开边界

- 只修改明确归属文件；不改用户 preset/profile、不绕过拒绝、不自动安装依赖、不在测试时启动替代 GUI。
- 不编辑、暂存、打包或引用维护者本地的原始 Run/会话/台账；不把路径、ID 或配置秘密抄到公开文档。需要引用证据时写可公开摘要和必要复现条件。
- 不擅自提交或推送。保留项目 MIT 署名及第三方许可。不要重写历史规格来掩盖差异。
