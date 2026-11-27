import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdown } from "../extension/lib/format.js";
import { flattenChatWidgets, normalizeWidgetState } from "../extension/lib/widgets.js";
import { parseMarkdown } from "../extension/lib/pdf.js";

test("cards, arrows, and grids become ordinary markdown", () => {
  const markdown = flattenChatWidgets(`
介绍在上面。

<box border radius="xl" padding={4} gap={3}>
  <box background="surface-secondary" radius="lg" padding={3} align="center">
    <icon name="lightbulb" size="2xl"/>
    **你的创业想法**

    <text color="secondary" size="sm">例如：家庭库存 App</text>
  </box>
  <box align="center">
    <icon name="arrow-down" size="xl" color="secondary"/>
  </box>
  <grid columns={2} gap={2}>
    <grid-item>
      <box><icon name="search" size="lg"/>市场验证</box>
    </grid-item>
    <grid-item>
      <box>产品设计</box>
    </grid-item>
  </grid>
</box>

注意在下面。
`);
  assert.doesNotMatch(markdown, /<(box|icon|text|grid|grid-item)\b/);
  assert.match(markdown, /介绍在上面。\n\n\*\*你的创业想法\*\*/);
  assert.match(markdown, /\*\*你的创业想法\*\*\n\n\*例如：家庭库存 App\*/);
  assert.match(markdown, /\*例如：家庭库存 App\*\n\n---\n\n- 市场验证\n- 产品设计/);
  assert.match(markdown, /- 产品设计\n\n注意在下面。/);
});

test("folder rows, numbered steps, and badges keep their text", () => {
  const markdown = flattenChatWidgets(`
<row align="center" gap={2}>
  <icon name="folder-open" size="lg" color="#D4A72C"/>
  **idea-to-product/**
</row>
<list connector="solid" marker="number" gap={2}>
  <list-item>**明确目标**

    这个 Skill 要解决什么问题？
  </list-item>
  <list-item>**收集专业方法**

    把分析框架整理出来。
  </list-item>
</list>
<badge color="success">最容易制作</badge>
`);
  assert.match(markdown, /\*\*idea-to-product\/\*\*/);
  assert.match(markdown, /1\. \*\*明确目标\*\*\n\n {3}这个 Skill 要解决什么问题？/);
  assert.match(markdown, /2\. \*\*收集专业方法\*\*\n\n {3}把分析框架整理出来。/);
  assert.match(markdown, /\*\*最容易制作\*\*/);
  assert.doesNotMatch(markdown, /<(row|icon|list|list-item|badge)\b/);
});

test("an unquoted row stays a side-by-side caption and does not leak the tag", () => {
  const markdown = flattenChatWidgets(`
<box gap={3}>
  <row align=start gap={3}>
    <AsyncImage query="Docker bridge network architecture diagram docker0 containers" aspectRatio="5:4" maxWidth="112px"/>
    <box flex="1" gap={1}>
      **Bridge**

      默认网络模式。容器拥有独立 IP，通过 Linux Bridge 与其他容器、宿主机通信。
      <badge color="success">重点掌握</badge>
    </box>
  </row>
</box>
`);
  assert.match(markdown, /图片：Docker bridge network architecture diagram docker0 containers/);
  assert.match(markdown, /\*\*Bridge\*\*/);
  assert.match(markdown, /默认网络模式/);
  assert.match(markdown, /\*\*重点掌握\*\*/);
  assert.doesNotMatch(markdown, /<\/?row\b|align=start/);
});

