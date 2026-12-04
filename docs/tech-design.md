# XPath 助手开发文档

旧版基线 · 对应扩展 1.0.0 · 2026-12-03

本文记录现有实现、运行方式和回归核对点。两份文档共用需求和问题编号，浏览器实测采用独立的 Edge 临时配置和本地测试页。 [需求文档](product-design.md)

## 1. 技术栈与模块

扩展采用 Chromium Manifest V3 和原生 JavaScript。浏览器加载 `xpath-helper/` 下的文件，XPath 由原生 `document.evaluate()` 执行。当前交付目录可直接加载，未包含构建脚本或包依赖。页面内的悬浮窗由内容脚本建立 DOM 和样式。服务工作线程通过扩展消息协调各 frame。

| 文件 | 运行位置与职责 |
| --- | --- |
| [manifest.json](../xpath-helper/manifest.json#L12) | 配置工具栏入口、`background.js` 服务工作线程、内容脚本、扩展权限和资源。 |
| [background.js](../xpath-helper/background.js#L1) | 接收工具栏点击，向顶层 frame 发消息。枚举 frame，注入查询、焦点、清理及框内拾取函数，汇聚和转发结果。 |
| [content.js](../xpath-helper/content.js#L87) | 维护当前文档的面板、查询与拾取状态，负责主页面拾取、XPath 生成、结果列表、DOM 分析、参考示例及复制。 |
| [popup.html](../xpath-helper/popup.html#L61)、`popup.css`、[popup.js](../xpath-helper/popup.js#L273) | 历史弹窗资源，仍保留单 frame 查询协议。现行清单的 `action` 仅声明图标与标题。 |
| [图标和作者二维码](../xpath-helper/manifest.json#L46) | 随扩展包分发。作者弹窗通过 `chrome.runtime.getURL()` 读取本地图片。 |

## 2. 生命周期与消息协议

浏览器在匹配的文档达到 `document_idle` 时注入内容脚本，范围包括各 frame，设置了 `match_about_blank`。重复注入由当前 frame 的 `globalThis.__xpathHelperLoaded` 拦截。工具栏事件只向 `frameId: 0` 发送 `TOGGLE_PANEL`。发送失败会先向顶层注入 `content.js`，再重发消息。面板在顶层创建，`togglePanel()` 在已有面板时清除高亮并移除面板。 [注入配置](../xpath-helper/manifest.json#L34) · [工具栏事件](../xpath-helper/background.js#L1) · [注入标记](../xpath-helper/content.js#L1) · [面板开关](../xpath-helper/content.js#L1765)

```mermaid
sequenceDiagram
    participant Toolbar as 工具栏
    participant Background as 后台脚本
    participant Panel as 顶层面板
    participant Frames as 当前标签页各 frame
    Toolbar->>Background: 点击扩展图标
    Background->>Panel: TOGGLE_PANEL
    Panel->>Background: RUN_XPATH_ALL_FRAMES
    Background->>Frames: 枚举并注入 XPath 查询
    Frames-->>Background: 返回节点快照和索引
    Background-->>Panel: 聚合各 frame 的结果
    Panel->>Background: FOCUS_XPATH_FRAME_MATCH
    Background->>Frames: 聚焦目标 frame 的命中节点
```

| 消息 `type` | 发送端 → 接收端 | 附加字段与返回 |
| --- | --- | --- |
| `TOGGLE_PANEL` | 后台 → 顶层内容脚本 | 无业务字段，确认接受后返回 `{ok: true}`。 |
| `RUN_XPATH_ALL_FRAMES` | 面板 → 后台 | `xpath` 为字符串。返回 `{ok, frames}` 或 `{ok: false, error}`。iframe 链式结果还可能携带 `frameChain` 和 `errors`，Shadow 分支携带 `shadowChain`。 |
| `FOCUS_XPATH_FRAME_MATCH` | 面板 → 后台 | `frameId` 和 `index` 指定目标 frame 与其本地元素索引，`index` 来自命中的 `frameIndex`。返回 `{ok}`，失败时带 `error`。 |
| `CLEAR_XPATH_ALL_FRAMES` | 面板 → 后台 | 无业务字段，后台以 `allFrames: true` 尝试清理该标签页的高亮和元素索引。返回 `{ok}`，失败时带 `error`。 |
| `START_PICKER_ALL_FRAMES`、`STOP_PICKER_ALL_FRAMES` | 面板 → 后台 | 开始时传 `mode`，取 `single`、`multi` 或 `similar`。后台逐个启停非顶层 frame，结果用 `frames`、`failed` 汇报成功数和失败明细。 |
| `PICKER_ELEMENT_SELECTED` | 子 frame 拾取代码 → 后台 | `payload` 含 `mode`、`xpath`、`frameIndex`、`label`、`preview`、`href`、`title` 和 `snapshot`。后台尝试补齐外框定位并转发。 |
| `CROSS_FRAME_PICKED` | 后台 → 顶层内容脚本 | 携带来源 `frameId` 和补充后的 `payload`，可能增加 `frameXPath`、`frameOuterHTML`、`childXPath`。顶层据此更新面板、最近 XPath 和焦点。 |

后台消息入口使用 `sender.tab.id` 绑定当前标签页，处理拾取回传时使用 `sender.frameId`。查询函数通常返回每个 frame 的 `ok`、`href`、`title`、`matches` 与可选的 `count`、`error`、外框信息。单条命中由 `frameIndex`、`label`、`preview` 和 `snapshot` 组成。面板汇总成功结果，并显示失败的 frame 数。 [后台分发](../xpath-helper/background.js#L16) · [查询结果](../xpath-helper/background.js#L108) · [拾取回传](../xpath-helper/background.js#L908) · [面板汇总](../xpath-helper/content.js#L245)

历史消息 `RUN_XPATH`、`CLEAR_XPATH`、`FOCUS_MATCH`、`START_PICKER`、`STOP_PICKER` 由内容脚本接收。维护主入口时应以面板触发的全 frame 查询为回归对象。 [内容脚本消息入口](../xpath-helper/content.js#L104) · [执行按钮](../xpath-helper/content.js#L1896)

## 3. 核心实现

| 对应需求 | 实现要点 |
| --- | --- |
| FR-01、FR-09 面板与恢复 | `createPanel()` 读最近查询并挂载面板，绑定拖动、缩放、收缩与展开。布局恢复及保存使用 `chrome.storage.local`。 [面板构建](../xpath-helper/content.js#L1775) · [布局恢复](../xpath-helper/content.js#L3011) |
| FR-02 查询与清理 | 面板保存输入并调用 `runXPathAcrossFrames()`。后台对单行 XPath 在各 frame 并行调用 `evaluateXPathForHelper()`，指定有序节点快照。属性用 `ownerElement` 定位，文本用父元素定位。面板等待上限为 12 秒，普通查询及 Shadow 查询的单 frame 等待上限为 3.5 秒。`Promise.race` 在超时后结束等待，已提交的注入仍可能继续运行。单行查询收到整体失败响应时会进入顶层本地回退。 [面板查询](../xpath-helper/content.js#L211) · [后台注入](../xpath-helper/background.js#L68) · [求值](../xpath-helper/background.js#L1188) |
| FR-03 结果跳转 | `__xpathHelperFrameMatches` 在各 frame 当前文档保存可定位元素，面板只通过 `frameId` 和 `frameIndex` 引用。点击列表或按「上一项」「下一项」后切换当前结果，翻页在列表两端循环，后台设置当前高亮并调用 `scrollIntoView()`。单条结果的 `frameIndex: -1` 表示缺少可定位元素。 [结果列表](../xpath-helper/content.js#L1966) · [切换结果](../xpath-helper/content.js#L2012) · [焦点操作](../xpath-helper/background.js#L1699) |
| FR-04 iframe | 按非空行拆成定位链，第一段在全部候选 frame 执行，中间段按命中的 iframe 找直接子 frame，最后一段收集目标结果。映射依赖父级关系、解析后的 `src` 及 URL 线索，重复 `src` 时会取第一个候选。回传拾取路径时只补一级外框。含 `#shadow-root` 的链会进入独立分支，当前故障见 D-01。 [链解析](../xpath-helper/background.js#L162) · [链执行](../xpath-helper/background.js#L357) · [frame 映射](../xpath-helper/background.js#L505) |
| FR-05 单点、多点、相似拾取 | 顶层通过捕获阶段监听鼠标与键盘事件，子 frame 由后台注入拾取处理函数。顶层单点依次尝试唯一 ID、常用属性、类名、文本和绝对路径。顶层多点组合共同祖先、共同特征、同父级与逐节点并集，按命中数偏差与路径长度排序。相似模式生成样本的标签、属性和父级候选，优先选择含多个匹配的候选。子 frame 路径与相似候选在其注入函数内生成。 [拾取状态](../xpath-helper/content.js#L378) · [单点路径](../xpath-helper/content.js#L610) · [多点路径](../xpath-helper/content.js#L730) · [相似路径](../xpath-helper/content.js#L801) · [子 frame 拾取](../xpath-helper/background.js#L630) |
| FR-06、FR-07 DOM 分析、参考与帮助 | 顶层拾取可用活 DOM 渲染分析区。经后台返回的结果使用可序列化快照，渲染名称、XPath、祖先、子节点和父节点及前后兄弟源码。参考示例由 `XPATH_REFERENCES` 提供本地分组，搜索检索名称、表达式和说明。帮助和作者介绍由内容脚本渲染。 [活 DOM 分析](../xpath-helper/content.js#L2022) · [快照分析](../xpath-helper/content.js#L2648) · [参考示例](../xpath-helper/content.js#L2864) · [使用方法](../xpath-helper/content.js#L2121) |
| FR-08 AI 提示词 | 分别支持活 DOM 与快照构造文本，包含 XPath、页面标题、URL 和局部 DOM。用户点击后写入剪贴板，`copyTextToClipboard()` 先尝试 Clipboard API，再回退到 `document.execCommand("copy")`。 [提示词生成](../xpath-helper/content.js#L1640) · [复制函数](../xpath-helper/content.js#L1713) · [用户操作](../xpath-helper/content.js#L2084) |

## 4. 数据与权限

| 位置 | 数据 |
| --- | --- |
| `chrome.storage.local.xpathQuery` | 当前扩展的最近 XPath 字符串，执行或拾取等操作可更新。创建面板时读取，默认输入为 `//a[@href]`。 |
| `chrome.storage.local.panelLayout` | `left`、`top`、`width`、`height`、`expandedWidth`、`expandedHeight` 和 `collapsed`。坐标及尺寸以像素记录，收缩时仍保存展开尺寸。 |
| 各 frame 内存 | 内容脚本保留 DOM 引用、拾取模式和相关列表。各 frame 的注入代码更新可定位结果索引。实际 DOM 引用仅在原 frame 使用。 |
| 跨 frame 消息快照 | 节点类型、名称、XPath、预览、序列化片段、属性、祖先、子节点和邻居上下文。普通查询的每个快照最多记录 12 个属性、6 层祖先和 30 个直属子节点，当前节点源码最多保留 3,000 个字符后加截断标记。匹配总数没有上限。 |

包内持久化使用浏览器本地键值存储。页面数据在浏览器进程内用于查询与展示，复制功能将选取的内容交给系统剪贴板。在交付范围的三个 JS 文件中未发现外部请求调用。权限包括 `activeTab`、`scripting`、`storage`、`webNavigation`，主机许可声明为 `<all_urls>`。实际访问遵循浏览器授予的站点权限。`author-qr.png` 声明为网页可访问资源。 [默认值](../xpath-helper/content.js#L87) · [布局结构](../xpath-helper/content.js#L3037) · [查询快照](../xpath-helper/background.js#L1120) · [权限清单](../xpath-helper/manifest.json#L24)

## 5. 已知缺陷与回归

| 编号 | 当前原因 | 后续核对 |
| --- | --- | --- |
| D-01 · Shadow DOM（FR-04、FR-05） | 分段数组传给求值函数后被 `String(chain)` 转为逗号分隔，无法按换行拆回。改为直接传换行字符串的诊断仍触发 `ShadowRoot` 上的 `evaluate()` 调用错误。 [注入](../xpath-helper/background.js#L478) · [求值](../xpath-helper/background.js#L1430) | 支持范围确认后，验证路径传递、宿主与根切换、最终节点跳转和清理。单列 iframe 与 Shadow 混合场景。 |
| D-02 · 面板展开越界（FR-01、FR-09） | 指针按下固定收缩面板的左坐标，展开恢复宽度时位置未再次限制在视口。 [拖动](../xpath-helper/content.js#L2967) · [展开](../xpath-helper/content.js#L3058) | 从右侧和底部边缘分别展开，验证面板可操作，并验证恢复布局及视口变化。 |
| D-03 · 单点拾取高亮消失（FR-02、FR-05） | 单点拾取发出异步全 frame 清理后立即设置高亮，清理可能随后移除刚设置的样式。 [单点拾取](../xpath-helper/content.js#L455) · [清理](../xpath-helper/content.js#L287) | 等待异步消息全部处理后，检查目标仍高亮，旧匹配已清除。 |
| D-04 · 相对 XPath 上下文（FR-02、FR-05） | 本地回退可以使用 `pickedContext`，主面板默认的全 frame 路径以文档根为上下文。 [本地执行](../xpath-helper/content.js#L149) · [后台执行](../xpath-helper/background.js#L1192) | 上下文规则确认后，在已拾取容器内外各放同类节点，核对命中范围。 |
| D-05 · XPath 标量返回（FR-02） | 固定的 `ORDERED_NODE_SNAPSHOT_TYPE` 无法接收 `count()` 等标量。 [结果类型](../xpath-helper/background.js#L1192) | 支持范围确认后，用数值、字符串、布尔、零命中和语法错误核对提示与结果。 |

其余代码边界包括重复 iframe URL、顶层与子 frame 混合多选的状态覆盖、候选命中数量相同但节点可能不同，以及宽泛 XPath 包含插件自己的 DOM 并生成大量快照。调整这些路径时，按影响补充单 frame、跨 frame、混合拾取和大结果测试。 [frame 映射](../xpath-helper/background.js#L505) · [混合拾取](../xpath-helper/content.js#L538) · [多点评分](../xpath-helper/content.js#L785) · [匹配构建](../xpath-helper/background.js#L1196)

## 6. 本地运行与复核

1. 在 Chrome 或 Edge 的扩展管理页启用开发者模式，选择「加载已解压的扩展」，加载工作区下的 `xpath-helper` 目录。 [扩展清单](../xpath-helper/manifest.json)
2. 打开普通 HTTP(S) 测试页，点击工具栏图标，验证面板出现。涉及 iframe 时，可在两个不同端口提供主页面和子页面，页面里分别放置带唯一 ID 的测试节点。
3. 改动扩展文件后，在扩展管理页重新加载扩展，并刷新已打开的测试页。面板与拾取日志从页面开发者工具查看，后台消息及注入错误从扩展的 Service Worker 检查入口查看。

在工作区根目录可以执行以下静态检查。三份 JavaScript 的语法和 manifest 的 JSON 格式在文档整理时均已检查通过。

```powershell
node --check .\xpath-helper\background.js
node --check .\xpath-helper\content.js
node --check .\xpath-helper\popup.js
Get-Content -LiteralPath '.\xpath-helper\manifest.json' -Encoding UTF8 -Raw | ConvertFrom-Json
```

既有 Edge 实测覆盖单行及链式 iframe 查询、列表跳转、属性与文本节点、高亮、三种拾取及最近查询恢复。D-01 至 D-05 均保留了现象或原因记录。实际工具栏鼠标点击、Chrome 实机、受限页、剪贴板权限及更多嵌套 frame 组合仍待验证。

## 7. 新版实现基线与开工记录

2026-12-03，用户明确要求开始重新开发。按现有两份文档的可验收条目与用户已确认的界面原型推进。需求文档第 6 节保留为待确认事项。

新版沿用 Chromium Manifest V3、原生 JavaScript 和浏览器 XPath 1.0，扩展版本号为 `1.0.0`。扩展直接从 `extension/` 加载。备选方案是引入框架和打包步骤，适用于更大的共享组件需求。悬浮面板及其各个页签共享同一个 Shadow DOM，原生实现可直接加载并降低维护成本。数据仍使用扩展的浏览器本地存储与当前文档内存。

| 模块 | 职责 |
| --- | --- |
| `extension/manifest.json` | 声明工具栏、服务工作线程和 HTTP(S) 页面内容脚本。 |
| `extension/background.js` | 处理工具栏激活和当前标签页的 frame 路由。 |
| `extension/frame.js` | 在对应文档中求值、保存节点引用、高亮并提供 DOM 快照。 |
| `extension/panel.js` 与 `panel.css` | 构建顶层悬浮面板并维护查询、导航、分析和拾取状态。 |
| `extension/reference.js`、`reference-data.js` 与 `reference.css` | 渲染悬浮面板内的 XPath 参考、使用方法和关于作者页签，提供示例数据与样式。 |

开发验证用独立浏览器配置，测试页面和 iframe 从本地两个不同源提供。工具栏通过 `action.onClicked` 接入同一面板开关逻辑，人工验收继续覆盖实际点击入口和视觉效果。

后台用面板消息的发送者绑定当前标签页，按文档标识路由查询和定位。单行 XPath 汇总可访问框架的结果，并单独报告失败框架。两行 XPath 先查询顶层文档中的 iframe，再在唯一对应的子文档查询，利用 iframe 的地址匹配外框与文档。返回属性或文本时，将计数与所属元素的高亮区分处理。DOM 快照随结果在扩展内部传送，节点引用留在各自文档。浏览器本地存储保留最近 XPath 和面板布局，页面局部源码用于当前会话的分析及剪贴板操作。

查询收齐结果后，后台通知有命中的文档开始闪烁，并立即向面板返回查询结果。frame 脚本用 Web Animations API 在高亮图层上播放 3 个 500 ms 周期，每轮前 250 ms 亮起，后 250 ms 降低透明度。最后一个命中文档的动画结束后，后台向发起查询的文档发送完成通知。面板等待 500 ms，再核对待展开查询与当前操作是否一致。一致时展开。动画和延时期间仍可关闭面板、清除结果或发起新查询。滚动、缩放或切换当前结果时更新框的位置和粗细，图层沿用原有动画进度。清除结果或执行新查询时取消此前的动画。

面板脚本在 `document_start` 注册窗口捕获阶段的 Ctrl/Cmd+Enter 监听。仅当查询面板展开且按键事件来自面板内时执行 XPath。网页控件、参考页签及输入法组词期间的按键沿浏览器原路径处理。面板自动展开时只在焦点留在网页正文且文档处于焦点时恢复 XPath 输入框焦点。

拾取相似时，两个样本的 DOM 引用留在拾取所在文档，后台在收到第一个样本后锁定该文档。frame 脚本保留样本的单点 XPath，并沿两条 DOM 路径对齐共同祖先以下的标签与位置。对齐后保留相同的位置，放宽不同的位置，并用共同属性、角色和完整类名生成约束候选。在同一文档执行候选并以 DOM 节点身份核对是否覆盖两个样本，成功后回传结果。结构不匹配时保留第一个样本、回传两条样本路径及重选提示，拾取会话继续等待第二个样本。单层 iframe 的样本路径、候选和结果沿用外框与内部两行格式。

三种拾取模式在捕获阶段依据 `event.ctrlKey` 识别 Ctrl 加左键事件，普通网页指针和点击事件沿浏览器原路径分发。拾取会话在同一标签页的文档间同步 Ctrl 状态，便于键盘焦点与鼠标所在 iframe 不同时及时清除预览。顶层文档的高亮图层在拾取期间绘制一层命中框同色的淡色蒙版，`pointer-events: none`，子框架共用这层蒙版。结束拾取时移除蒙版。

## 8. 新版加载和自测

1. 在 Edge 的 `edge://extensions` 打开开发人员模式，选择「加载解压缩的扩展」，选择工作区的 `extension/` 目录。
2. 打开或刷新一个普通 HTTP(S) 网页，点击扩展图标。改动代码后，在扩展管理页重新加载扩展，再刷新测试页。

工作区根目录可运行以下命令。浏览器测试需要 Node.js 22、Edge 和可解析的 `playwright` 包。若 Playwright 来自现有 CLI，可将 `XPATH_PLAYWRIGHT_MODULE` 指向该包目录。

```powershell
Get-ChildItem .\extension, .\tests -Recurse -File | Where-Object Extension -in '.js','.cjs' | ForEach-Object {
    node --check $_.FullName
    if ($LASTEXITCODE -ne 0) { throw $_.FullName }
}
node --test .\tests\reference.test.cjs .\tests\edge.test.cjs
```

测试使用临时浏览器配置和本地样例页。参考逻辑检查搜索和分类。Edge 端到端从工具栏监听器使用的开关函数打开面板，验证版本号、查询、分析、拾取、同页页签切换、复制、布局和权限边界。结果登记在[验收清单](acceptance-checklist.md#4-交付物检查)。

交接记录的 pre-commit 钩子依赖 Python。若命令行的 `python` 指向应用商店别名，可在提交所在的 PowerShell 会话将 `$env:HANDOFF_PYTHON` 设为本机 `python.exe` 的绝对路径。
