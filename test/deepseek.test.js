import assert from "node:assert/strict";
import test from "node:test";
import { transcriptFromHistory, unwrapBiz, conversationIdFromPath, createDeepseekClient } from "../extension/lib/deepseek.js";
import { renderTranscriptHtml } from "../extension/lib/html.js";

const SESSION = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

function envelope(biz) {
  return { code: 0, data: { biz_code: 0, biz_msg: "", biz_data: biz } };
}

test("conversation id is read from the deepseek chat url", () => {
  assert.equal(conversationIdFromPath(`/a/chat/s/${SESSION}`), SESSION);
  assert.equal(conversationIdFromPath(`/chat/s/${SESSION}`), SESSION);
  assert.equal(conversationIdFromPath("/a/chat/s/not-an-id"), null);
});

test("visible branch drops the other answer, thinking, and tool output", () => {
  const transcript = transcriptFromHistory({
    chat_session: {
      id: SESSION,
      title: "翻译",
      current_message_id: 4,
      inserted_at: 1700000000,
      updated_at: 1700001000,
    },
    chat_messages: [
      { message_id: 1, parent_id: null, role: "USER", content: "第一问" },
      {
        message_id: 2,
        parent_id: 1,
        role: "ASSISTANT",
        fragments: [
          { type: "THINK", content: "秘密推理" },
          { type: "RESPONSE", content: "旧回答" },
        ],
      },
      {
        message_id: 3,
        parent_id: 1,
        role: "ASSISTANT",
        fragments: [
          { type: "THINK", content: "另一段推理" },
          { type: "RESPONSE", content: "沿用回答" },
          { type: "TOOL_SEARCH", content: "搜索词" },
        ],
        files: [{ file_name: "notes.txt", is_image: false }],
      },
      {
        message_id: 4,
        parent_id: 3,
        role: "USER",
        content: "第二问",
        files: [{ is_image: true, file_name: "a.png" }],
      },
    ],
  });
  assert.deepEqual(transcript.messages.map((message) => message.content), [
    "第一问",
    "沿用回答\n\n[文件] notes.txt",
    "第二问\n\n[图片]",
  ]);
  assert.equal(transcript.url, `https://chat.deepseek.com/a/chat/s/${SESSION}`);
  assert.equal(transcript.createdAt, "2023-11-14T22:13:20.000Z");
  assert.equal(transcript.updatedAt, "2023-11-14T22:30:00.000Z");
  assert.equal(JSON.stringify(transcript).includes("秘密推理"), false);
  assert.equal(JSON.stringify(transcript).includes("旧回答"), false);
});

test("search citations become titled links and a source list", () => {
  const transcript = transcriptFromHistory({
    chat_session: { id: SESSION, title: "引用" },
    chat_messages: [
      { message_id: 1, role: "USER", content: "来源呢" },
      {
        message_id: 2,
        parent_id: 1,
        role: "ASSISTANT",
        fragments: [
          {
            type: "TOOL_SEARCH",
            content: "搜索词不要出现",
            results: [
              { cite_index: 1, title: "文档 A", url: "https://example.com/a" },
              { cite_index: 5, title: "文档 B", url: "https://example.com/b" },
              { cite_index: 7, title: "文档 C", url: "https://example.com/c)" },
              { cite_index: 9, title: "没引用", url: "https://example.com/d" },
              { cite_index: 3, title: "坏链接", url: "javascript:alert(1)" },
            ],
          },
          {
            type: "RESPONSE",
            content: "结论。[citation:1][citation:5][citation:7][citation:3]。\n\n```\n[citation:1]\n```\n\n未知[citation:8]。",
          },
        ],
      },
    ],
  });
  const content = transcript.messages[1].content;
  assert.match(content, /结论。 \[文档 A\]\(https:\/\/example\.com\/a\) \[文档 B\]\(https:\/\/example\.com\/b\) \[文档 C\]\(https:\/\/example\.com\/c%29\) 坏链接。/);
  assert.match(content, /```\n\[citation:1\]\n```/);
  assert.match(content, /未知\[citation:8\]。/);
  assert.match(content, /\*\*来源\*\*\n\n- 1\. \[文档 A\]\(https:\/\/example\.com\/a\)\n- 3\. 坏链接\n- 5\. \[文档 B\]\(https:\/\/example\.com\/b\)\n- 7\. \[文档 C\]\(https:\/\/example\.com\/c%29\)/);
  assert.equal(content.includes("搜索词不要出现"), false);
  assert.equal(content.includes("没引用"), false);
  assert.equal(content.includes("javascript:"), false);
  const html = renderTranscriptHtml(transcript);
  assert.match(html, /<section class="turn user">/);
  assert.match(html, /<section class="turn assistant">/);
  assert.match(html, /<a href="https:\/\/example\.com\/a">文档 A<\/a>/);
  assert.match(html, /<strong>来源<\/strong>/);
});

test("plain content is kept and a thinking-only copy is not", () => {
  const transcript = transcriptFromHistory({
    chat_messages: [
      { message_id: 1, role: "user", content: "你好", thinking_content: "不要出现" },
      { message_id: 2, parent_id: 1, role: "assistant", content: "不要出现", thinking_content: "不要出现" },
    ],
  }, { id: SESSION, title: "短对话" });
  assert.deepEqual(transcript.messages, [{ role: "user", content: "你好" }]);
});

test("rejected login is reported before the list is used", () => {
  assert.throws(() => unwrapBiz({ code: 40003, msg: "Authorization Failed", data: null }), /没有登录 DeepSeek/);
});

test("list walks pinned then unpinned and stops when the next page repeats", async () => {
  const calls = [];
  const request = async (path) => {
    calls.push(path);
    const url = new URL(path, "https://chat.deepseek.com");
    const pinned = url.searchParams.get("lte_cursor.pinned");
    const cursor = url.searchParams.get("lte_cursor.updated_at");
    if (pinned === "true") {
      return envelope({
        chat_sessions: [
          { id: "pin-1", title: "置顶", pinned: true, updated_at: 1700002000, inserted_at: 1700000000 },
        ],
        has_more: false,
      });
    }
    if (!cursor) {
      return envelope({
        chat_sessions: [
          { id: "pin-1", title: "置顶", pinned: true, updated_at: 1700002000 },
          { id: "sess-a", title: "新的", updated_at: 1700001000.5, inserted_at: 1700000000 },
        ],
        has_more: true,
      });
    }
    return envelope({
      chat_sessions: [
        { id: "sess-a", title: "新的", updated_at: 1700001000.5 },
      ],
      has_more: true,
    });
  };
  const client = createDeepseekClient({ request, sleep: async () => {}, pageSize: 2 });
  const { conversations, warnings } = await client.listAll();
  assert.deepEqual(conversations.map((item) => item.id), ["pin-1", "sess-a"]);
  assert.equal(conversations[0].pinned, true);
  assert.equal(conversations[0].updatedAt, "2023-11-14T22:46:40.000Z");
  assert.equal(conversations[1].updatedAt, "2023-11-14T22:30:00.500Z");
  assert.equal(calls.some((path) => path.includes("lte_cursor.pinned=true") && !path.includes("updated_at")), true);
  assert.equal(calls.some((path) => path.includes("lte_cursor.id=sess-a")), true);
  assert.equal(warnings.length, 1);
});
