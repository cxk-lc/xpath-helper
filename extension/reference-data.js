export const categories = [
  { id: "all", label: "全部" },
  { id: "basics", label: "基础" },
  { id: "attributes", label: "属性" },
  { id: "text", label: "文本" },
  { id: "axes", label: "轴" },
];

const examples = [
  {
    title: "查找有链接地址的元素",
    category: "basics",
    xpath: "//a[@href]",
  },
  {
    title: "按 ID 定位按钮",
    category: "attributes",
    xpath: "//button[@id='submit']",
  },
  {
    title: "按显示文字定位按钮",
    category: "text",
    xpath: "//button[normalize-space(.)='保存']",
  },
  {
    title: "查找紧随标签的输入框",
    category: "axes",
    xpath: "//label[@for='email']/following-sibling::input[1]",
  },
  {
    title: "查找指定容器中的按钮",
    category: "basics",
    xpath: "//*[@id='actions']//button",
  },
  {
    title: "查找表格中最后一行",
    category: "basics",
    xpath: "//table/tbody/tr[last()]",
  },
  {
    title: "查找属性值以指定文字开头的链接",
    category: "attributes",
    xpath: "//a[starts-with(@href, '/orders/')]",
  },
  {
    title: "按完整 class 名称匹配",
    category: "attributes",
    xpath: "//*[contains(concat(' ', normalize-space(@class), ' '), ' item ')]",
  },
  {
    title: "查找包含指定文字的单元格",
    category: "text",
    xpath: "//td[contains(normalize-space(.), '待付款')]",
  },
  {
    title: "查找段落的直接文本节点",
    category: "text",
    xpath: "//p/text()[normalize-space()]",
  },
  {
    title: "查找输入框前最近的标签",
    category: "axes",
    xpath: "//input[@id='email']/preceding-sibling::label[1]",
  },
  {
    title: "查找按钮所属的表单",
    category: "axes",
    xpath: "//button[@id='submit']/ancestor::form[1]",
  },
].map((example) => ({
  ...example,
  categoryLabel: categories.find((category) => category.id === example.category).label,
}));

export function searchExamples(query, categoryId = "all") {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return examples.filter((example) => {
    if (categoryId !== "all" && example.category !== categoryId) return false;
    const fields = [example.title, example.categoryLabel, example.xpath].join("\n").toLowerCase();
    return terms.every((term) => fields.includes(term));
  });
}

export function referenceSection(search) {
  const requested = new URLSearchParams(search).get("section");
  return requested === "help" || requested === "about" ? requested : "examples";
}
