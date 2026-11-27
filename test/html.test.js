import assert from "node:assert/strict";
import test from "node:test";
import { buildDownload } from "../extension/lib/export.js";
import { renderTranscriptHtml } from "../extension/lib/html.js";

function page(messages, extra = {}) {
  return renderTranscriptHtml({
    source: "chatgpt",
    id: "abc",
    title: "卡片 <script>",
    url: "https://chatgpt.com/c/abc",
    updatedAt: "2026-11-26T01:02:03.000Z",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages,
    ...extra,
  });
}

test("html export draws cards and escapes the page", () => {
  const html = page([
    { role: "user", content: "看这个 <script>alert(1)</script>" },
    { role: "assistant", content: `
<box border radius="lg" padding={3}>
  <title size="lg">你的创业想法</title>
  <text color="secondary" size="sm">例如：家庭库存 App</text>
  <box align="center"><icon name="arrow-down" size="xl"/></box>
  <grid columns={2}>
    <grid-item><box border>市场验证</box></grid-item>
    <grid-item><box border>产品设计</box></grid-item>
  </grid>
  <button onClick={() => GenUI.issueNewTurn("secret")}>按我的选择</button>
</box>
` },
  ]);
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /<h1 class="title">卡片 &lt;script&gt;<\/h1>/);
  assert.match(html, /<section class="turn user">[\s\S]*<p class="who">用户<\/p>/);
  assert.match(html, /<section class="turn assistant">[\s\S]*<p class="who">ChatGPT<\/p>/);
  assert.match(html, /<h3>你的创业想法<\/h3>/);
  assert.match(html, /<p class="muted">例如：家庭库存 App<\/p>/);
  assert.match(html, /class="card"/);
  assert.match(html, /class="grid" style="--cols:2"/);
  assert.match(html, /市场验证/);
  assert.match(html, /产品设计/);
  assert.match(html, /<div class="arrow">↓<\/div>/);
  assert.match(html, /<p class="action">按我的选择<\/p>/);
  assert.match(html, /href="https:\/\/chatgpt.com\/c\/abc"/);
  assert.doesNotMatch(html, /<script|GenUI|onClick|onclick/i);
});

test("a row keeps the thumbnail narrow and the note beside it", () => {
  const html = page([{
    role: "assistant",
    content: `
<box gap={3}>
  <row align=start gap={3}>
    <AsyncImage query="Docker bridge" aspectRatio="5:4" maxWidth="112px"/>
    <box flex="1" gap={1}>
      **Bridge**

      默认网络模式。
      <badge color="success">重点掌握</badge>
    </box>
  </row>
</box>
`,
  }]);
  assert.match(html, /<div class="row align-start" style="align-items:flex-start;gap:12px">/);
  assert.match(html, /<p class="figure" style="flex:0 0 112px;width:112px;max-width:112px">图片：Docker bridge<\/p>/);
  assert.match(html, /<div class="stack" style="gap:4px;flex:1 1 auto">/);
  assert.match(html, /重点掌握/);
  assert.doesNotMatch(html, /<row|align=start|maxWidth/);
});

test("html keeps markdown tables, code, and safe links", () => {
  const html = page([
    { role: "assistant", content: `## 对照

| 概念 | 作用 |
|---|---|
| Skill | 规范 |

\`\`\`html
<script>alert(1)</script>
\`\`\`

[文档](https://example.com/a)
[点我](javascript:alert(1))
![图表](file-service://chart)
标识符 file_name 保持原样。
` },
  ]);
  assert.match(html, /<h3>对照<\/h3>/);
  assert.match(html, /<th>概念<\/th>/);
  assert.match(html, /<td>规范<\/td>/);
  assert.match(html, /<code class="language-html">&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<a href="https:\/\/example.com\/a">文档<\/a>/);
  assert.match(html, /点我/);
  assert.match(html, /class="figure">图表</);
  assert.match(html, /file_name/);
  assert.doesNotMatch(html, /javascript:|file-service|<script>/);
});

test("an https image loads in place and keeps a caption plus the address", () => {
  const html = page([{
    role: "assistant",
    content: "![架构图](https://example.com/arch.png)\n\n![坏图](javascript:alert(1))",
  }]);
  assert.match(html, /<figure class="remote-figure"><img alt="架构图" src="https:\/\/example.com\/arch.png" onerror="this\.closest\('figure'\)\.classList\.add\('failed'\)">/);
  assert.match(html, /<figcaption class="fallback"><span class="figure">架构图<\/span><a href="https:\/\/example.com\/arch.png">https:\/\/example.com\/arch.png<\/a><\/figcaption>/);
  assert.match(html, /\.remote-figure \.fallback \{ display: none; \}/);
  assert.match(html, /\.remote-figure\.failed img \{ display: none; \}/);
  assert.match(html, /class="figure">坏图</);
  assert.doesNotMatch(html, /javascript:/);
});

