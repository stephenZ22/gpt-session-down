import assert from "node:assert/strict";
import test from "node:test";
import {
  conversationIdFromPath,
  createChatGptClient,
  transcriptFromConversation,
} from "../extension/lib/chatgpt.js";

test("conversation id is read from the chat url", () => {
  assert.equal(
    conversationIdFromPath("/c/67a678d3-a274-8191-94ee-7ca817b25b36"),
    "67a678d3-a274-8191-94ee-7ca817b25b36",
  );
  assert.equal(conversationIdFromPath("/"), null);
});

test("visible branch drops regenerations, hidden reasoning, and tool noise", () => {
  const transcript = transcriptFromConversation({
    id: "conv-1",
    title: "分支测试",
    create_time: 1700000000,
    update_time: 1700000500,
    current_node: "a-new",
    mapping: {
      root: { id: "root", parent: null, children: ["sys"] },
      sys: {
        id: "sys",
        parent: "root",
        children: ["user"],
        message: { author: { role: "system" }, content: { content_type: "text", parts: ["系统"] } },
      },
      user: {
        id: "user",
        parent: "sys",
        children: ["thought", "a-old"],
        message: {
          author: { role: "user" },
          create_time: 1700000100,
          content: {
            content_type: "multimodal_text",
            parts: ["看图", { content_type: "image_asset_pointer", asset_pointer: "file-service://x" }],
          },
        },
      },
      thought: {
        id: "thought",
        parent: "user",
        children: ["tool"],
        message: {
          author: { role: "assistant" },
          channel: "analysis",
          content: { content_type: "thoughts", parts: ["秘密推理"] },
        },
      },
      tool: {
        id: "tool",
        parent: "thought",
        children: ["a-new"],
        message: {
          author: { role: "tool" },
          content: {
            content_type: "multimodal_text",
            parts: [
              "工具输出",
              { content_type: "image_asset_pointer", asset_pointer: "file-service://chart", width: 800, height: 400 },
            ],
          },
        },
      },
      "a-new": {
        id: "a-new",
        parent: "tool",
        children: [],
        message: {
          author: { role: "assistant" },
          channel: "final",
          create_time: 1700000200,
          content: { content_type: "text", parts: ["新回答"] },
        },
      },
      "a-old": {
        id: "a-old",
        parent: "user",
        children: [],
        message: {
          author: { role: "assistant" },
          create_time: 1700000150,
          content: { content_type: "text", parts: ["旧回答"] },
        },
      },
    },
  });
  assert.deepEqual(transcript.messages.map((message) => message.content), [
    "看图\n![图片](file-service://x)",
    "![图表](file-service://chart)",
    "新回答",
  ]);
  assert.equal("widgetState" in transcript.messages[0], false);
  assert.equal(transcript.title, "分支测试");
  assert.equal(transcript.url, "https://chatgpt.com/c/conv-1");
});

test("without current_node the latest leaf is the branch that gets exported", () => {
  const transcript = transcriptFromConversation({
    title: "无指针",
    mapping: {
      root: { id: "root", parent: null, children: ["user"], message: null },
      user: {
        id: "user",
        parent: "root",
        children: ["a1", "a2"],
        message: { author: { role: "user" }, content: { content_type: "text", parts: ["问"] }, create_time: 10 },
      },
      a1: {
        id: "a1",
        parent: "user",
        children: [],
        message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["旧"] }, create_time: 11 },
      },
      a2: {
        id: "a2",
        parent: "user",
        children: [],
        message: { author: { role: "assistant" }, content: { content_type: "text", parts: ["新"] }, create_time: 20 },
      },
    },
  });
  assert.deepEqual(transcript.messages.map((message) => message.content), ["问", "新"]);
});

test("view state is kept and the compiled script is not", () => {
  const transcript = transcriptFromConversation({
    id: "conv-state",
    title: "选项",
    current_node: "a",
    mapping: {
      a: {
        id: "a",
        parent: null,
        children: [],
        message: {
          author: { role: "assistant" },
          create_time: 20,
          content: { content_type: "text", parts: ["答"] },
          metadata: {
            view_state: "{\"body:5\":{\"scope\":\"single\",\"checked\":{\"牛腩\":true}}}",
            model_dil_v2: { code: "secret-script", view_state: {} },
          },
        },
      },
    },
  });
  assert.deepEqual(transcript.messages[0].widgetState, {
    scope: "single",
    checked: { "牛腩": true },
  });
  assert.equal(JSON.stringify(transcript.messages[0]).includes("secret-script"), false);
});

test("view state nested in model_dil is read when the top field is absent", () => {
  const transcript = transcriptFromConversation({
    title: "嵌套",
    current_node: "a",
    mapping: {
      a: {
        id: "a",
        parent: null,
        children: [],
        message: {
          author: { role: "assistant" },
          content: { content_type: "text", parts: ["答"] },
          metadata: {
            model_dil_v2: JSON.stringify({ code: "secret-script", viewState: { scope: "manual" } }),
          },
        },
      },
    },
  });
  assert.deepEqual(transcript.messages[0].widgetState, { scope: "manual" });
  assert.equal(JSON.stringify(transcript).includes("secret-script"), false);
});

test("listAll pages chats, keeps archived ones, and tags project chats", async () => {
  const paths = [];
  const request = async (path) => {
    paths.push(path);
    const url = new URL(path, "https://chatgpt.com");
    if (url.pathname === "/backend-api/conversations") {
      const offset = Number(url.searchParams.get("offset"));
      if (url.searchParams.get("is_archived") === "true") {
        return {
          items: [
            { id: "id-0", title: "重复", update_time: 1700000000 },
            { id: "arch-1", title: "归档", update_time: 1600000000 },
          ],
        };
      }
      if (offset === 0) {
        return {
          items: Array.from({ length: 28 }, (_, index) => ({
            id: `id-${index}`,
            title: `对话${index}`,
            update_time: 1700000000 + index,
          })),
        };
      }
      return { items: [{ id: "id-last", title: "最后", update_time: 1700002000 }] };
    }
    if (url.pathname.endsWith("/snorlax/sidebar")) {
      return { items: [{ gizmo: { id: "g-1", display: { name: "写作" } } }] };
    }
    if (url.pathname.includes("/gizmos/g-1/conversations")) {
      return { items: [{ id: "proj-1", title: "项目对话", update_time: 1700003000 }], cursor: null };
    }
    throw new Error(`unexpected ${path}`);
  };

  const { conversations, warnings } = await createChatGptClient({ request, sleep: async () => {} }).listAll();
  assert.deepEqual(warnings, []);
  assert.equal(conversations.length, 31);
  assert.equal(conversations[0].id, "proj-1");
  assert.equal(conversations[0].project, "写作");
  assert.equal(conversations.find((item) => item.id === "arch-1").archived, true);
  assert.equal(conversations.filter((item) => item.id === "id-0").length, 1);
  assert.ok(paths.some((path) => path.includes("offset=28")));
});
