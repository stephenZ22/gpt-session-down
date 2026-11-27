import { roleLabel } from "./format.js";
import { branchStatus, checkboxSelection, cleanText, parseChatPieces, radioMarks, softenPrivateTags } from "./widgets.js";

const ARROWS = {
  "arrow-down": "↓",
  "arrow-up": "↑",
  "arrow-left": "←",
  "arrow-right": "→",
  "arrow-down-up": "↕",
  "git-branch": "↓",
};

const PAGE_STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  background: #f4f1ea;
  color: #1f1c16;
  font: 16px/1.65 "PingFang SC", "Noto Sans SC", "Source Han Sans SC", sans-serif;
}
main { max-width: 820px; margin: 0 auto; padding: 32px 20px 64px; }
.title { margin: 0 0 8px; font-size: 28px; line-height: 1.3; }
.meta, .note, .figure, .muted { color: #6f6a60; }
.meta, .note, .figure { font-size: 13px; }
.turn {
  margin: 16px 0;
  padding: 14px 16px 8px;
  border-radius: 16px;
  print-color-adjust: exact;
}
.turn.user { background: #e7f2eb; border: 1px solid #c5ddd0; }
.turn.assistant { background: #fff; border: 1px solid #e4ddd0; }
.turn .who { margin: 0 0 8px; font-size: 13px; font-weight: 700; }
.turn.user .who { color: #1f6b4a; }
.turn.assistant .who { color: #5c564c; }
.turn .message > :first-child { margin-top: 0; }
a { color: #1f6b4a; }
h2 { margin: 22px 0 8px; font-size: 22px; line-height: 1.35; }
h3 { margin: 16px 0 8px; font-size: 18px; line-height: 1.4; }
h4 { margin: 14px 0 6px; font-size: 16px; }
p { margin: 8px 0; }
ul, ol { margin: 8px 0; padding-left: 1.3em; }
li { margin: 4px 0; }
li > p { margin: 4px 0; }
blockquote {
  margin: 10px 0;
  padding: 2px 12px;
  border-left: 3px solid #d9d2c5;
  color: #4c473f;
}
hr { border: 0; border-top: 1px solid #e4ddd0; margin: 16px 0; }
pre {
  overflow: auto;
  white-space: pre;
  margin: 12px 0;
  padding: 12px 14px;
  background: #fff;
  border: 1px solid #e4ddd0;
  border-radius: 10px;
  line-height: 1.5;
}
code { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: 0.92em; }
p code, li code, h2 code, h3 code { background: #efeae1; padding: 0 4px; border-radius: 4px; }
table { width: 100%; margin: 12px 0; border-collapse: collapse; background: #fff; }
th, td { border: 1px solid #e4ddd0; padding: 6px 8px; text-align: left; vertical-align: top; }
th { background: #e8efea; }
img { max-width: 100%; height: auto; }
figure { margin: 12px 0; }
.remote-figure .fallback { display: none; }
.remote-figure.failed img { display: none; }
.remote-figure.failed .fallback { display: block; }
.remote-figure .fallback a { display: block; overflow-wrap: anywhere; }
.card, .branch, ul.options li {
  background: #fff;
  border: 1px solid #e4ddd0;
}
.card {
  margin: 10px 0;
  padding: 14px 16px;
  border-radius: 16px;
}
.center { text-align: center; }
.stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0;
}
.grid {
  display: grid;
  grid-template-columns: repeat(var(--cols, 2), minmax(0, 1fr));
  gap: 10px;
  margin: 10px 0;
}
.cell { min-width: 0; }
.cell > .card, .cell > .stack { height: 100%; margin: 0; }
.row {
  display: flex;
  flex-flow: row wrap;
  align-items: flex-start;
  gap: 12px;
  margin: 8px 0;
}
.row > * { min-width: 0; }
.row > .stack,
.row > .card { flex: 1 1 12rem; }
.row > .figure { flex: 0 1 auto; margin: 0; }
.row > .aside { flex: 0 0 auto; }
.row.align-center { align-items: center; }
.row.align-end { align-items: flex-end; }
.row.align-stretch { align-items: stretch; }
.stack > .row { margin: 0; }
.arrow { margin: 4px 0; color: #6f6a60; text-align: center; font-size: 20px; line-height: 1; }
.badge {
  display: inline-block;
  margin: 4px 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: #e7f3ec;
  color: #1f6b4a;
  font-size: 12px;
  font-weight: 650;
}
.action {
  margin: 12px 0 0;
  padding: 10px 14px;
  border-radius: 10px;
  background: #1f6b4a;
  color: #fff;
  text-align: center;
  font-weight: 650;
}
.branch {
  margin: 10px 0;
  padding: 8px 12px;
  border-left: 3px solid #1f6b4a;
  border-radius: 0 10px 10px 0;
  background: rgba(31, 107, 74, 0.06);
}
.branch-label { margin: 0 0 6px; color: #1f6b4a; font-weight: 650; }
ul.options { list-style: none; padding-left: 0; }
ul.options li { margin: 4px 0; padding: 6px 10px; border-radius: 8px; }
ul.options.known li::before { content: "○ "; color: #6f6a60; }
ul.options.known li.on { border-color: #1f6b4a; font-weight: 650; }
ul.options.known li.on::before { content: "● "; color: #1f6b4a; }
.branch.off { border-left-color: #d9d2c5; background: transparent; }
.branch.off .branch-label { color: #6f6a60; }
.check { margin: 4px 0; }
.check.on { color: #1f6b4a; font-weight: 650; }
.emph { font-weight: 650; }
@media (max-width: 640px) {
  .grid { grid-template-columns: 1fr; }
}
@media print {
  body { background: #fff; }
  .card, .branch, pre, table { break-inside: avoid; }
}
`.trim();

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

function safeUrl(value) {
  const url = String(value ?? "").trim();
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) return url;
  if (/^data:image\/(?:png|jpe?g);base64,[a-z0-9+/=\s]+$/i.test(url)) return url;
  return "";
}

function inlineHtml(text) {
  const src = String(text ?? "");
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("**", i) || src.startsWith("__", i)) {
      const mark = src.slice(i, i + 2);
      const end = src.indexOf(mark, i + 2);
      if (end !== -1) {
        out += `<strong>${inlineHtml(src.slice(i + 2, end))}</strong>`;
        i = end + 2;
        continue;
      }
    }
    if ((src[i] === "*" || src[i] === "_") && src[i + 1] !== src[i] && src[i + 1] !== " ") {
      const underscore = src[i] === "_";
      const boundary = !underscore || i === 0 || /\W/.test(src[i - 1]);
      const end = src.indexOf(src[i], i + 1);
      const closed = end > i + 1 && (!underscore || /\W|$/.test(src[end + 1] || ""));
      if (boundary && closed) {
        out += `<em>${inlineHtml(src.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }
    if (src[i] === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i) {
        out += `<code>${esc(src.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }
    if (src.startsWith("![", i)) {
      const image = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(src.slice(i));
      if (image) {
        out += imageHtml(image[1], image[2]);
        i += image[0].length;
        continue;
      }
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(src.slice(i));
    if (link) {
      const href = safeUrl(link[2]);
      const label = inlineHtml(link[1]);
      out += href ? `<a href="${esc(href)}">${label}</a>` : label;
      i += link[0].length;
      continue;
    }
    out += esc(src[i]);
    i += 1;
  }
  return out;
}

function imageHtml(alt, src) {
  const href = safeUrl(src);
  const label = String(alt || "").trim() || "图片";
  if (!href) return `<span class="figure">${esc(label)}</span>`;
  if (href.startsWith("data:")) return `<img alt="${esc(label)}" src="${esc(href)}">`;
  const caption = `<span class="figure">${esc(label)}</span><a href="${esc(href)}">${esc(href)}</a>`;
  return `<figure class="remote-figure"><img alt="${esc(label)}" src="${esc(href)}" onerror="this.closest('figure').classList.add('failed')"><figcaption class="fallback">${caption}</figcaption></figure>`;
}

function paragraphHtml(text) {
  const trimmed = text.trim();
  const image = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
  if (image) return imageHtml(image[1], image[2]);
  return `<p>${inlineHtml(trimmed)}</p>`;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function fenceBlock(text) {
  const lines = String(text).replace(/\n$/, "").split("\n");
  const open = /^(```+|~~~+)\s*(\S*)/.exec(lines[0]) || ["", "```", ""];
  const fence = open[1];
  let end = lines.length;
  if (lines.length > 1 && lines[lines.length - 1].startsWith(fence)) end -= 1;
  const lang = open[2].replace(/[^A-Za-z0-9_+#.-]/g, "");
  const classAttr = lang ? ` class="language-${lang}"` : "";
  return `<pre><code${classAttr}>${esc(lines.slice(1, end).join("\n"))}</code></pre>`;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;

function markdownToHtml(src) {
  const lines = softenPrivateTags(src).replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let index = 0;
  const listAt = (line) => {
    const match = LIST_RE.exec(line);
    if (!match) return null;
    return { ordered: /\d/.test(match[2]), checked: match[3], text: match[4] };
  };
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = /^(```+|~~~+)/.exec(line);
    if (fence) {
      const body = [line];
      index += 1;
      while (index < lines.length && !lines[index].startsWith(fence[1])) {
        body.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) {
        body.push(lines[index]);
        index += 1;
      }
      blocks.push(fenceBlock(body.join("\n")));
      continue;
    }
    if (/^\s*\|/.test(line) && isSeparator(lines[index + 1] || "")) {
      const header = splitRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && /^\s*\|/.test(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      const head = `<tr>${header.map((cell) => `<th>${inlineHtml(cell)}</th>`).join("")}</tr>`;
      const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join("")}</tr>`).join("");
      blocks.push(`<table><thead>${head}</thead><tbody>${body}</tbody></table>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push("<hr>");
      index += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length + 1, 4);
      blocks.push(`<h${level}>${inlineHtml(heading[2].trim())}</h${level}>`);
      index += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push(`<blockquote>${markdownToHtml(quote.join("\n"))}</blockquote>`);
      continue;
    }
    const listed = listAt(line);
    if (listed) {
      const ordered = listed.ordered;
      const items = [];
      while (index < lines.length) {
        if (!lines[index].trim()) {
          let look = index + 1;
          while (look < lines.length && !lines[look].trim()) look += 1;
          const next = listAt(lines[look] || "");
          if (!next || next.ordered !== ordered) break;
          index += 1;
          continue;
        }
        const item = listAt(lines[index]);
        if (item && item.ordered === ordered) {
          items.push({ checked: item.checked, parts: [item.text] });
          index += 1;
          continue;
        }
        if (items.length && /^\s+\S/.test(lines[index])) {
          items[items.length - 1].parts.push(lines[index].trim());
          index += 1;
          continue;
        }
        break;
      }
      const tag = ordered ? "ol" : "ul";
      const body = items.map((item) => {
        const mark = item.checked == null ? "" : `${item.checked.toLowerCase() === "x" ? "☑" : "☐"} `;
        const inner = item.parts.map((part) => paragraphHtml(part)).join("");
        return `<li>${mark}${inner}</li>`;
      }).join("");
      blocks.push(`<${tag}>${body}</${tag}>`);
      continue;
    }
    const para = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^(```|~~~|#{1,6}\s|>\s?|\s*\|)/.test(lines[index]) && !listAt(lines[index]) && !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[index].trim())) {
      para.push(lines[index].trim());
      index += 1;
    }
    blocks.push(paragraphHtml(para.join(" ")));
  }
  return blocks.join("\n");
}

function renderInlineNodes(nodes) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") out += inlineHtml(softenPrivateTags(node.text).replace(/\s+/g, " "));
    else if (node.type === "el" && node.name === "Entity") out += esc(node.attrs.value || node.attrs.category || "");
    else if (node.type === "el" && node.name === "badge") {
      const label = renderInlineNodes(node.children);
      if (label) out += `<span class="badge">${label}</span>`;
    } else if (node.type === "el") out += renderInlineNodes(node.children || []);
  }
  return out.trim();
}

function cssLength(value) {
  const text = String(value || "").trim();
  return /^\d+(?:\.\d+)?(?:px|rem|em|%)$/.test(text) ? text : "";
}

function gapPx(value) {
  const n = Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n < 0) return "";
  return String(Math.min(48, Math.round(n * 4)));
}

function styleAttr(styles) {
  const items = styles.filter(Boolean);
  return items.length ? ` style="${items.join(";")}"` : "";
}

function flexStyles(el) {
  const styles = [];
  const gap = gapPx(el.attrs.gap);
  if (gap) styles.push(`gap:${gap}px`);
  const flex = String(el.attrs.flex ?? "").trim();
  if (/^\d+(?:\.\d+)?$/.test(flex)) styles.push(`flex:${flex} 1 auto`);
  const maxWidth = cssLength(el.attrs.maxWidth);
  if (maxWidth) styles.push(`max-width:${maxWidth}`);
  return styles;
}

const ROW_ALIGN = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
  baseline: "baseline",
};

function arrowHtml(name) {
  const glyph = ARROWS[name];
  return glyph ? `<div class="arrow">${glyph}</div>` : "";
}

function isArrowOnly(el) {
  const elements = el.children.filter((node) => node.type === "el");
  return elements.length === 1 && elements[0].name === "icon" && ARROWS[elements[0].attrs.name];
}

function branchLabel(cond, labels) {
  if (cond == null) return "其他情况";
  const match = /^([\w.]+)\s*==+\s*["']([^"']*)["']$/.exec(String(cond).trim());
  if (!match) return String(cond).trim() ? `${String(cond).trim()} 时` : "其他情况";
  const label = labels?.get(`${match[1]}=${match[2]}`);
  return label ? `选择「${label}」时` : `${match[1]} 为 ${match[2]} 时`;
}

function named(nodes, name) {
  return nodes.filter((node) => node.type === "el" && node.name === name);
}

function renderNodes(nodes, ctx) {
  return nodes.map((node) => renderNode(node, ctx)).join("");
}

function renderNode(node, ctx) {
  if (node.type === "text") {
    const text = cleanText(softenPrivateTags(node.text));
    return text ? markdownToHtml(text) : "";
  }
  if (node.type === "if") {
    const statuses = branchStatus(node.branches, ctx.state);
    return node.branches.map((branch, index) => {
      const body = renderNodes(branch.children, ctx).trim();
      if (!body) return "";
      const base = branchLabel(branch.cond, ctx.labels);
      const status = statuses[index];
      const label = status === "on" ? `已选：${base}` : status === "off" ? `未选：${base}` : base;
      const cls = status === "unknown" ? "branch" : `branch ${status}`;
      return `<section class="${cls}"><p class="branch-label">${esc(label)}</p>${body}</section>`;
    }).join("");
  }
  return renderElement(node, ctx);
}

function renderElement(el, ctx) {
  switch (el.name) {
    case "icon":
      return arrowHtml(String(el.attrs.name || ""));
    case "divider":
      return "<hr>";
    case "Cite":
      return "";
    case "AsyncImage": {
      const query = String(el.attrs.query || "").trim();
      const width = cssLength(el.attrs.maxWidth);
      const styles = width ? [`flex:0 0 ${width}`, `width:${width}`, `max-width:${width}`] : [];
      return `<p class="figure"${styleAttr(styles)}>${esc(query ? `图片：${query}` : "图片")}</p>`;
    }
    case "Entity":
      return `<p>${esc(el.attrs.value || el.attrs.category || "")}</p>`;
    case "badge": {
      const label = renderInlineNodes(el.children);
      return label ? `<p><span class="badge">${label}</span></p>` : "";
    }
    case "title": {
      const label = renderInlineNodes(el.children);
      return label ? `<h3>${label}</h3>` : "";
    }
    case "text": {
      const label = renderInlineNodes(el.children);
      if (!label) return "";
      const weight = String(el.attrs.weight || "");
      if (/medium|bold|semibold/i.test(weight)) return `<p class="emph">${label}</p>`;
      if (el.attrs.color === "secondary" || String(el.attrs.size || "") === "sm") return `<p class="muted">${label}</p>`;
      return `<p>${label}</p>`;
    }
    case "button":
      return `<p class="action">${renderInlineNodes(el.children) || "按钮"}</p>`;
    case "checkbox": {
      const picked = checkboxSelection(el, ctx.state);
      const label = renderInlineNodes(el.children);
      if (!label) return "";
      if (picked == null) return `<p>${label}</p>`;
      return `<p class="check${picked ? " on" : ""}">${picked ? "☑" : "☐"} ${label}</p>`;
    }
    case "WritingBlock": {
      const body = cleanText(String(el.raw || "").replace(/^\n/, ""));
      return body ? `<pre><code>${esc(body)}</code></pre>` : "";
    }
    case "CodeBlock": {
      const body = cleanText(String(el.raw || "").replace(/^\n/, ""));
      if (!body) return "";
      const lang = String(el.attrs.language || el.attrs.lang || "").replace(/[^A-Za-z0-9_+#.-]/g, "");
      const classAttr = lang ? ` class="language-${lang}"` : "";
      return `<pre><code${classAttr}>${esc(body)}</code></pre>`;
    }
    case "list":
      return choiceList(el, "list-item", String(el.attrs.marker || "") === "number", "", ctx);
    case "radio-group":
      return choiceList(el, "radio", false, "options", ctx);
    case "grid": {
      const items = named(el.children, "grid-item");
      const cols = Math.min(4, Math.max(1, Number(el.attrs.columns) || 2));
      const cells = (items.length ? items : named(el.children)).map((item) => (
        `<div class="cell">${renderNodes(item.children, ctx)}</div>`
      )).join("");
      return cells ? `<div class="grid" style="--cols:${cols}">${cells}</div>` : "";
    }
    case "row": {
      if (isArrowOnly(el)) return arrowHtml(el.children.find((node) => node.type === "el")?.attrs.name);
      const inner = renderNodes(el.children, ctx).trim();
      if (!inner) return "";
      const alignName = ROW_ALIGN[el.attrs.align] ? el.attrs.align : "start";
      const styles = [`align-items:${ROW_ALIGN[alignName]}`, ...flexStyles(el)];
      return `<div class="row align-${alignName}"${styleAttr(styles)}>${inner}</div>`;
    }
    case "box":
    case "grid-item": {
      if (isArrowOnly(el)) return arrowHtml(el.children.find((node) => node.type === "el")?.attrs.name);
      const inner = renderNodes(el.children, ctx).trim();
      if (!inner) return "";
      if (el.name === "grid-item") return inner;
      const card = el.attrs.border != null || el.attrs.background || el.attrs.radius;
      const classes = [
        card ? "card" : "stack",
        el.attrs.align === "center" ? "center" : "",
      ].filter(Boolean);
      return `<div class="${classes.join(" ")}"${styleAttr(flexStyles(el))}>${inner}</div>`;
    }
    default:
      return renderNodes(el.children || [], ctx);
  }
}

function choiceList(el, itemName, ordered, className, ctx) {
  const marks = itemName === "radio" ? radioMarks(el, ctx.state) : null;
  const items = named(el.children, itemName).map((item, index) => {
    const inner = itemName === "radio"
      ? renderInlineNodes(item.children)
      : renderNodes(item.children, ctx).trim();
    if (!inner) return "";
    const on = marks?.[index] ? ' class="on"' : "";
    return `<li${on}>${inner}</li>`;
  }).filter(Boolean);
  if (!items.length) return "";
  const tag = ordered ? "ol" : "ul";
  const cls = className ? ` class="${className}${marks ? " known" : ""}"` : "";
  return `<${tag}${cls}>${items.join("")}</${tag}>`;
}

function renderPiece(piece) {
  if (piece.type === "code") return fenceBlock(piece.text);
  if (piece.type === "markdown") return markdownToHtml(piece.text);
  return renderNodes(piece.nodes, { labels: piece.labels, state: piece.state });
}

function renderContent(content, savedState) {
  return parseChatPieces(content, savedState).map(renderPiece).join("\n");
}

export function renderTranscriptHtml(transcript) {
  const title = String(transcript.title || "未命名对话");
  const href = safeUrl(transcript.url || "");
  const meta = [roleLabel(transcript.source, "assistant")];
  if (transcript.project) meta.push(String(transcript.project));
  if (transcript.updatedAt) meta.push(String(transcript.updatedAt));
  const metaHtml = meta.map(esc).join(" · ");
  const link = href ? ` · <a href="${esc(href)}">打开原会话</a>` : "";
  const parts = [];
  if (transcript.incomplete) {
    parts.push("<p class=\"note\">这次没有拿到完整接口数据，下面是页面上已经加载的消息，长对话可能缺前面的内容。</p>");
  }
  let group = null;
  const flushGroup = () => {
    if (!group) return;
    const kind = group.role === "user" ? "user" : "assistant";
    parts.push(`<section class="turn ${kind}">${group.html.join("\n")}</section>`);
    group = null;
  };
  for (const message of transcript.messages || []) {
    const body = renderContent(message.content || "", message.widgetState);
    if (!body) continue;
    if (!group || group.role !== message.role) {
      flushGroup();
      group = {
        role: message.role,
        html: [`<p class="who">${esc(roleLabel(transcript.source, message.role, transcript.userName))}</p>`],
      };
    }
    group.html.push(`<div class="message">${body}</div>`);
  }
  flushGroup();
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
${PAGE_STYLE}
</style>
</head>
<body>
<main>
<h1 class="title">${esc(title)}</h1>
<p class="meta">${metaHtml}${link}</p>
${parts.join("\n")}
</main>
</body>
</html>
`;
}
