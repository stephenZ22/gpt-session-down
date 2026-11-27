import { PDFDocument, rgb } from "../vendor/pdf-lib.esm.min.js";
import fontkit from "../vendor/fontkit.es.min.js";
import { renderMarkdown } from "./format.js";

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;
const BOTTOM = 56;
const INK = rgb(31 / 255, 28 / 255, 22 / 255);
const MUTED = rgb(111 / 255, 106 / 255, 96 / 255);
const ACCENT = rgb(31 / 255, 107 / 255, 74 / 255);
const CODE_BG = rgb(244 / 255, 241 / 255, 234 / 255);
const HEAD_BG = rgb(232 / 255, 239 / 255, 234 / 255);
const LINE = rgb(214 / 255, 208 / 255, 196 / 255);
const DIAGRAM_LANG = new Set([
  "mermaid", "plantuml", "puml", "dot", "graphviz", "d2", "flowchart", "sequence", "architecture", "svg", "c4",
]);

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const OPTION_RE = /^(\s*)(?:([A-H])([.、.)）])|（([A-H])）)\s*(\S.*)$/;

function tokens(text) {
  const out = [];
  let word = "";
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (ch === " " || code > 0xff) {
      if (word) out.push(word);
      word = "";
      out.push(ch);
    } else {
      word += ch;
    }
  }
  if (word) out.push(word);
  return out;
}

function wrap(font, text, size, maxWidth) {
  const lines = [];
  for (const para of String(text ?? "").replace(/\t/g, "    ").split("\n")) {
    if (!para) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const token of tokens(para)) {
      if (!current && token === " ") continue;
      const next = current + token;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) {
        current = next;
        continue;
      }
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(token, size) <= maxWidth) {
        current = token === " " ? "" : token;
        continue;
      }
      let piece = "";
      for (const ch of token) {
        const grown = piece + ch;
        if (piece && font.widthOfTextAtSize(grown, size) > maxWidth) {
          lines.push(piece);
          piece = ch;
        } else {
          piece = grown;
        }
      }
      current = piece;
    }
    lines.push(current);
  }
  return lines;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function inlineRuns(text) {
  const runs = [];
  let buf = "";
  let i = 0;
  const flush = () => {
    if (!buf) return;
    runs.push({ text: buf, style: "plain" });
    buf = "";
  };
  while (i < text.length) {
    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const mark = text.slice(i, i + 2);
      const end = text.indexOf(mark, i + 2);
      if (end > i + 2) {
        flush();
        runs.push({ text: text.slice(i + 2, end), style: "bold" });
        i = end + 2;
        continue;
      }
    }
    if ((text[i] === "*" || text[i] === "_") && text[i + 1] !== text[i] && text[i + 1] !== " ") {
      const end = text.indexOf(text[i], i + 1);
      if (end > i + 1) {
        flush();
        runs.push({ text: text.slice(i + 1, end), style: "em" });
        i = end + 1;
        continue;
      }
    }
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i) {
        flush();
        runs.push({ text: text.slice(i + 1, end), style: "code" });
        i = end + 1;
        continue;
      }
    }
    if (text.startsWith("![", i)) {
      const image = /^!\[([^\]]*)\]\(([^)]+)\)/.exec(text.slice(i));
      if (image) {
        flush();
        runs.push({ text: image[1] || "图片", style: "em" });
        i += image[0].length;
        continue;
      }
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)/.exec(text.slice(i));
    if (link) {
      flush();
      const label = link[1];
      const href = link[2];
      runs.push({ text: label === href ? label : `${label} (${href})`, style: "em" });
      i += link[0].length;
      continue;
    }
    buf += text[i];
    i += 1;
  }
  flush();
  return runs;
}

function placeholder(line) {
  const media = /^\[(图片|图表|音频)\]\s*$/.exec(line);
  if (media) return media[1];
  const file = /^\[文件\](?:\s+(.+))?\s*$/.exec(line);
  if (file) return file[1] ? `文件 ${file[1]}` : "文件";
  return null;
}

function optionItem(line) {
  const match = OPTION_RE.exec(line);
  if (!match) return null;
  const letter = match[2] || match[4];
  return {
    depth: Math.min(2, Math.floor(match[1].length / 2)),
    ordered: false,
    marker: match[4] ? `（${letter}）` : `${letter}${match[3]}`,
    checked: null,
    text: match[5],
  };
}

