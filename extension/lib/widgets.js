// ChatGPT paints cards with a private tag language. Markdown preview and the
// PDF typesetter only understand ordinary Markdown, so those tags are flattened
// here before either of them sees the message.

const WIDGETS = new Set([
  "box", "row", "grid", "grid-item", "icon", "text", "title", "badge",
  "divider", "list", "list-item", "radio-group", "radio", "checkbox", "button",
  "Cite", "WritingBlock", "CodeBlock", "AsyncImage", "Entity",
]);

const VOID = new Set(["icon", "divider", "Cite", "AsyncImage", "Entity"]);

const ARROWS = new Set([
  "arrow-down", "arrow-up", "arrow-left", "arrow-right", "arrow-down-up", "git-branch",
]);

const TAG_RE = /<(?:WritingBlock|CodeBlock|AsyncImage|Entity|Cite|grid-item|list-item|radio-group|checkbox|badge|button|divider|title|icon|text|grid|list|radio|box|row)(?:\s|\/?>)/;

function hasWidget(src) {
  return TAG_RE.test(src) || /\{(?:@body\b|#if\b|:else\b|:else\}|\/if\})/.test(src);
}

function fenceRanges(src) {
  const ranges = [];
  let i = 0;
  while (i < src.length) {
    const newline = src.indexOf("\n", i);
    const lineEnd = newline === -1 ? src.length : newline;
    const open = /^(```+|~~~+)/.exec(src.slice(i, lineEnd));
    if (!open) {
      if (newline === -1) break;
      i = lineEnd + 1;
      continue;
    }
    const fence = open[1];
    let j = lineEnd + 1;
    let closeEnd = src.length;
    while (j < src.length) {
      const end = src.indexOf("\n", j);
      const stop = end === -1 ? src.length : end;
      const line = src.slice(j, stop);
      if (line.startsWith(fence) && line.slice(fence.length).trim() === "") {
        closeEnd = stop < src.length ? stop + 1 : stop;
        break;
      }
      if (end === -1) break;
      j = stop + 1;
    }
    ranges.push({ start: i, end: closeEnd });
    i = closeEnd;
  }
  return ranges;
}

function readBalanced(src, i, open, close) {
  if (src[i] !== open) return null;
  let depth = 0;
  let quote = "";
  for (let j = i; j < src.length; j += 1) {
    const ch = src[j];
    if (quote) {
      if (ch === "\\") {
        j += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return { inner: src.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

function matchDirective(src, i) {
  if (src[i] !== "{") return null;
  const rest = src.slice(i);
  if (rest.startsWith("{@body")) {
    const body = readBalanced(src, i, "{", "}");
    if (body) return { kind: "drop", end: body.end };
  }
  let match;
  match = /^\{#if\b([\s\S]*?)\}/.exec(rest);
  if (match) return { kind: "if", cond: match[1].trim(), end: i + match[0].length };
  match = /^\{:else if\b([\s\S]*?)\}/.exec(rest);
  if (match) return { kind: "else-if", cond: match[1].trim(), end: i + match[0].length };
  match = /^\{:else\}/.exec(rest);
  if (match) return { kind: "else", end: i + match[0].length };
  match = /^\{\/if\}/.exec(rest);
  if (match) return { kind: "endif", end: i + match[0].length };
  return null;
}

function parseOpenTag(src, i) {
  if (src[i] !== "<" || src[i + 1] === "/" || src[i + 1] === "!") return null;
  const nameMatch = /^<([A-Za-z][\w-]*)/.exec(src.slice(i));
  if (!nameMatch || !WIDGETS.has(nameMatch[1])) return null;
  const name = nameMatch[1];
  let j = i + name.length + 1;
  const attrs = {};
  const expr = new Set();
  while (j < src.length) {
    while (src[j] === " " || src[j] === "\n" || src[j] === "\t" || src[j] === "\r") j += 1;
    if (src.startsWith("/>", j)) return { name, attrs, expr, selfClosing: true, end: j + 2 };
    if (src[j] === ">") return { name, attrs, expr, selfClosing: false, end: j + 1 };
    const attr = /^([A-Za-z_:][\w:.-]*)/.exec(src.slice(j));
    if (!attr) return null;
    const key = attr[1];
    j += key.length;
    if (src[j] !== "=") {
      attrs[key] = true;
      continue;
    }
    j += 1;
    const quote = src[j];
    if (quote === '"' || quote === "'") {
      j += 1;
      let value = "";
      while (j < src.length && src[j] !== quote) {
        if (src[j] === "\\") {
          value += src[j + 1] || "";
          j += 2;
          continue;
        }
        value += src[j];
        j += 1;
      }
      if (src[j] !== quote) return null;
      j += 1;
      attrs[key] = value;
      continue;
    }
    if (quote === "{") {
      const balanced = readBalanced(src, j, "{", "}");
      if (!balanced) return null;
      attrs[key] = balanced.inner.trim();
      expr.add(key);
      j = balanced.end;
      continue;
    }
    const bare = /^[^\s"'=<>`{}]+/.exec(src.slice(j));
    if (!bare) return null;
    attrs[key] = bare[0];
    j += bare[0].length;
  }
  return null;
}

function matchClose(src, i, name) {
  const match = new RegExp(`^</${name}\\s*>`).exec(src.slice(i));
  if (!match) return null;
  return { name, end: i + match[0].length };
}

function parseNodes(src, start, stop) {
  const nodes = [];
  let i = start;
  let textStart = start;
  const flush = (to) => {
    if (to > textStart) nodes.push({ type: "text", text: src.slice(textStart, to) });
    textStart = to;
  };
  while (i < src.length) {
    if (src[i] === "`") {
      const end = src.indexOf("`", i + 1);
      if (end !== -1 && !src.slice(i + 1, end).includes("\n")) {
        i = end + 1;
        continue;
      }
    }
    const stopped = stop?.(i);
    if (stopped) {
      flush(i);
      return { nodes, end: i, stop: stopped };
    }
    if (src[i] === "{") {
      const directive = matchDirective(src, i);
      if (directive?.kind === "drop") {
        flush(i);
        i = directive.end;
        textStart = i;
        continue;
      }
      if (directive?.kind === "if") {
        flush(i);
        const parsed = parseIf(src, i);
        nodes.push(parsed.node);
        i = parsed.end;
        textStart = i;
        continue;
      }
    }
    if (src[i] === "<") {
      const open = parseOpenTag(src, i);
      if (open) {
        flush(i);
        if (open.selfClosing || VOID.has(open.name)) {
          nodes.push({ type: "el", name: open.name, attrs: open.attrs, expr: open.expr, children: [] });
          i = open.end;
          textStart = i;
          continue;
        }
        if (open.name === "WritingBlock" || open.name === "CodeBlock") {
          const taken = takeRaw(src, open);
          nodes.push({ type: "el", name: open.name, attrs: open.attrs, expr: open.expr, raw: taken.raw, children: [] });
          i = taken.end;
          textStart = i;
          continue;
        }
        const inner = parseNodes(src, open.end, (pos) => matchClose(src, pos, open.name));
        nodes.push({ type: "el", name: open.name, attrs: open.attrs, expr: open.expr, children: inner.nodes });
        i = inner.stop ? inner.stop.end : inner.end;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }
  flush(src.length);
  return { nodes, end: src.length, stop: null };
}

function parseIf(src, i) {
  const open = matchDirective(src, i);
  const branches = [];
  let cursor = open.end;
  let cond = open.cond;
  while (cursor <= src.length) {
    const inner = parseNodes(src, cursor, (pos) => {
      const directive = matchDirective(src, pos);
      if (!directive) return null;
      if (directive.kind === "else-if" || directive.kind === "else" || directive.kind === "endif") return directive;
      return null;
    });
    branches.push({ cond, children: inner.nodes });
    if (!inner.stop || inner.stop.kind === "endif") {
      return { node: { type: "if", branches }, end: inner.stop ? inner.stop.end : inner.end };
    }
    cond = inner.stop.kind === "else" ? null : inner.stop.cond;
    cursor = inner.stop.end;
  }
  return { node: { type: "if", branches }, end: src.length };
}

export function cleanText(text) {
  const lines = text.replace(/\t/g, "  ").split("\n");
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return "";
  const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^ */)?.[0].length ?? 0);
  const min = Math.min(...indents);
  return lines.map((line) => (line.trim() ? line.slice(min) : "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function dedent(text) {
  const lines = text.replace(/^\n/, "").replace(/[ \t]+$/, "").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const indents = lines.filter((line) => line.trim()).map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => (line.trim() ? line.slice(min) : "")).join("\n");
}

function elements(nodes, name) {
  return nodes.filter((node) => node.type === "el" && (!name || node.name === name));
}

function radioLabels(nodes, map = new Map()) {
  for (const node of nodes) {
    if (node.type === "el" && node.name === "radio-group") {
      const variable = String(node.attrs.value || "").trim();
      for (const radio of elements(node.children, "radio")) {
        const value = String(radio.attrs.value || "").trim();
        const label = renderInline(radio.children);
        if (variable && value && label) map.set(`${variable}=${value}`, label);
      }
    }
    if (node.type === "el") radioLabels(node.children, map);
    if (node.type === "if") {
      for (const branch of node.branches) radioLabels(branch.children, map);
    }
  }
  return map;
}

function humanCond(expr, labels) {
  const match = /^([\w.]+)\s*==+\s*["']([^"']*)["']$/.exec(String(expr || "").trim());
  if (!match) {
    const cleaned = String(expr || "").trim();
    return cleaned ? `${cleaned} 时` : "其他情况";
  }
  const label = labels?.get(`${match[1]}=${match[2]}`);
  if (label) return `选择「${label}」时`;
  return `${match[1]} 为 ${match[2]} 时`;
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isStateValue(value) {
  if (value == null) return false;
  const kind = typeof value;
  if (kind === "string" || kind === "number" || kind === "boolean") return true;
  if (Array.isArray(value)) {
    return value.every((item) => item == null || ["string", "number", "boolean"].includes(typeof item));
  }
  if (isPlainObject(value)) return Object.values(value).every((item) => typeof item === "boolean");
  return false;
}

// A click is saved beside the source, sometimes under one wrapper key.
// A boolean map is itself a value, so it stays under its own name.
export function normalizeWidgetState(saved) {
  let source = saved;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return {};
    }
  }
  if (!isPlainObject(source)) return {};
  const direct = {};
  const nested = {};
  for (const [key, value] of Object.entries(source)) {
    if (isStateValue(value)) {
      direct[key] = value;
      continue;
    }
    if (isPlainObject(value)) {
      const children = Object.values(value);
      if (children.length > 0 && children.every(isStateValue)) Object.assign(nested, value);
    }
  }
  return { ...nested, ...direct };
}

function splitArgs(inner) {
  const args = [];
  let start = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "," && paren === 0 && brace === 0 && bracket === 0) {
      args.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(inner.slice(start).trim());
  return args;
}

function parseLiteral(raw) {
  const text = String(raw || "").trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // ChatGPT source sometimes quotes the default with single quotes.
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1);
  return undefined;
}

function readStateDefaults(src) {
  const state = {};
  let i = 0;
  while (i < src.length) {
    const at = src.indexOf("DIL.useState(", i);
    if (at === -1) break;
    const balanced = readBalanced(src, at + "DIL.useState".length, "(", ")");
    if (!balanced) {
      i = at + "DIL.useState(".length;
      continue;
    }
    const before = src.slice(Math.max(0, at - 180), at);
    const decl = /(?:const|let)\s*\[\s*([A-Za-z_$][\w$]*)\s*,[^\]]*\]\s*=\s*$/.exec(before);
    const args = splitArgs(balanced.inner);
    let name = decl?.[1] || "";
    const key = /\bkey\s*:\s*(["'])([^"']+)\1/.exec(args[1] || "");
    if (key) name = key[2];
    const value = parseLiteral(args[0]);
    if (name && value !== undefined) state[name] = value;
    i = balanced.end;
  }
  return state;
}

function takeRaw(src, open) {
  const closeRe = new RegExp(`</${open.name}\\s*>`);
  const closeAt = src.slice(open.end).search(closeRe);
  if (closeAt === -1) return { raw: src.slice(open.end), end: src.length };
  const closeLen = src.slice(open.end + closeAt).match(closeRe)[0].length;
  return { raw: src.slice(open.end, open.end + closeAt), end: open.end + closeAt + closeLen };
}

function rawTagRanges(src) {
  const ranges = [];
  const names = ["WritingBlock", "CodeBlock"];
  let i = 0;
  while (i < src.length) {
    let next = -1;
    let name = "";
    for (const candidate of names) {
      const at = src.indexOf(`<${candidate}`, i);
      if (at !== -1 && (next === -1 || at < next)) {
        next = at;
        name = candidate;
      }
    }
    if (next === -1) break;
    const open = parseOpenTag(src, next);
    if (!open || open.name !== name) {
      i = next + 1;
      continue;
    }
    const taken = takeRaw(src, open);
    ranges.push({ start: next, end: taken.end });
    i = Math.max(taken.end, next + 1);
  }
  return ranges;
}

function visibleSource(src) {
  const ranges = [...fenceRanges(src), ...rawTagRanges(src)].sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const range of ranges) {
    if (range.end <= cursor) continue;
    const start = Math.max(range.start, cursor);
    out += src.slice(cursor, start);
    cursor = Math.max(cursor, range.end);
  }
  return out + src.slice(cursor);
}

function mergedState(text, savedState) {
  return { ...readStateDefaults(visibleSource(text)), ...normalizeWidgetState(savedState) };
}

function resolvedBinding(el, key, state) {
  if (!el?.attrs || !Object.prototype.hasOwnProperty.call(el.attrs, key)) return { known: false };
  if (!el.expr?.has(key)) return { known: true, value: el.attrs[key] };
  const expr = String(el.attrs[key]).trim();
  if (expr === "true") return { known: true, value: true };
  if (expr === "false") return { known: true, value: false };
  if (expr === "null") return { known: true, value: null };
  if (/^-?\d+(?:\.\d+)?$/.test(expr)) return { known: true, value: JSON.parse(expr) };
  if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
    return { known: true, value: expr.slice(1, -1) };
  }
  if (/^[\w$]+$/.test(expr) && state && Object.prototype.hasOwnProperty.call(state, expr)) {
    return { known: true, value: state[expr] };
  }
  return { known: false };
}

