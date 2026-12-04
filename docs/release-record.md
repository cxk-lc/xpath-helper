# 发布记录 · XPath 助手

## v1.0.0 · 2026-12-04

### 版本与分发

- 发布方式为公开 GitHub Release。 [v1.0.0](https://github.com/cxk-lc/xpath-helper/releases/tag/v1.0.0)
- 标签 `v1.0.0` 指向验收提交 `aca00e25ceaf12cc7d6961b94615014de3b68b4a`。该提交已推送到 `origin/main`，发布记录随主分支归档。
- 安装包为 `xpath-helper-v1.0.0-aca00e2.zip`。SHA-256 为 `016ff11909b82c0e72c685ec1146696bfe3bed21d75f2288af0447d6b4511eec`。

### 功能摘要

- 网页内 XPath 查询、结果高亮与定位，支持可访问的单层 iframe。
- Ctrl + 左键拾取一个元素、多个元素或两个相似样本。结构无法对齐时可以重选第二个样本。
- 查看 DOM 分析、复制与搜索 XPath 示例。查询面板支持 Ctrl/Cmd + Enter，自动展开后按当前焦点恢复输入框。

### 验证证据

- `node --test tests/reference.test.cjs tests/edge.test.cjs` 通过 3 项，Edge 端到端覆盖 16 组操作。
- 安装包内 10 个文件逐项与验收提交的 `extension/` 一致。解包后在 Edge `158.0.4370.45` 加载，验证版本、面板、XPath 查询和高亮。
- cxk-lc 于 2026-12-04 确认人工验收通过。 [人工验收清单](acceptance-checklist.md#5-验收结论)

### 支持范围

- 两行 XPath 路径覆盖可唯一定位的单层 iframe。Shadow DOM 路径及更复杂的跨文档拾取待确认。
- 查询以文档为上下文，表达式需返回节点。

### 回退方式

本版本是首个 GitHub Release。需要停止使用时，在浏览器扩展管理页停用 XPath 助手。可用 `git show v1.0.0:extension/manifest.json` 核对本版源码基线，并在后续提交修复后发布新版本。
