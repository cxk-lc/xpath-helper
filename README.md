# XPath 助手

在当前网页查询 XPath、高亮匹配节点，或直接从页面拾取元素生成表达式。你可以在同一个悬浮面板里检查匹配结果、DOM 层级和局部源码。

![XPath 助手在订单工作台中高亮三个按钮，面板显示匹配结果和 DOM 分析](docs/media/query-and-analysis.png)

## 安装

1. 在 GitHub 仓库页面选择 **Code → Download ZIP**，把下载的 ZIP 完整解压。已有本地源码时，从下一步开始。 [GitHub 下载说明](https://docs.github.com/zh/repositories/working-with-files/using-files/downloading-source-code-archives)
2. 按浏览器选择对应的扩展管理页。

   - **Microsoft Edge** · 打开 `edge://extensions`，启用「开发人员模式」，点击「加载解压缩」。 [Edge 安装说明](https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/getting-started/extension-sideloading)
   - **Google Chrome** · 打开 `chrome://extensions`，启用「开发者模式」，点击「加载已解压的扩展程序」。 [Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world?hl=zh-cn#load-unpacked)

3. 选择解压后的 `extension/` 目录，也就是直接包含 `manifest.json` 的目录。安装时可直接加载源码。
4. 打开或刷新一个 HTTP(S) 网页，从浏览器工具栏的扩展菜单点击「XPath 助手」。也可以把图标固定到工具栏。更新源码后，先在扩展管理页重新加载，再刷新使用中的网页。

## 快速入门

1. 打开含链接的网页，点击 XPath 助手图标展开面板。首次打开时，输入框预填 `//a[@href]`，用于查找有链接地址的元素。
2. 在「查询」页签点击「执行并高亮」。光标在 XPath 输入框中时，也可以按 **Ctrl + Enter** 或 **⌘ + Enter**。
3. 在「匹配结果」中点击某一项，或使用「上一项」「下一项」。页面会滚动到对应元素，「DOM 分析」会显示它的层级、XPath 和源码。

## 查询与高亮

在上面的「订单工作台」样例中，这个表达式会匹配订单区的三个「查看」按钮。

```xpath
//*[@id='orders']//button[@data-action='view']
```

<details>
<summary>查看执行查询和自动展开的动画</summary>

![执行 XPath 后高亮框闪烁三次，悬浮面板自动展开](docs/media/query-demo.gif)

[查看原尺寸 GIF](docs/media/query-demo.gif)

</details>

- 有匹配时，面板先收起，高亮框每 0.5 秒闪烁一次，共三次，随后常亮。最后一个命中框结束闪烁后，面板再等 0.5 秒自动展开。点击小球可提前展开。
- 结果列表标明节点预览和所属页面。使用前后按钮可循环查看，当前结果的高亮框更粗。属性和文本节点分别计数，高亮落在它们所属的元素上。
- 「清除高亮」清除匹配列表、分析内容和页面高亮，并保留输入框里的 XPath。拖动标题栏可移动面板，拖动右下角可调整大小。重新打开面板时，可恢复最近的 XPath 和布局。

## 从网页拾取元素

在「查询」页签选择一种拾取模式。面板收起后，页面会出现浅蓝色蒙版。**按住 Ctrl，把鼠标移到目标元素上，看到虚线预览框后用左键点击。** 松开 Ctrl 后，普通点击继续按网页原有方式工作。结束拾取时，蒙版消失，已完成的结果仍可查看。

### 拾取元素

Ctrl + 左键点一个元素。面板自动展开，将该元素的 XPath 填入输入框。

<details>
<summary>查看拾取元素动画</summary>

![按住 Ctrl 点击 XD-102 订单的「查看」按钮，悬浮面板展开并在输入框显示 XPath](docs/media/pick-element-demo.gif)

[查看原尺寸 GIF](docs/media/pick-element-demo.gif)

</details>

### 拾取多个

在同一个页面文档或 iframe 内，用 Ctrl + 左键依次选择多个元素。按 Esc 结束并保留所选结果。在 DOM 分析区可查看共同祖先和可用的候选表达式。

<details>
<summary>查看拾取多个动画</summary>

![按住 Ctrl 依次点击两条订单行中的目标，按 Esc 完成拾取，页面保留所选目标的高亮](docs/media/pick-multiple-demo.gif)

[查看原尺寸 GIF](docs/media/pick-multiple-demo.gif)

</details>

### 拾取相似

用 Ctrl + 左键先后选择同一文档中两个不同但结构相似的元素，例如两条不同订单行里的「查看」按钮。面板会显示两条样本 XPath，并用提取后的表达式匹配其他同结构元素。

<details>
<summary>查看拾取相似动画</summary>

![按住 Ctrl 采集首样本，遇到错层提示后改选第二个样本并查看匹配结果](docs/media/pick-similar-demo.gif)

[查看原尺寸 GIF](docs/media/pick-similar-demo.gif)

</details>

相似拾取时，如果第二个样本与第一个的结构或层级不匹配，面板会保留首样本高亮并显示两个样本的路径。直接换一个第二样本即可。重复点击第一个样本会提示选择其他元素，按 **Esc** 可取消尚未完成的相似拾取。

![相似拾取遇到不同层级的第二个样本时显示两条路径和重选提示](docs/media/pick-similar.png)

## iframe 查询

**单行查询**在当前标签页可访问的各个文档中执行同一条 XPath。以下示例会汇总主页面和可访问 iframe 里的「查看」按钮。

```xpath
//button[@data-action='view']
```

**两行查询**用于指定一个单层 iframe。第一行从主页面定位 iframe，第二行匹配它内部的元素。下面假设外框的 ID 是 `orders-frame`。

```xpath
//iframe[@id='orders-frame']
//button[@data-action='view']
```

浏览器需允许扩展访问对应页面和 iframe。多个 iframe 地址相同时，可能无法从外框唯一确定其内部文档。直接在可访问的单层 iframe 内拾取，也可得到由外框路径和内部路径组成的两行 XPath。

## DOM 分析与复制

- **查看节点。** 点击一条匹配结果。展开「祖先节点」或「子节点」，点击其中一项可以查看它的 XPath 和局部源码。
- **复制 XPath。** 点击 XPath 输入框旁的「复制」，复制当前输入。想验证分析区选中的节点时，点击「重新校验」执行它的 XPath。
- **复制分析。** 复制页面标题、地址、当前 XPath、所选节点，以及可取得的父节点和前后兄弟节点源码。
- **AI 提示词。** 在分析内容前添加 XPath 分析指令并复制，面板会显示复制结果和字符数。提示词在浏览器内生成，由你决定粘贴到哪里。

## 快捷键和 XPath 参考

| 操作 | 快捷键 |
| --- | --- |
| 执行查询并高亮 | XPath 输入框获得焦点时按 **Ctrl + Enter** 或 **⌘ + Enter** |
| 采集样本 | 开启拾取模式后按住 **Ctrl**，再用左键点击目标元素 |
| 结束或取消拾取 | 拾取模式开启时按 **Esc** |

面板右上方的「快捷键」也可随时查看。切到「XPath 参考」页签，可按表达式、说明或分类搜索示例。试着搜索 `sibling`，点击示例右侧的复制按钮，再切回「查询」粘贴使用。

![XPath 参考页签按 sibling 搜索示例](docs/media/reference.png)

「使用方法」页签提供面板内指引，「关于作者」可查看和复制 GitHub 链接。

## 常见问题

- **点扩展图标后没有面板。** 在扩展管理页确认已启用 XPath 助手，刷新目标网页。请在普通 HTTP(S) 网页使用，浏览器设置页、扩展商店和本地文件页通常不属于可访问范围。
- **提示无效 XPath 或需要返回节点。** 检查引号、括号和 XPath 1.0 语法。输入需返回节点，例如 `//button`。像 `count(//button)` 这类表达式返回数值。
- **匹配 0 条。** 核对元素是否已加载，以及标签、属性、文字和 iframe 路径是否符合目标页面。可先用拾取检查实际结构。
- **部分框架查询失败。** 面板会保留成功框架的结果。检查站点访问权限，或在外框能唯一定位时改用两行 XPath。分段查询覆盖单层 iframe，复杂嵌套和 Shadow DOM 路径超出当前范围。
- **无法复制。** 检查浏览器的剪贴板权限，也可手动选中面板中的表达式再复制。

## 数据与权限

- 扩展申请 HTTP(S) 网页访问权限，用于在网页及可访问 iframe 中运行查询和拾取。具体范围由浏览器和站点权限设置决定。
- 查询、高亮和 DOM 分析在浏览器内完成。最近使用的 XPath 和面板布局保存在浏览器的扩展本地存储中，匹配结果和节点上下文用于当前操作。
- 复制操作会将内容写入系统剪贴板。分析文本和 AI 提示词可能包含网页地址及局部源码，粘贴前可以先检查内容。 [扩展权限清单](extension/manifest.json)

## 开发与验证

本地加载、自动测试命令和依赖见开发文档。 [开发文档](docs/tech-design.md#8-新版加载和自测) · [验收与自测记录](docs/acceptance-checklist.md)
