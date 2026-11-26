import assert from "node:assert/strict";
import test from "node:test";
import { crc32, createZip, readZip } from "../extension/lib/zip.js";

test("crc32 matches the known check value", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("round-trips unicode names and contents", () => {
  const bytes = createZip([
    { name: "index.json", text: "{\"ok\":true}\n" },
    { name: "001-中文.md", text: "# 标题\n\n你好\n" },
  ], new Date(2026, 10, 26, 15, 4, 5));
  const files = readZip(bytes);
  assert.deepEqual(files.map((file) => file.name), ["index.json", "001-中文.md"]);
  assert.equal(files[1].text, "# 标题\n\n你好\n");
});