function layoutInline(font, text, size, maxWidth) {
  const lines = [];
  const runs = inlineRuns(String(text ?? ""));
  let line = [];
  let used = 0;
  const commit = () => {
    if (!line.length) return;
    lines.push(line);
    line = [];
    used = 0;
  };
  for (const run of runs) {
    for (const token of tokens(run.text)) {
      if (!line.length && token === " ") continue;
      const widthOf = font.widthOfTextAtSize(token, size);
      if (used + widthOf > maxWidth && line.length) commit();
      if (widthOf > maxWidth) {
        for (const ch of token) {
          const chWidth = font.widthOfTextAtSize(ch, size);
          if (used + chWidth > maxWidth && line.length) commit();
          line.push({ text: ch, style: run.style });
          used += chWidth;
        }
        continue;
      }
      const last = line[line.length - 1];
      if (last && last.style === run.style) last.text += token;
      else line.push({ text: token, style: run.style });
      used += widthOf;
    }
  }
  commit();
  return lines;
}

export function parseMarkdown(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let index = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) {
      blocks.push({ type: "meta", lines: lines.slice(1, end).filter(Boolean) });
      index = end + 1;
    }
  }
  const paragraph = [];
  let pendingRole = "";
  const flush = () => {
    if (!paragraph.length) return;
    blocks.push({ type: "paragraph", lines: paragraph.splice(0, paragraph.length) });
  };
  const takeRole = () => {
    const role = pendingRole;
    pendingRole = "";
    return role;
  };
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      flush();
      index += 1;
      continue;
    }
    const speaker = /^<!--\s*speaker:(user|assistant)\s*-->$/.exec(line.trim());
    if (speaker) {
      flush();
      pendingRole = speaker[1];
      index += 1;
      continue;
    }
    const fence = /^(```|~~~)(.*)$/.exec(line);
    if (fence) {
      flush();
      pendingRole = "";
      const body = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith(fence[1])) {
        body.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", lang: fence[2].trim(), text: body.join("\n") });
      continue;
    }
    if (/^\s*\|/.test(line) && isSeparator(lines[index + 1] || "")) {
      flush();
      pendingRole = "";
      const header = splitRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && /^\s*\|/.test(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      pendingRole = "";
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", lines: quote });
      continue;
    }
    if (LIST_RE.test(line) || optionItem(line)) {
      flush();
      pendingRole = "";
      const items = [];
      while (index < lines.length && (LIST_RE.test(lines[index]) || optionItem(lines[index]))) {
        const option = optionItem(lines[index]);
        if (option) {
          items.push(option);
        } else {
          const match = LIST_RE.exec(lines[index]);
          items.push({
            depth: Math.min(2, Math.floor(match[1].length / 2)),
            ordered: /\d/.test(match[2]),
            marker: match[2],
            checked: match[3] == null ? null : match[3].toLowerCase() === "x",
            text: match[4],
          });
        }
        index += 1;
      }
      blocks.push({ type: "list", items });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flush();
      pendingRole = "";
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const text = heading[2].trim();
      const block = { type: "heading", level: heading[1].length, text };
      const marked = takeRole();
      if (heading[1].length === 2 && marked) block.role = marked;
      else if (heading[1].length === 2 && (text === "你" || text === "用户")) block.role = "user";
      else if (heading[1].length === 2 && /^(ChatGPT|Gemini|DeepSeek|助手)$/.test(text)) block.role = "assistant";
      blocks.push(block);
      index += 1;
      continue;
    }
    takeRole();
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line.trim());
    if (image) {
      flush();
      blocks.push({ type: "image", alt: image[1], src: image[2] });
      index += 1;
      continue;
    }
    const media = placeholder(line.trim());
    if (media) {
      flush();
      blocks.push({ type: "image", alt: media, src: "" });
      index += 1;
      continue;
    }
    paragraph.push(line);
    index += 1;
  }
  flush();
  return blocks;
}

function decodeDataImage(src) {
  const match = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src || "");
  if (!match) return null;
  const binary = atob(match[2].replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { kind: match[1].toLowerCase() === "png" ? "png" : "jpg", bytes };
}

export async function renderTranscriptPdf(transcript, fontBytes) {
  if (!fontBytes) throw new Error("找不到导出 PDF 用的字体。");
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // Subset stays on. fontkit.es.min.js pads odd glyph lengths so the short loca table does not drop CJK outlines.
  const font = await doc.embedFont(fontBytes, { subset: true });
  const title = transcript.title || "未命名对话";
  doc.setTitle(title);
  doc.setProducer("会话导出");
  doc.setLanguage("zh-CN");

  const pages = [];
  let page = null;
  let y = 0;
  const maxWidth = PAGE_W - MARGIN * 2;

  function addPage() {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    y = PAGE_H - MARGIN;
  }

  function ensure(height) {
    if (y - height < BOTTOM) addPage();
  }

  function paint(text, x, baseline, size, color, bold) {
    if (!text) return;
    page.drawText(text, { x, y: baseline, size, font, color });
    if (bold) page.drawText(text, { x: x + 0.3, y: baseline, size, font, color });
  }

  function drawWrapped(text, size, color, width, x, gapAfter = 0, bold = false) {
    const leading = size * 1.45;
    const lines = wrap(font, text, size, width);
    for (const line of lines) {
      if (!line) {
        ensure(leading * 0.45);
        y -= leading * 0.45;
        continue;
      }
      ensure(leading);
      paint(line, x, y - size, size, color, bold);
      y -= leading;
    }
    y -= gapAfter;
  }

  function paintRuns(runs, x, baseline, size, color, boldAll = false) {
    let cursor = x;
    for (const run of runs) {
      if (!run.text) continue;
      const bold = boldAll || run.style === "bold";
      const ink = run.style === "code" || run.style === "em" ? MUTED : color;
      paint(run.text, cursor, baseline, size, ink, bold);
      cursor += font.widthOfTextAtSize(run.text, size) + (bold ? 0.3 : 0);
    }
  }

  function drawInline(text, size, color, width, x) {
    const leading = size * 1.45;
    for (const line of layoutInline(font, text, size, width)) {
      ensure(leading);
      paintRuns(line, x, y - size, size, color, false);
      y -= leading;
    }
  }

  async function drawImage(block) {
    const data = decodeDataImage(block.src);
    if (data) {
      try {
        const image = data.kind === "png" ? await doc.embedPng(data.bytes) : await doc.embedJpg(data.bytes);
        const scale = Math.min(maxWidth / image.width, 420 / image.height, 1);
        const width = image.width * scale;
        const height = image.height * scale;
        ensure(height + 4);
        page.drawImage(image, { x: MARGIN, y: y - height, width, height });
        y -= height + 4;
        if (block.alt) drawWrapped(block.alt, 9, MUTED, maxWidth, MARGIN, 8);
        else y -= 6;
        return;
      } catch {
        // A broken data URL falls through to the caption box.
      }
    }
    const label = block.alt || "图片";
    const note = block.src
      ? (/^https?:\/\//.test(block.src) ? "图片地址写在 Markdown 里。" : "会话里没有附上这张图的数据。")
      : "";
    const size = 11;
    const leading = size * 1.45;
    const inner = maxWidth - 20;
    const body = [...wrap(font, label, size, inner), ...(note ? wrap(font, note, 9, inner) : [])];
    const height = body.length * leading + 16;
    ensure(height);
    page.drawRectangle({
      x: MARGIN,
      y: y - height,
      width: maxWidth,
      height,
      color: HEAD_BG,
      borderColor: ACCENT,
      borderWidth: 1,
    });
    let cursor = y - 8;
    body.forEach((line, lineIndex) => {
      const caption = lineIndex >= wrap(font, label, size, inner).length;
      paint(line, MARGIN + 10, cursor - (caption ? 9 : size), caption ? 9 : size, caption ? MUTED : INK, false);
      cursor -= leading;
    });
    y -= height + 8;
  }

  function drawCode(block) {
    const diagram = DIAGRAM_LANG.has(block.lang.toLowerCase());
    const size = 9.5;
    const leading = size * 1.5;
    const inner = maxWidth - 16;
    if (diagram) drawWrapped(`架构图 · ${block.lang}`, 10, ACCENT, maxWidth, MARGIN, 2, true);
    else if (block.lang) drawWrapped(block.lang, 9, MUTED, maxWidth, MARGIN, 2);
    for (const line of wrap(font, block.text, size, inner)) {
      ensure(leading);
      page.drawRectangle({
        x: MARGIN,
        y: y - leading,
        width: maxWidth,
        height: leading,
        color: CODE_BG,
      });
      if (diagram) {
        page.drawRectangle({ x: MARGIN, y: y - leading, width: 3, height: leading, color: ACCENT });
      }
      if (line) paint(line, MARGIN + 8, y - size, size, INK, false);
      y -= leading;
    }
    y -= 8;
  }

  function drawTable(block) {
    const columns = Math.max(block.header.length, ...block.rows.map((row) => row.length), 1);
    const colWidth = maxWidth / columns;
    const size = 10;
    const leading = size * 1.5;
    const cellLines = (cells, width) => cells.map((cell) => layoutInline(font, cell, size, width - 8));
    const rowHeight = (lines) => Math.max(1, ...lines.map((item) => item.length || 1)) * leading + 8;
    const drawRow = (cells, header) => {
      const padded = Array.from({ length: columns }, (_, cell) => cells[cell] || "");
      const lines = cellLines(padded, colWidth);
      const height = rowHeight(lines);
      ensure(height);
      padded.forEach((_, cell) => {
        const x = MARGIN + cell * colWidth;
        page.drawRectangle({
          x,
          y: y - height,
          width: colWidth,
          height,
          color: header ? HEAD_BG : rgb(1, 1, 1),
          borderColor: LINE,
          borderWidth: 0.6,
        });
        let textY = y - 4;
        for (const line of lines[cell]) {
          if (line.length) paintRuns(line, x + 4, textY - size, size, INK, header);
          textY -= leading;
        }
      });
      y -= height;
    };
    drawRow(block.header, true);
    for (const row of block.rows) {
      if (y - 24 < BOTTOM) {
        addPage();
        drawRow(block.header, true);
      }
      drawRow(row, false);
    }
    y -= 8;
  }

  addPage();
  for (const block of parseMarkdown(renderMarkdown(transcript))) {
    if (block.type === "meta") {
      for (const line of block.lines) drawWrapped(line, 9, MUTED, maxWidth, MARGIN, 1);
      y -= 6;
    } else if (block.type === "heading" && block.role) {
      const band = 22;
      ensure(band + 8);
      if (block.role === "user") {
        page.drawRectangle({
          x: MARGIN,
          y: y - band,
          width: maxWidth,
          height: band,
          color: rgb(0.91, 0.95, 0.92),
        });
        paint(block.text, MARGIN + 8, y - 15, 12, ACCENT, true);
      } else {
        page.drawRectangle({
          x: MARGIN,
          y: y - band + 2,
          width: 3,
          height: band - 4,
          color: INK,
        });
        paint(block.text, MARGIN + 12, y - 15, 12, INK, true);
      }
      y -= band + 8;
    } else if (block.type === "heading") {
      const size = block.level === 1 ? 18 : block.level === 2 ? 13 : 12;
      drawWrapped(block.text, size, INK, maxWidth, MARGIN, block.level === 1 ? 8 : 4, block.level > 1);
    } else if (block.type === "paragraph") {
      for (const line of block.lines) drawInline(line, 11, INK, maxWidth, MARGIN);
      y -= 6;
    } else if (block.type === "quote") {
      const size = 10.5;
      const leading = size * 1.45;
      for (const line of block.lines) {
        const wrapped = layoutInline(font, line, size, maxWidth - 14);
        for (const runs of (wrapped.length ? wrapped : [[]])) {
          ensure(leading);
          page.drawRectangle({ x: MARGIN, y: y - leading, width: 3, height: leading, color: ACCENT });
          if (runs.length) paintRuns(runs, MARGIN + 10, y - size, size, MUTED, false);
          y -= leading;
        }
      }
      y -= 6;
    } else if (block.type === "list") {
      for (const item of block.items) {
        const marker = item.checked == null
          ? (item.ordered ? `${item.marker.replace(/[.)）]$/, "")}.` : (item.marker.length > 1 ? item.marker : "·"))
          : (item.checked ? "[x]" : "[ ]");
        const indent = 16 * item.depth;
        const markerWidth = font.widthOfTextAtSize(`${marker} `, 11);
        const x = MARGIN + indent;
        const size = 11;
        const leading = size * 1.45;
        const wrapped = layoutInline(font, item.text, size, Math.max(40, maxWidth - indent - markerWidth));
        const rows = wrapped.length ? wrapped : [[]];
        rows.forEach((runs, lineIndex) => {
          ensure(leading);
          if (lineIndex === 0) paint(marker, x, y - size, size, ACCENT, true);
          if (runs.length) paintRuns(runs, x + markerWidth, y - size, size, INK, false);
          y -= leading;
        });
      }
      y -= 6;
    } else if (block.type === "code") {
      drawCode(block);
    } else if (block.type === "table") {
      drawTable(block);
    } else if (block.type === "rule") {
      ensure(12);
      page.drawLine({
        start: { x: MARGIN, y: y - 4 },
        end: { x: PAGE_W - MARGIN, y: y - 4 },
        thickness: 0.6,
        color: LINE,
      });
      y -= 12;
    } else if (block.type === "image") {
      await drawImage(block);
    }
  }

  const count = pages.length;
  pages.forEach((item, pageIndex) => {
    const label = `${pageIndex + 1} / ${count}`;
    const width = font.widthOfTextAtSize(label, 9);
    item.drawText(label, {
      x: PAGE_W - MARGIN - width,
      y: 28,
      size: 9,
      font,
      color: MUTED,
    });
  });

  return doc.save();
}
