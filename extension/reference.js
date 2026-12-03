import { categories, referenceSection, searchExamples } from "./reference-data.js";

const section = referenceSection(window.location.search);
const nav = document.querySelector(`.section-links [data-section="${section}"]`);
nav.setAttribute("aria-current", "page");
document.getElementById(`${section}-section`).hidden = false;
document.title = `${nav.textContent} · XPath 助手`;

const status = document.getElementById("copy-status");

async function copyText(text, confirmation) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = confirmation;
  } catch {
    status.textContent = "复制失败，请选中文字后手动复制。";
  }
}

if (section === "examples") {
  const search = document.getElementById("sample-search");
  const categoryList = document.getElementById("example-categories");
  const list = document.getElementById("example-list");
  const empty = document.getElementById("no-examples");
  const template = document.getElementById("example-template");
  const idleStatus = "可复制表达式到查询框使用";
  let activeCategory = "all";

  function renderExamples() {
    const examples = searchExamples(search.value, activeCategory);
    const rows = examples.map((example) => {
      const row = template.content.firstElementChild.cloneNode(true);
      row.querySelector(".example-title").textContent = example.title;
      row.querySelector(".example-category").textContent = example.categoryLabel;
      row.querySelector(".example-code").textContent = example.xpath;
      const copy = row.querySelector(".copy-example");
      copy.setAttribute("aria-label", `复制示例：${example.title}`);
      copy.title = `复制示例：${example.title}`;
      copy.addEventListener("click", () => copyText(example.xpath, "已复制 XPath。"));
      return row;
    });
    list.replaceChildren(...rows);
    list.scrollTop = 0;
    list.hidden = rows.length === 0;
    empty.hidden = rows.length > 0;
    status.textContent = idleStatus;
  }

  for (const category of categories) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "category-button";
    button.textContent = category.label;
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
  document.getElementById("footer-help").hidden = false;
  renderExamples();
} else if (section === "about") {
  document.getElementById("copy-wechat").addEventListener("click", () => {
    copyText(document.getElementById("author-wechat").textContent, "已复制作者微信。");
  });
}