function optionValue(el, state) {
  const resolved = resolvedBinding(el, "value", state);
  if (!resolved.known) return undefined;
  const { value } = resolved;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}

export function radioMarks(el, state) {
  const resolved = resolvedBinding(el, "value", state);
  if (!resolved.known) return null;
  const current = resolved.value;
  const scalar = typeof current === "string" || typeof current === "number" || typeof current === "boolean";
  if (!scalar && !Array.isArray(current)) return null;
  const radios = elements(el.children || [], "radio");
  const values = radios.map((radio) => optionValue(radio, state));
  if (values.some((value) => value === undefined)) return null;
  return values.map((value) => (
    Array.isArray(current) ? current.some((entry) => String(entry) === value) : String(current) === value
  ));
}

export function checkboxSelection(el, state) {
  if (!el?.attrs || !Object.prototype.hasOwnProperty.call(el.attrs, "checked")) return null;
  if (!el.expr?.has("checked")) return el.attrs.checked === true ? true : null;
  const expr = String(el.attrs.checked).trim();
  if (expr === "true") return true;
  if (expr === "false") return false;
  const named = /^(?:!!)?\s*([\w$]+)$/.exec(expr);
  if (named && state && typeof state[named[1]] === "boolean") return state[named[1]];
  const index = /^(?:!!)?\s*([\w$]+)\s*\[\s*(["'])([^"']*)\2\s*\]$/.exec(expr);
  if (!index || !state) return null;
  const map = state[index[1]];
  if (!isPlainObject(map) || !Object.values(map).every((item) => typeof item === "boolean")) return null;
  return map[index[3]] === true;
}

function compareCond(expr, state) {
  const text = String(expr || "").trim();
  const cmp = /^([\w$.]+)\s*(===|==|!==|!=)\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|true|false|null|-?\d+(?:\.\d+)?)$/.exec(text);
  if (cmp) {
    const name = cmp[1];
    if (!state || !Object.prototype.hasOwnProperty.call(state, name)) return null;
    const raw = cmp[3];
    let expected = raw;
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) expected = raw.slice(1, -1);
    const equal = String(state[name]) === String(expected);
    return cmp[2].startsWith("!") ? !equal : equal;
  }
  const flag = /^(!)?([\w$.]+)$/.exec(text);
  if (!flag || !state || typeof state[flag[2]] !== "boolean") return null;
  return flag[1] ? !state[flag[2]] : state[flag[2]];
}

export function branchStatus(branches, state) {
  const list = Array.isArray(branches) ? branches : [];
  const known = list.map((branch) => (branch?.cond == null ? undefined : compareCond(branch.cond, state)));
  const prior = known.filter((item) => item !== undefined);
  if (!prior.some((item) => item !== null)) return list.map(() => "unknown");
  const anyUnknown = prior.some((item) => item === null);
  const anyTrue = prior.some((item) => item === true);
  return list.map((branch, index) => {
    if (branch?.cond == null) {
      if (anyUnknown) return "unknown";
      return anyTrue ? "off" : "on";
    }
    if (known[index] == null) return "unknown";
    return known[index] ? "on" : "off";
  });
}

function statusLabel(base, status) {
  if (status === "on") return `已选：${base}`;
  if (status === "off") return `未选：${base}`;
  return base;
}

function asListItem(marker, body) {
  const lines = body.trim().split("\n");
  return lines.map((line, index) => {
    if (index === 0) return marker + line.trim();
    if (!line.trim()) return "";
    return `   ${line.trim()}`;
  }).join("\n");
}

export function softenPrivateTags(text) {
  return String(text ?? "")
    .replace(/<spacer\b[^>]*\/>/gi, "")
    .replace(/<spacer\b[^>]*>[\s\S]*?<\/spacer>/gi, "")
    .replace(/<Link\b([^>]*)\/?>/gi, (_, attrs) => {
      const title = /\btitle\s*=\s*"([^"]*)"/.exec(attrs) || /\btitle\s*=\s*'([^']*)'/.exec(attrs);
      return title ? title[1] : "";
    })
    .replace(/<caption\b[^>]*>([\s\S]*?)<\/caption>/gi, (_, body) => body.trim());
}