test("a data image is embedded and a quiz keeps every branch", () => {
  const png = "data:image/png;base64,aaaa";
  const html = page([{
    role: "assistant",
    content: `![图](${png})

<radio-group value={scope}>
  <radio value="single">一个明确的任务</radio>
  <radio value="workflow">一条完整业务链</radio>
</radio-group>
{#if scope === "single"}
先做一个独立 Skill。
{:else}
一个主 Skill。
{/if}`,
  }]);
  assert.match(html, /<img alt="图" src="data:image\/png;base64,aaaa">/);
  assert.match(html, /<ul class="options"><li>一个明确的任务<\/li><li>一条完整业务链<\/li><\/ul>/);
  assert.match(html, /选择「一个明确的任务」时/);
  assert.match(html, /其他情况/);
  assert.match(html, /一个主 Skill。/);
  assert.doesNotMatch(html, /已选|未选/);
});

test("html marks the selected radio and the matching branch", () => {
  const html = page([{
    role: "assistant",
    content: `{@body const [scope,setScope] = DIL.useState("workflow")}
<radio-group value={scope}>
  <radio value="single">一个明确的任务</radio>
  <radio value="workflow">一条完整业务链</radio>
</radio-group>
{#if scope === "single"}
先做一个独立 Skill。
{:else}
一个主 Skill。
{/if}`,
    widgetState: { scope: "single" },
  }]);
  assert.match(html, /<ul class="options known"><li class="on">一个明确的任务<\/li><li>一条完整业务链<\/li><\/ul>/);
  assert.match(html, /class="branch on"/);
  assert.match(html, /已选：选择「一个明确的任务」时/);
  assert.match(html, /class="branch off"/);
  assert.match(html, /未选：其他情况/);
  assert.match(html, /一个主 Skill。/);
  assert.match(html, /先做一个独立 Skill。/);
});

test("html keeps a code block tree and a citation title", () => {
  const html = page([{
    role: "assistant",
    content: `<CodeBlock language="text" editable>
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

官方说明：<Link ref="turn1" title="Vercel Skills 官方兼容性列表"/>。
<caption>示意图。应引用原始截图。</caption>

| 项目 | 特点 |
|---|---|
| <Link ref="turn587724search3" title="K Teach"/> | 完整教学流程 |
`,
  }]);
  assert.match(html, /<pre><code class="language-text">linux-network-to-container-network\/\n│\n├── README.md\n│\n└── modules\/\n {4}└── 01-network-fundamentals\/\n {8}├── lesson.md\n {8}└── lab.md<\/code><\/pre>/);
  assert.match(html, /<pre><code class="language-json">\{\n {2}&quot;course&quot;: &quot;linux-network-to-container-network&quot;\n\}<\/code><\/pre>/);
  assert.match(html, /Vercel Skills 官方兼容性列表/);
  assert.match(html, /示意图。应引用原始截图。/);
  assert.match(html, /<th>项目<\/th>/);
  assert.match(html, /<td>K Teach<\/td>/);
  assert.doesNotMatch(html, /CodeBlock|editable|&lt;Link|&lt;spacer|&lt;caption|<box>/);
});

test("html marks checkboxes from a boolean map", () => {
  const html = page([{
    role: "assistant",
    content: `<checkbox checked={!!checked["牛腩"]}>牛腩</checkbox>
<checkbox checked={!!checked["青菜"]}>青菜</checkbox>
<checkbox checked={agreed}>同意</checkbox>`,
    widgetState: { checked: { "牛腩": true, "青菜": false } },
  }]);
  assert.match(html, /<p class="check on">☑ 牛腩<\/p>/);
  assert.match(html, /<p class="check">☐ 青菜<\/p>/);
  assert.match(html, /<p>同意<\/p>/);
  assert.doesNotMatch(html, /[☑☐] 同意/);
});

test("html is its own download and is not added to both", async () => {
  const transcript = {
    source: "chatgpt",
    id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    title: "一条",
    updatedAt: "2026-11-26T01:02:03.000Z",
    exportedAt: "2026-11-26T01:02:03.000Z",
    messages: [{ role: "user", content: "问" }],
    userName: "李四",
  };
  const html = await buildDownload("chatgpt", [transcript], "html");
  assert.equal(html.length, 1);
  assert.match(html[0].filename, /\.html$/);
  assert.equal(html[0].mime, "text/html;charset=utf-8");
  assert.match(html[0].text, /<p class="who">李四<\/p>/);
  assert.doesNotMatch(html[0].text, /<p class="who">你<\/p>/);
  const both = await buildDownload("chatgpt", [transcript], "both");
  assert.equal(both.length, 1);
  assert.match(both[0].filename, /\.zip$/);
});