test("quizzes keep every branch and the button label, and drop the script", () => {
  const markdown = flattenChatWidgets(`
{@body const [scope,setScope] = DIL.useState("workflow")}
<box>
  <title size="lg">Skill 拆分判断器</title>
  <text weight="medium">1. 你想解决哪类任务？</text>
  <radio-group value={scope} onChange={setScope} direction="col">
    <radio value="single">一个明确的任务</radio>
    <radio value="workflow">一条完整业务链</radio>
  </radio-group>
  {#if scope === "single"}
    **先做一个独立 Skill。**
  {:else if scope === "workflow"}
    **一个主 Skill + 多个专业子 Skill。**
  {:else}
    **Skill + 工具 + 执行工作流。**
  {/if}
  <button block onClick={() => GenUI.issueNewTurn("请设计项目组。运行方式："+({"manual":"手动","orchestrated":"主控"}[mode]))}>按我的选择设计项目组</button>
</box>
`);
  assert.doesNotMatch(markdown, /DIL|GenUI|\{#if|\{:else|\{@body|<radio|<button|<title/);
  assert.match(markdown, /### Skill 拆分判断器/);
  assert.match(markdown, /\*\*1\. 你想解决哪类任务？\*\*/);
  assert.match(markdown, /- \[ \] 一个明确的任务\n- \[x\] 一条完整业务链/);
  assert.match(markdown, /\*\*未选：选择「一个明确的任务」时\*\*\n\n\*\*先做一个独立 Skill。\*\*/);
  assert.match(markdown, /\*\*已选：选择「一条完整业务链」时\*\*\n\n\*\*一个主 Skill \+ 多个专业子 Skill。\*\*/);
  assert.match(markdown, /\*\*未选：其他情况\*\*\n\n\*\*Skill \+ 工具 \+ 执行工作流。\*\*/);
  assert.match(markdown, /> \*\*按我的选择设计项目组\*\*/);
  const blocks = parseMarkdown(markdown);
  const list = blocks.find((block) => block.type === "list" && block.items.some((item) => item.text.includes("业务链")));
  assert.equal(list.items.find((item) => item.text.includes("业务链")).checked, true);
  assert.equal(list.items.find((item) => item.text.includes("明确")).checked, false);
});

test("documents, citations, entities, and images become readable markdown", () => {
  const markdown = flattenChatWidgets(`
标准目录。<Cite refs={["turn777146search6"]}/>

<WritingBlock id="62841" variant="document">---
name: market-validation
---

# Market Validation Skill
</WritingBlock>

<title size="md">1. <Entity category="software" value="Superpowers" disambig="obra/superpowers" /></title>
<AsyncImage query="Anthropic Claude AI logo" aspectRatio="1:1"/>
官方文档在 \`~/.grok/skills/<skill-name>/SKILL.md\`。
`);
  assert.match(markdown, /标准目录。\n\n```markdown\n---\nname: market-validation/);
  assert.match(markdown, /# Market Validation Skill\n```/);
  assert.match(markdown, /### 1\. Superpowers/);
  assert.match(markdown, /图片：Anthropic Claude AI logo/);
  assert.match(markdown, /~\/\.grok\/skills\/<skill-name>\/SKILL\.md/);
  assert.doesNotMatch(markdown, /<Cite|<WritingBlock|<Entity|<AsyncImage/);
});

test("code fences and ordinary markdown stay untouched", () => {
  const fenced = "示例：\n\n```html\n<box padding={4}>\n  不要解析\n</box>\n```\n\n后面的普通段落。";
  assert.equal(flattenChatWidgets(fenced), fenced);
  const plain = "| 概念 | 作用 |\n|---|---|\n| Skill | 规范 |\n\n```go\nfunc main() {}\n```\n";
  assert.equal(flattenChatWidgets(plain), plain);
  assert.equal(flattenChatWidgets("比较 a < b，以及 `<box>` 这个写法。"), "比较 a < b，以及 `<box>` 这个写法。");
});

test("renderMarkdown flattens ChatGPT cards and leaves other sites alone", () => {
  const messages = [{ role: "assistant", content: "<title size=\"lg\">卡片标题</title>\n\n<box>正文</box>" }];
  const chatgpt = renderMarkdown({
    source: "chatgpt",
    id: "abc",
    title: "卡片",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages,
  });
  assert.match(chatgpt, /### 卡片标题\n\n正文/);
  assert.doesNotMatch(chatgpt, /<title|<box/);
  const blocks = parseMarkdown(chatgpt);
  assert.ok(blocks.some((block) => block.type === "heading" && block.text === "卡片标题"));
  const gemini = renderMarkdown({
    source: "gemini",
    id: "abc",
    title: "卡片",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages,
  });
  assert.match(gemini, /<title size="lg">卡片标题<\/title>/);
});

test("a saved click overrides the model default", () => {
  const src = `
{@body const [scope,setScope] = DIL.useState("workflow")}
<radio-group value={scope}>
  <radio value="single">一个明确的任务</radio>
  <radio value="workflow">一条完整业务链</radio>
</radio-group>
{#if scope === "single"}
先做一个独立 Skill。
{:else if scope === "workflow"}
一条业务链。
{:else}
其他做法。
{/if}`;
  const picked = flattenChatWidgets(src, { scope: "single" });
  assert.match(picked, /- \[x\] 一个明确的任务\n- \[ \] 一条完整业务链/);
  assert.match(picked, /\*\*已选：选择「一个明确的任务」时\*\*/);
  assert.match(picked, /\*\*未选：选择「一条完整业务链」时\*\*/);
  assert.match(picked, /\*\*未选：其他情况\*\*/);
  assert.match(picked, /先做一个独立 Skill。/);
  assert.match(picked, /一条业务链。/);
});

test("an unknown radio stays unmarked and a quoted value is not a state key", () => {
  const unknown = flattenChatWidgets(`
<radio-group value={scope}>
  <radio value="single">甲</radio>
  <radio value="workflow">乙</radio>
</radio-group>
{#if scope === "single"}
独立。
{:else}
其他。
{/if}`);
  assert.match(unknown, /- 甲\n- 乙/);
  assert.doesNotMatch(unknown, /\[[ xX]\]|已选|未选/);
  assert.match(unknown, /\*\*选择「甲」时\*\*/);
  assert.match(unknown, /\*\*其他情况\*\*/);
  const literal = flattenChatWidgets(`
{@body const [scope,setScope] = DIL.useState("workflow")}
<radio-group value="scope">
  <radio value="scope">字面</radio>
  <radio value="workflow">变量值</radio>
</radio-group>`);
  assert.match(literal, /- \[x\] 字面\n- \[ \] 变量值/);
});

test("checkboxes mark a saved map and leave an unknown box unmarked", () => {
  const markdown = flattenChatWidgets(`
{@body const [bag, setBag] = DIL.useState({"牛腩": true, "青菜": false}, {key: "checked"})}
<checkbox checked={!!checked["牛腩"]}>牛腩</checkbox>
<checkbox checked={!!checked["青菜"]}>青菜</checkbox>
<checkbox checked={agreed}>同意</checkbox>
<checkbox checked>已勾</checkbox>
<checkbox checked={false}>未勾</checkbox>
`);
  assert.match(markdown, /- \[x\] 牛腩\n- \[ \] 青菜/);
  assert.match(markdown, /^同意$/m);
  assert.doesNotMatch(markdown, /\[[ xX]\] 同意/);
  assert.match(markdown, /- \[x\] 已勾/);
  assert.match(markdown, /- \[ \] 未勾/);
  assert.doesNotMatch(markdown, /useState|\{@body|<checkbox/);
});

test("defaults inside a fence or a document do not select a radio", () => {
  const fenced = "```\n{@body const [scope,setScope] = DIL.useState(\"workflow\")}\n```\n<radio-group value={scope}>\n  <radio value=\"workflow\">乙</radio>\n</radio-group>\n";
  assert.match(flattenChatWidgets(fenced), /^- 乙$/m);
  assert.doesNotMatch(flattenChatWidgets(fenced), /\[[ xX]\]/);
  const documented = flattenChatWidgets(`
<WritingBlock>
const [scope,setScope] = DIL.useState("workflow")
</WritingBlock>
{@body const [scope,setScope] = DIL.useState("single")}
<radio-group value={scope}>
  <radio value="single">甲</radio>
  <radio value="workflow">乙</radio>
</radio-group>`);
  assert.match(documented, /- \[x\] 甲\n- \[ \] 乙/);
});

test("saved widget state unwraps one wrapper and keeps a checkbox map", () => {
  assert.deepEqual(normalizeWidgetState({
    "body:5": { scope: "manual", checked: { "牛腩": true } },
    scope: "clicked",
  }), {
    checked: { "牛腩": true },
    scope: "clicked",
  });
  assert.deepEqual(normalizeWidgetState("{}"), {});
  assert.deepEqual(normalizeWidgetState(null), {});
});

test("renderMarkdown uses the click saved on the message", () => {
  const content = `{@body const [scope,setScope] = DIL.useState("workflow")}
<radio-group value={scope}>
  <radio value="single">甲</radio>
  <radio value="workflow">乙</radio>
</radio-group>`;
  const markdown = renderMarkdown({
    source: "chatgpt",
    id: "abc",
    title: "选择",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages: [{ role: "assistant", content, widgetState: { scope: "single" } }],
  });
  assert.match(markdown, /- \[x\] 甲\n- \[ \] 乙/);
});

test("code blocks keep a directory tree and drop the private tag", () => {
  const markdown = flattenChatWidgets(`
说明。

<CodeBlock language="text" editable>
linux-network-to-container-network/
│
├── README.md
│
└── modules/
    └── 01-network-fundamentals/
        ├── lesson.md
        └── lab.md
</CodeBlock>

<CodeBlock language="json" editable>
{
  "course": "linux-network-to-container-network"
}
</CodeBlock>

<CodeBlock language="html" editable>
<box>不要解析</box>
</CodeBlock>

官方说明：<Link ref="turn1" title="Vercel Skills 官方兼容性列表"/>。
\`SKILL.md\` <spacer/>
<caption>示意图。应引用原始截图。</caption>
`);
  assert.match(markdown, /```text\nlinux-network-to-container-network\/\n│\n├── README.md\n│\n└── modules\/\n {4}└── 01-network-fundamentals\/\n {8}├── lesson\.md\n {8}└── lab\.md\n```/);
  assert.match(markdown, /```json\n\{\n {2}"course": "linux-network-to-container-network"\n\}\n```/);
  assert.match(markdown, /```html\n<box>不要解析<\/box>\n```/);
  assert.match(markdown, /官方说明：Vercel Skills 官方兼容性列表。/);
  assert.match(markdown, /示意图。应引用原始截图。/);
  assert.doesNotMatch(markdown, /<CodeBlock|<\/CodeBlock>|<Link|<spacer|<caption|editable/);
  const code = parseMarkdown(markdown).find((block) => block.type === "code" && block.lang === "text");
  assert.match(code.text, / {8}└── lab\.md/);
});

test("a citation inside a markdown table keeps the title", () => {
  const markdown = flattenChatWidgets(`| 项目 | 特点 |
|---|---|
| <Link ref="turn587724search3" title="K Teach"/> | 完整教学流程 |
`);
  assert.match(markdown, /\| K Teach \| 完整教学流程 \|/);
  assert.doesNotMatch(markdown, /<Link/);
});