function renderInline(nodes) {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") out += softenPrivateTags(node.text).replace(/\s+/g, " ");
    else if (node.type === "el") out += inlineElement(node);
    else out += ` ${renderBlocks(node.branches ? [node] : [node], {}).join(" ")} `;
  }
  return out.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
}

function inlineElement(el) {
  if (el.name === "Entity") return String(el.attrs.value || el.attrs.category || "").trim();
  if (el.name === "Cite" || el.name === "AsyncImage" || el.name === "divider") return "";
  if (el.name === "icon") return "";
  if (el.name === "badge") {
    const label = renderInline(el.children);
    return label ? `**${label}**` : "";
  }
  if (el.name === "text" || el.name === "title") return renderInline(el.children);
  return renderInline(el.children);
}

function isCheckBlock(text) {
  const lines = String(text).split("\n").filter((line) => line.trim());
  return lines.length > 0 && lines.every((line) => /^- \[[ xX]\] /.test(line));
}

function renderBlocks(nodes, ctx) {
  const out = [];
  for (const node of nodes) {
    for (const block of renderNode(node, ctx)) {
      const text = String(block ?? "").trim();
      if (!text) continue;
      if (text === "---" && out[out.length - 1] === "---") continue;
      if (isCheckBlock(text) && out.length && isCheckBlock(out[out.length - 1])) {
        out[out.length - 1] += `\n${text}`;
        continue;
      }
      out.push(text);
    }
  }
  return out;
}

