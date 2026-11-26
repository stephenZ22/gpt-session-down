import assert from "node:assert/strict";
import test from "node:test";
import {
  conversationIdFromPath,
  createGeminiClient,
  parseBatchResponse,
  transcriptFromTurns,
} from "../extension/lib/gemini.js";

function frame(rpcId, payload) {
  const json = JSON.stringify([["wrb.fr", rpcId, JSON.stringify(payload)]]);
  const body = new TextEncoder().encode(json);
  const head = new TextEncoder().encode(`)]}'\n\n${body.length}\n`);
  const out = new Uint8Array(head.length + body.length + 1);
  out.set(head, 0);
  out.set(body, head.length);
  out[out.length - 1] = 10;
  return out;
}

function olderTurn() {
  return [
    ["c_x", "r1"],
    ["c_x", "r0", null],
    [["第一问", null, null, null, ["notes.txt"]]],
    [[
      ["rc_drop", ["弃用回答"]],
      ["rc_keep", ["沿用回答"]],
    ]],
    [1700000000],
  ];
}

function newerTurn() {
  return [
    ["c_x", "r2"],
    ["c_x", "r1", "rc_keep"],
    [["第二问", null, null, null, ["notes.txt", "extra.md"]]],
    [[["rc_final", ["最终回答"]]]],
    [1700000100],
  ];
}

test("conversation id is read from the gemini app url", () => {
  assert.equal(conversationIdFromPath("/app/471c4c1dc69ed6ed"), "471c4c1dc69ed6ed");
  assert.equal(conversationIdFromPath("/app"), null);
});

test("parseBatchResponse uses byte lengths so chinese text survives", () => {
  const payload = parseBatchResponse(frame("hNvQHb", { hello: "中文" }), "hNvQHb");
  assert.deepEqual(payload, { hello: "中文" });
  const line = new TextEncoder().encode(`${JSON.stringify([["wrb.fr", "MaZiqc", JSON.stringify(["甲"])]])}\n`);
  assert.deepEqual(parseBatchResponse(line, "MaZiqc"), ["甲"]);
});

test("a chart url inside the chosen answer becomes a markdown image", () => {
  const chartTurn = [
    ["c_x", "r1"],
    ["c_x", "r0", null],
    [["画个架构"]],
    [[
      ["rc_drop", ["不要这张"]],
      ["rc_keep", [["见下图", ["https://example.com/arch.png"]]]],
    ]],
    [1700000000],
  ];
  const followTurn = [
    ["c_x", "r2"],
    ["c_x", "r1", "rc_keep"],
    [["好"]],
    [[["rc_final", ["收到"]]]],
    [1700000100],
  ];
  const transcript = transcriptFromTurns([followTurn, chartTurn], { id: "abc123", title: "架构" });
  assert.deepEqual(transcript.messages.map((message) => message.content), [
    "画个架构",
    "见下图\n![图表](https://example.com/arch.png)",
    "好",
    "收到",
  ]);
});

test("the continued regeneration is the one that gets exported", () => {
  const transcript = transcriptFromTurns([newerTurn(), olderTurn()], { id: "471c4c1dc69ed6ed", title: "指南" });
  assert.deepEqual(transcript.messages.map((message) => message.content), [
    "第一问\n\n附件：notes.txt",
    "沿用回答",
    "第二问\n\n附件：extra.md",
    "最终回答",
  ]);
  assert.equal(transcript.url, "https://gemini.google.com/app/471c4c1dc69ed6ed");
  assert.equal(transcript.messages[0].createdAt, "2023-11-14T22:13:20.000Z");
});

test("listAll dedupes pinned and paged chats", async () => {
  const flags = [];
  const batch = async (rpc, payload) => {
    assert.equal(rpc, "MaZiqc");
    flags.push(payload[2][0]);
    const cursor = payload[1];
    if (payload[2][0] === 1) {
      return [null, null, [["c_pinned1", "置顶", true, null, null, [1700000000]]]];
    }
    if (!cursor) return [null, "next", [["c_aaaaaa", "甲", false, null, null, [1700001000]]]];
    return [null, null, [
      ["c_aaaaaa", "甲重复", false, null, null, [1700001000]],
      ["c_bbbbbb", "乙", false, null, null, [1700002000]],
    ]];
  };
  const { conversations } = await createGeminiClient({ batch, sleep: async () => {} }).listAll();
  assert.deepEqual(flags, [1, 0, 0]);
  assert.deepEqual(conversations.map((item) => [item.id, item.title, item.pinned]), [
    ["bbbbbb", "乙", false],
    ["aaaaaa", "甲", false],
    ["pinned1", "置顶", true],
  ]);
});

test("getTranscript follows the cursor and falls back when the first flag is empty", async () => {
  const flags = [];
  const batch = async (_rpc, payload) => {
    flags.push(payload[4][0]);
    if (flags.length === 1) return [[], null];
    return [[newerTurn(), olderTurn()], null];
  };
  const transcript = await createGeminiClient({ batch, sleep: async () => {} }).getTranscript("471c4c1dc69ed6ed", {
    title: "指南",
  });
  assert.deepEqual(flags, [0, 1]);
  assert.equal(transcript.messages.at(-1).content, "最终回答");
  assert.equal(transcript.title, "指南");
});

test("getTranscript keeps reading while a cursor comes back", async () => {
  let page = 0;
  const batch = async () => {
    page += 1;
    if (page === 1) return [[newerTurn()], "older"];
    return [[olderTurn()], null];
  };
  const transcript = await createGeminiClient({ batch, sleep: async () => {} }).getTranscript("abc123def", { title: "分页" });
  assert.equal(page, 2);
  assert.equal(transcript.messages[0].content, "第一问\n\n附件：notes.txt");
  assert.equal(transcript.messages.at(-1).content, "最终回答");
});
