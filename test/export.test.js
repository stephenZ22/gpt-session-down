import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import test from "node:test";
import { buildDownload } from "../extension/lib/export.js";
import { parseMarkdown } from "../extension/lib/pdf.js";
import { readZip } from "../extension/lib/zip.js";

const fontBytes = readFileSync(new URL("../extension/fonts/NotoSansSC-Regular.ttf", import.meta.url));

const transcript = (id, title) => ({
  source: "chatgpt",
  id,
  title,
  url: `https://chatgpt.com/c/${id}`,
  createdAt: null,
  updatedAt: "2026-11-26T01:02:03.000Z",
  exportedAt: "2026-11-26T01:02:03.000Z",
  messages: [
    { role: "user", content: "问" },
    { role: "assistant", content: "答" },
  ],
});

test("one conversation downloads as a single markdown file", async () => {
  const files = await buildDownload("chatgpt", [transcript("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "一条")], "markdown");
  assert.equal(files.length, 1);
  assert.match(files[0].filename, /\.md$/);
  assert.match(files[0].text, /## 用户/);
  assert.doesNotMatch(files[0].text, /## 你/);
  assert.match(files[0].text, /## ChatGPT/);
});

test("one conversation with several formats packs into one zip", async () => {
  const files = await buildDownload(
    "chatgpt",
    [transcript("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "一条")],
    ["markdown", "html"],
  );
  assert.equal(files.length, 1);
  assert.match(files[0].filename, /\.zip$/);
  const names = readZip(files[0].bytes).map((file) => file.name);
  assert.equal(names.filter((name) => name.endsWith(".md")).length, 1);
  assert.equal(names.filter((name) => name.endsWith(".html")).length, 1);
  assert.equal(names.filter((name) => name.endsWith(".pdf")).length, 0);
});

test("several conversations and failures pack into one zip", async () => {
  const files = await buildDownload(
    "chatgpt",
    [transcript("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "甲"), transcript("bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee", "乙")],
    "both",
    [{ id: "missing", title: "失败的", message: "404 gone" }],
    new Date(2026, 10, 26, 15, 4, 0),
  );
  assert.equal(files.length, 1);
  assert.equal(files[0].filename, "chatgpt-sessions-20261126-1504.zip");
  const names = readZip(files[0].bytes).map((file) => file.name);
  assert.ok(names.includes("index.json"));
  assert.ok(names.includes("errors.txt"));
  assert.equal(names.filter((name) => name.endsWith(".md")).length, 2);
  assert.equal(names.filter((name) => name.endsWith(".json")).length, 3);
});

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, sum]);
}

function solidPng(width, height) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) {
      const bar = x > 8 && x < width - 8 && y > 6 && y < height - 6 && Math.floor(x / 14) % 2 === 0;
      const i = start + 1 + x * 4;
      rows[i] = bar ? 31 : 232;
      rows[i + 1] = bar ? 107 : 239;
      rows[i + 2] = bar ? 74 : 234;
      rows[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

test("markdown blocks keep tables, options, diagrams, and figures", () => {
  const blocks = parseMarkdown([
    "先看 **方案**",
    "",
    "| 选项 | 说明 |",
    "| --- | --- |",
    "| A | 便宜 |",
    "",
    "- 选项 A",
    "- [x] 已选",
    "- [ ] 未选",
    "",
    "A. 甲方案",
    "B. 乙方案",
    "（C） 丙方案",
    "",
    "```mermaid",
    "graph TD",
    "  A-->B",
    "```",
    "",
    "![图表](file-service://chart)",
    "[图片]",
  ].join("\n"));
  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "table", "list", "list", "code", "image", "image"]);
  assert.equal(blocks[2].items[1].checked, true);
  assert.equal(blocks[2].items[2].checked, false);
  assert.deepEqual(blocks[3].items.map((item) => item.marker), ["A.", "B.", "（C）"]);
  assert.equal(blocks[4].lang, "mermaid");
  assert.equal(blocks[4].text, "graph TD\n  A-->B");
  assert.equal(blocks[6].alt, "图片");
});

test("one conversation downloads as a pdf with the visible text", async () => {
  const chart = solidPng(140, 48);
  const rich = {
    ...transcript("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "冒号: 标题很长的时候也要留在页边距里面不要冲出纸面"),
    userName: "张三",
    messages: [
      { role: "user", content: "问" },
      {
        role: "assistant",
        content: [
          "先看 **方案** 和 `表格`。",
          "",
          "| 选项 | 说明 |",
          "| --- | --- |",
          "| **A** | 便宜 |",
          "| **B** | 快 |",
          "",
          "- 选项 A：保留表格",
          "- [x] 已选这条",
          "- [ ] 未选这条",
          "",
          "A. 甲方案",
          "B. 乙方案",
          "",
          "> 注意这一段",
          "",
          "```mermaid",
          "graph TD",
          "  A-->B",
          "```",
          "",
          "![图表](file-service://chart)",
          "",
          "![架构](https://example.com/arch.png)",
          "",
          `![内嵌图](${chart})`,
        ].join("\n"),
      },
    ],
  };
  const files = await buildDownload(
    "chatgpt",
    [rich],
    "pdf",
    [],
    new Date(2026, 10, 26, 15, 4, 0),
    fontBytes,
  );
  assert.equal(files.length, 1);
  assert.match(files[0].filename, /\.pdf$/);
  assert.equal(files[0].mime, "application/pdf");
  assert.equal(files[0].bytes[0], 0x25);
  assert.ok(files[0].bytes.length < fontBytes.length);
  assert.match(Buffer.from(files[0].bytes).toString("latin1"), /\/Subtype\s*\/Image/);
  const { execFileSync } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const path = "/tmp/gpt-session-down-export.pdf";
  writeFileSync(path, files[0].bytes);
  const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
  assert.doesNotMatch(text, /speaker/);
  for (const piece of [
    "冒号: 标题",
    "张三",
    "ChatGPT",
    "问",
    "方案",
    "表格",
    "便宜",
    "选项 A",
    "已选这条",
    "未选这条",
    "[x]",
    "[ ]",
    "甲方案",
    "乙方案",
    "注意这一段",
    "graph TD",
    "架构图",
    "mermaid",
    "会话里没有附上这张图的数据",
    "图片地址写在 Markdown 里",
    "内嵌图",
  ]) {
    assert.match(text, new RegExp(piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(text, /```/);
  assert.doesNotMatch(text, /\*\*/);
  assert.doesNotMatch(text, /file-service:\/\//);
  assert.doesNotMatch(text, /example\.com/);
  assert.match(text, /1\s*\/\s*\d+/);
  const bbox = execFileSync("pdftotext", ["-bbox-layout", path, "-"], { encoding: "utf8" });
  const titleWords = [...bbox.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">[^<]*标[^<]*<\/word>/g)];
  assert.ok(titleWords.length, "title glyph is missing from the text layer");
  const titleWord = titleWords.reduce((tallest, word) => (
    Number(word[4]) - Number(word[2]) > Number(tallest[4]) - Number(tallest[2]) ? word : tallest
  ));
  const png = "/tmp/gpt-session-down-export";
  execFileSync("pdftocairo", ["-png", "-r", "72", "-f", "1", "-l", "1", path, png]);
  const y0 = Math.max(0, Math.floor(Number(titleWord[2]) - 1));
  const y1 = Math.ceil(Number(titleWord[4]) + 1);
  const gap = execFileSync("python3", ["-c", TITLE_GAP, `${png}-1.png`, String(y0), String(y1)], { encoding: "utf8" });
  assert.ok(Number(gap) < 12, `title glyphs are missing, largest hole is ${gap.trim()}px between y ${y0}-${y1}`);
});

const TITLE_GAP = `
import struct, sys, zlib
data = open(sys.argv[1], "rb").read()
y0, y1 = int(sys.argv[2]), int(sys.argv[3])
pos, idat, width, height, color = 8, b"", 0, 0, 0
while pos < len(data):
    n, typ = struct.unpack(">I4s", data[pos:pos + 8])
    chunk = data[pos + 8:pos + 8 + n]
    pos += 12 + n
    if typ == b"IHDR":
        width, height, bit, color, *_ = struct.unpack(">IIBBBBB", chunk)
    elif typ == b"IDAT":
        idat += chunk
    elif typ == b"IEND":
        break
raw = zlib.decompress(idat)
channels = {0: 1, 2: 3, 4: 2, 6: 4}[color]
stride = width * channels
hist = [0] * width
i = 0
prev = bytearray(stride)
for y in range(height):
    filt = raw[i]
    i += 1
    row = bytearray(raw[i:i + stride])
    i += stride
    for x in range(stride):
        left = row[x - channels] if x >= channels else 0
        up = prev[x]
        if filt == 1:
            row[x] = (row[x] + left) & 255
        elif filt == 2:
            row[x] = (row[x] + up) & 255
        elif filt == 3:
            row[x] = (row[x] + ((left + up) // 2)) & 255
        elif filt == 4:
            ul = prev[x - channels] if x >= channels else 0
            p = left + up - ul
            pa, pb, pc = abs(p - left), abs(p - up), abs(p - ul)
            pred = left if pa <= pb and pa <= pc else up if pb <= pc else ul
            row[x] = (row[x] + pred) & 255
    prev = row
    if y0 <= y <= y1:
        for x in range(width):
            if row[x * channels] < 180:
                hist[x] += 1
runs, start = [], None
for x, value in enumerate(hist):
    if value and start is None:
        start = x
    elif not value and start is not None:
        runs.append((start, x))
        start = None
gaps = [b[0] - a[1] for a, b in zip(runs, runs[1:])]
print(max(gaps) if gaps else 999)
`;