function renderNode(node, ctx) {
  if (node.type === "text") {
    const text = cleanText(softenPrivateTags(node.text));
    return text ? [text] : [];
  }
  if (node.type === "if") return renderIf(node, ctx);
  return renderElement(node, ctx);
}

function renderIf(node, ctx) {
  const statuses = branchStatus(node.branches, ctx.state);
  const blocks = [];
  node.branches.forEach((branch, index) => {
    const body = renderBlocks(branch.children, ctx).join("\n\n").trim();
    if (!body) return;
    const base = branch.cond == null ? "其他情况" : humanCond(branch.cond, ctx.labels);
    blocks.push(`**${statusLabel(base, statuses[index])}**`);
    blocks.push(body);
  });
  return blocks;
}

function renderList(el, itemName, ordered, ctx = {}) {
  const nodes = elements(el.children, itemName);
  if (!nodes.length) return [];
  const marks = itemName === "radio" ? radioMarks(el, ctx.state) : null;
  const pieces = nodes.map((item, index) => {
    const body = renderBlocks(item.children, { ...ctx, tight: true }).join("\n\n");
    let marker = ordered ? `${index + 1}. ` : "- ";
    if (marks) marker = marks[index] ? "- [x] " : "- [ ] ";
    const itemText = asListItem(marker, body || "");
    if (itemText.replace(/\s/g, "") === marker.replace(/\s/g, "")) return "";
    return itemText;
  }).filter(Boolean);
  if (!pieces.length) return [];
  const loose = pieces.some((piece) => piece.includes("\n"));
  return [pieces.join(loose ? "\n\n" : "\n")];
}

