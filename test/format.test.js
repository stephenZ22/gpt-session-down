import assert from "node:assert/strict";
import test from "node:test";
import { cleanDocTitle, fileBase, renderMarkdown, timestampToIso } from "../extension/lib/format.js";
import { parseMarkdown } from "../extension/lib/pdf.js";

test("timestampToIso accepts seconds, millis, and microseconds", () => {
  assert.equal(timestampToIso(1700000000), "2023-11-14T22:13:20.000Z");
  assert.equal(timestampToIso(1700000000000), "2023-11-14T22:13:20.000Z");
  assert.equal(timestampToIso(1700000000000000), "2023-11-14T22:13:20.000Z");
  assert.equal(timestampToIso("2026-11-26T00:00:00.000Z"), "2026-11-26T00:00:00.000Z");
  assert.equal(timestampToIso(0), null);
  assert.equal(timestampToIso("nope"), null);
});

test("cleanDocTitle strips the site name", () => {
  assert.equal(cleanDocTitle("分支测试 - ChatGPT"), "分支测试");
  assert.equal(cleanDocTitle("Gemini - 天气"), "天气");
  assert.equal(cleanDocTitle("ChatGPT"), "");
  assert.equal(cleanDocTitle("翻译 - DeepSeek"), "翻译");
  assert.equal(cleanDocTitle("DeepSeek"), "");
});

test("renderMarkdown quotes titles and merges the same speaker", () => {
  const markdown = renderMarkdown({
    source: "chatgpt",
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    title: "冒号: 标题",
    url: "https://chatgpt.com/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    createdAt: null,
    updatedAt: "2026-11-26T01:02:03.000Z",
    exportedAt: "2026-11-26T01:02:03.000Z",
    userName: "张三",
    messages: [
      { role: "user", content: "你好" },
      { role: "assistant", content: "第一段" },
      { role: "assistant", content: "第二段" },
    ],
  });
  assert.match(markdown, /title: "冒号: 标题"/);
  assert.match(markdown, /user: 张三/);
  assert.match(markdown, /<!-- speaker:user -->\n## 张三/);
  assert.match(markdown, /<!-- speaker:assistant -->\n## ChatGPT/);
  assert.doesNotMatch(markdown, /## 你/);
  assert.equal(markdown.match(/## ChatGPT/g).length, 1);
  const roles = parseMarkdown(markdown).filter((block) => block.role).map((block) => block.role);
  assert.deepEqual(roles, ["user", "assistant"]);
  assert.equal(parseMarkdown(markdown).find((block) => block.role === "user").text, "张三");
  assert.match(markdown, /第一段\n\n第二段/);
  assert.equal(fileBase({
    title: "冒号: 标题",
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    updatedAt: "2026-11-26T01:02:03.000Z",
  }, 0), "001-20261126-冒号 标题-aaaaaaaa");
});

test("incomplete exports warn that the page may be partial", () => {
  const markdown = renderMarkdown({
    source: "gemini",
    id: "abc123",
    title: "未命名对话",
    exportedAt: "2026-11-26T01:02:03.000Z",
    incomplete: true,
    via: "dom",
    messages: [{ role: "assistant", content: "只看到这一段" }],
  });
  assert.match(markdown, /长对话可能缺前面的内容/);
  assert.match(markdown, /## Gemini/);
});

test("a missing account name is labeled 用户", () => {
  const markdown = renderMarkdown({
    source: "deepseek",
    id: "abc",
    title: "未命名对话",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages: [{ role: "user", content: "问" }],
  });
  assert.match(markdown, /<!-- speaker:user -->\n## 用户/);
  assert.doesNotMatch(markdown, /## 你/);
  assert.equal(parseMarkdown(markdown).find((block) => block.role === "user").text, "用户");
});
