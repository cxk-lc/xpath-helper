const assert = require("node:assert/strict");
const { test } = require("node:test");

const data = import("../extension/reference-data.js");

test("matches expressions, descriptions, and categories case-insensitively", async () => {
  const { searchExamples } = await data;
  const siblingExamples = searchExamples(" SIBLING ");
  assert.equal(siblingExamples.length, 2);
  assert.ok(siblingExamples.every((example) => example.xpath.includes("sibling")));
  assert.equal(searchExamples("显示文字")[0].xpath, "//button[normalize-space(.)='保存']");
  assert.ok(searchExamples("文本").some((example) => example.title === "按显示文字定位按钮"));
  assert.deepEqual(searchExamples("不存在的表达式"), []);
});

test("selected category and all search terms must match", async () => {
  const { categories, searchExamples } = await data;
  const attributeExamples = searchExamples("", "attributes");
  assert.ok(attributeExamples.length > 0);
  assert.ok(attributeExamples.every((example) => example.category === "attributes"));
  assert.deepEqual(searchExamples("sibling", "attributes"), []);
  assert.equal(searchExamples("标签 following-sibling", "axes").length, 1);
  assert.equal(searchExamples("   ").length, searchExamples("", "all").length);
  assert.ok(categories.slice(1).every((category) => searchExamples("", category.id).length > 0));
});

test("resolves known routes and defaults to the example library", async () => {
  const { referenceSection } = await data;
  assert.equal(referenceSection(""), "examples");
  assert.equal(referenceSection("?section=examples"), "examples");
  assert.equal(referenceSection("?section=help"), "help");
  assert.equal(referenceSection("?section=about"), "about");
  assert.equal(referenceSection("?section=unsupported"), "examples");
});