function renderGrid(el, ctx = {}) {
  const items = elements(el.children, "grid-item");
  const bodies = (items.length ? items : elements(el.children)).map((item) => (
    renderBlocks(item.children, { ...ctx, tight: true }).join("\n\n").trim()
  )).filter(Boolean);
  if (!bodies.length) return [];
  const loose = bodies.some((body) => body.includes("\n"));
  return [bodies.map((body) => asListItem("- ", body)).join(loose ? "\n\n" : "\n")];
}

function renderText(el) {
  const inner = renderInline(el.children);
  if (!inner) return [];
  const weight = String(el.attrs.weight || "");
  if (/medium|bold|semibold/i.test(weight) && !inner.startsWith("**")) return [`**${inner}**`];
  const caption = el.attrs.color === "secondary" || String(el.attrs.size || "") === "sm";
  if (caption && !inner.includes("\n") && !inner.includes("*")) return [`*${inner}*`];
  return [inner];
}

function renderElement(el, ctx) {
  switch (el.name) {
    case "icon":
      return !ctx.tight && ARROWS.has(String(el.attrs.name || "")) ? ["---"] : [];
    case "divider":
      return ctx.tight ? [] : ["---"];
    case "Cite":
      return [];
    case "AsyncImage": {
      const query = String(el.attrs.query || "").trim();
      return [query ? `图片：${query}` : "图片"];
    }
    case "Entity": {
      const name = String(el.attrs.value || el.attrs.category || "").trim();
      return name ? [name] : [];
    }
    case "badge": {
      const label = renderInline(el.children);
      return label ? [`**${label}**`] : [];
    }
    case "title": {
      const label = renderInline(el.children);
      return label ? [`### ${label}`] : [];
    }
    case "text":
      return renderText(el);
    case "button": {
      const label = renderInline(el.children) || "按钮";
      return [`> **${label}**`];
    }
    case "checkbox": {
      const picked = checkboxSelection(el, ctx.state);
      const label = renderBlocks(el.children, { ...ctx, tight: true }).join("\n\n").trim();
      if (!label) return [];
      if (picked == null) return [label];
      return [asListItem(picked ? "- [x] " : "- [ ] ", label)];
    }
    case "WritingBlock": {
      const body = dedent(el.raw || "").trim();
      const lang = /^(---|#{1,6}\s)/.test(body) ? "markdown" : "";
      return fenced(body, lang);
    }
    case "CodeBlock":
      return fenced(dedent(el.raw || "").trim(), el.attrs.language || el.attrs.lang || "");
    case "list":
      return renderList(el, "list-item", String(el.attrs.marker || "") === "number", ctx);
    case "list-item":
    case "radio":
      return renderBlocks(el.children, { ...ctx, tight: true });
    case "radio-group":
      return renderList(el, "radio", false, ctx);
    case "grid":
      return renderGrid(el, ctx);
    case "grid-item":
    case "box":
    case "row":
      return renderBlocks(el.children, ctx);
    default:
      return renderBlocks(el.children, ctx);
  }
}

function fenced(body, lang) {
  const text = String(body || "").trim();
  if (!text) return [];
  let size = 3;
  for (const run of text.match(/`{3,}/g) || []) size = Math.max(size, run.length + 1);
  const fence = "`".repeat(size);
  const safe = String(lang || "").replace(/[^A-Za-z0-9_+#.-]/g, "");
  return [`${fence}${safe}\n${text}\n${fence}`];
}

function softenOutsideFences(text, ranges) {
  let out = "";
  let cursor = 0;
  for (const range of ranges) {
    out += softenPrivateTags(text.slice(cursor, range.start));
    out += text.slice(range.start, range.end);
    cursor = range.end;
  }
  return out + softenPrivateTags(text.slice(cursor));
}

function renderRegion(src, state) {
  if (!hasWidget(src)) return softenPrivateTags(src);
  const lead = /^\n*/.exec(src)[0];
  const trail = /\n*$/.exec(src)[0];
  const parsed = parseNodes(src, 0, () => null);
  const body = renderBlocks(parsed.nodes, { labels: radioLabels(parsed.nodes), state }).join("\n\n").trim();
  if (!body) return "";
  return `${lead ? "\n" : ""}${body}${"\n".repeat(Math.min(trail.length, 2))}`;
}

function regionsHaveWidgets(text, ranges) {
  let cursor = 0;
  for (const range of ranges) {
    if (hasWidget(text.slice(cursor, range.start))) return true;
    cursor = range.end;
  }
  return hasWidget(text.slice(cursor));
}

export function parseChatPieces(src, savedState) {
  const text = String(src ?? "").replace(/\r\n/g, "\n");
  const ranges = fenceRanges(text);
  const state = mergedState(text, savedState);
  const pieces = [];
  let cursor = 0;
  const push = (raw) => {
    if (!raw.trim()) return;
    if (!hasWidget(raw)) {
      pieces.push({ type: "markdown", text: raw });
      return;
    }
    const parsed = parseNodes(raw, 0, () => null);
    pieces.push({ type: "rich", nodes: parsed.nodes, labels: radioLabels(parsed.nodes), state });
  };
  for (const range of ranges) {
    push(text.slice(cursor, range.start));
    pieces.push({ type: "code", text: text.slice(range.start, range.end) });
    cursor = range.end;
  }
  push(text.slice(cursor));
  return pieces;
}

export function flattenChatWidgets(src, savedState) {
  const original = String(src ?? "");
  if (!original) return "";
  const text = original.replace(/\r\n/g, "\n");
  const ranges = fenceRanges(text);
  if (!regionsHaveWidgets(text, ranges)) {
    const softened = softenOutsideFences(text, ranges);
    return softened === text ? original : softened.trim();
  }
  const state = mergedState(text, savedState);
  let out = "";
  let cursor = 0;
  for (const range of ranges) {
    out += renderRegion(text.slice(cursor, range.start), state);
    out += text.slice(range.start, range.end);
    cursor = range.end;
  }
  out += renderRegion(text.slice(cursor), state);
  return out.trim();
}
