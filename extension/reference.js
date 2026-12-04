import { categories, searchExamples } from "./reference-data.js";

const authorUrl = "https://github.com/cxk-lc";

function element(tag, properties = {}) {
  return Object.assign(document.createElement(tag), properties);
}

function createExamples(copy) {
  const section = element("section", { id: "examples-section", className: "reference-content" });
  const label = element("label", { htmlFor: "sample-search", textContent: "搜索 XPath 示例" });
  const search = element("input", {
    id: "sample-search",
    type: "search",
    placeholder: "按表达式、说明或分类搜索",
    spellcheck: false,
  });
  const categoryList = element("div", { className: "category-list" });
  categoryList.setAttribute("role", "group");
  categoryList.setAttribute("aria-label", "示例分类");
  const list = element("section", { id: "example-list", className: "example-list" });
  list.setAttribute("aria-label", "XPath 示例");
  const empty = element("p", {
    className: "empty-state",
    textContent: "没有找到符合条件的示例。",
  });
  empty.setAttribute("role", "status");
  let activeCategory = "all";

  function renderExamples() {
    const rows = searchExamples(search.value, activeCategory).map((example) => {
      const row = element("article", { className: "example" });
      const content = element("div", { className: "example-content" });
      const heading = element("div", { className: "example-heading" });
      heading.append(
        element("h3", { className: "example-title", textContent: example.title }),
        element("span", { className: "example-category", textContent: example.categoryLabel }),
      );
      content.append(heading, element("code", { className: "example-code", textContent: example.xpath }));
      const copyLabel = `复制示例：${example.title}`;
      const button = element("button", { type: "button", className: "copy-example", title: copyLabel });
      button.setAttribute("aria-label", copyLabel);
      button.addEventListener("click", () => copy(example.xpath, " XPath"));
      row.append(content, button);
      return row;
    });
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    empty.hidden = rows.length > 0;
  }

  for (const category of categories) {
    const button = element("button", {
      type: "button", className: "category-button", textContent: category.label,
    });
    button.dataset.category = category.id;
    button.setAttribute("aria-pressed", String(category.id === activeCategory));
    categoryList.append(button);
  }

  categoryList.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-category]");
    if (!button || button.dataset.category === activeCategory) return;
    categoryList.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    activeCategory = button.dataset.category;
    renderExamples();
  });
  search.addEventListener("input", renderExamples);
  const searchField = element("div", { className: "search-field" });
  searchField.append(search);
  section.append(label, searchField, categoryList, list, empty);
  renderExamples();
  return section;
}

function createHelp() {
  const section = element("section", { id: "help-section", className: "reference-content prose" });
  const shortcut = (textContent) => element("kbd", { textContent });
  const runHelp = element("p");
  runHelp.append(
    "在要检查的网页点击工具栏上的扩展图标。输入 XPath 后选择「执行并高亮」，也可以在查询面板内按 ",
    shortcut("Ctrl"), " + ", shortcut("Enter"), " 或 ", shortcut("⌘"), " + ", shortcut("Enter"), "。",
  );
  const pickerControls = element("p");
  pickerControls.append(
    "开启任一拾取模式后，按住 ", shortcut("Ctrl"), " 并左键点击网页元素。直接点击仍可正常使用页面。",
  );
  const pickingHelp = element("p");
  pickingHelp.append(
    "「拾取元素」生成单个节点的路径。「拾取多个」可连续选择同一框架中的节点，按 ",
    shortcut("Esc"),
    " 完成。",
  );
  const similarHelp = element("p");
  similarHelp.append(
    "「拾取相似」依次选择同一网页或 iframe 内的两个不同元素。面板显示两条样本 XPath，并查询提取出的表达式。若两个样本结构无法对齐，重新选择第二个样本即可。按 ",
    shortcut("Esc"), " 取消拾取。",
  );
  const iframeExample = element("pre");
  iframeExample.append(element("code", { textContent: "//iframe[@id='orders']\n//button[@data-action='edit']" }));
  section.append(
    element("h3", { textContent: "执行与查看结果" }),
    runHelp,
    element("p", {
      textContent: "用「上一项」「下一项」或点击命中列表切换结果。在 DOM 分析区查看节点层级和局部源码，复制分析或 AI 提示词。用「清除高亮」移除结果和高亮。",
    }),
    element("h3", { textContent: "在网页中拾取" }),
    pickerControls,
    pickingHelp,
    similarHelp,
    element("h3", { textContent: "查询 iframe" }),
    element("p", {
      textContent: "单行 XPath 在可访问的页面框架中查询。定位单层 iframe 内的节点，可在第一行写 iframe 的 XPath，第二行写框架内的 XPath。",
    }),
    iframeExample,
    element("p", { textContent: "查询使用浏览器原生 XPath 1.0，表达式需返回节点。属性与文本节点独立计数，高亮对应的页面元素。" }),
  );
  return section;
}

function createAbout(copy) {
  const section = element("section", { id: "about-section", className: "reference-content author" });
  const link = element("a", { href: authorUrl, textContent: authorUrl });
  const button = element("button", { id: "copy-github", type: "button", textContent: "复制作者链接" });
  button.addEventListener("click", () => copy(authorUrl, "作者链接"));
  section.append(link, button);
  return section;
}

export function createReferenceSections({ copy }) {
  return { examples: createExamples(copy), help: createHelp(), about: createAbout(copy) };
}
