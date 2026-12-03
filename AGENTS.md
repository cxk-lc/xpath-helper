# AGENTS.md

在本项目开启新会话时，先读本文件，再读需求文档和开发文档。

## 交付规则（必须遵守）

1. 每完成一个可验证的功能或修复，创建一个 Git commit。提交说明统一使用简体中文。
2. 改动功能时编写或更新相关测试，交付时附上测试命令和结果。发布前按人工验收清单走查并记录结论。
3. 进入产品实现阶段时，按稳定交付工作流建立 `docs/handoff-record.md` 并启用 pre-commit 检查。实现阶段每次提交前更新交接记录，或用技能包中的 `scripts/handoff_record.py check . --stamp` 校验。
4. 提交仅包含交付所需文件。密钥、客户数据和本机 `.env` 留在本地，配置示例使用 `.env.example`。

## 项目信息

- 项目为 XPath 助手。旧版技术基线是 Chromium Manifest V3 和原生 JavaScript，新版技术方案以审核后的开发文档为准。
- `extension/` 是新版代码目录，在实现阶段建立。`xpath-helper/` 存放旧插件原件，已被 Git 忽略。文档中的旧源码链接依赖本地原件，新克隆的工作区需取得原件后才能查看。
- [需求文档](docs/product-design.md)、[开发文档](docs/tech-design.md)和[逆向报告](XPath助手逆向工程报告.md)是设计输入。[人工验收清单](docs/acceptance-checklist.md)用于登记新版结果。
- 运行命令：在 Edge 的 `edge://extensions` 中启用开发者模式，加载本地 `xpath-helper/` 以复核旧版。新版加载步骤在建立可运行版本后写入开发文档。
- 测试命令：用 `node --check` 分别检查旧版的 `background.js`、`content.js` 和 `popup.js`，用独立的 Edge 临时配置和本地测试页面走查扩展。新版测试命令随实现补齐。

## 范围确认

收藏、复杂框架、相对 XPath 和标量结果等待确认事项，以需求文档为准。规格调整先回写文档，针对重开发的实现工作从双文档审核结论出发。
