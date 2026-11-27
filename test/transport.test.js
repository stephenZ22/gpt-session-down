import assert from "node:assert/strict";
import test from "node:test";
import { createChatGptTransport, createDeepseekTransport, createGeminiTransport, extractWiz, readDeepseekToken } from "../extension/lib/transport.js";

function bytesResponse(status, body) {
  const encoded = typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body);
  const bytes = typeof encoded === "string" ? new TextEncoder().encode(encoded) : encoded;
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { status, arrayBuffer: async () => copy };
}

function frame(rpcId, payload) {
  const json = JSON.stringify([["wrb.fr", rpcId, JSON.stringify(payload)]]);
  const body = new TextEncoder().encode(json);
  const head = new TextEncoder().encode(`)]}'\n${body.length}\n`);
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

test("extractWiz ignores braces that sit inside strings", () => {
  const html = `<script>WIZ_global_data = {"SNlM0e":"a}b","cfb2h":"bl","nested":{"x":1},"FdrFJe":"sid"};</script>`;
  assert.deepEqual(extractWiz(html), {
    SNlM0e: "a}b",
    cfb2h: "bl",
    nested: { x: 1 },
    FdrFJe: "sid",
  });
});

test("chatgpt transport refreshes a rejected session and sends the account id", async () => {
  const calls = [];
  let sessions = 0;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/api/auth/session")) {
      sessions += 1;
      return bytesResponse(200, { accessToken: sessions === 1 ? "tok-a" : "tok-b", account: { id: "acc-1" } });
    }
    if (options.headers.Authorization === "Bearer tok-a") return bytesResponse(401, { detail: "expired" });
    return bytesResponse(200, { items: [] });
  };
  const transport = createChatGptTransport({
    fetchImpl,
    origin: "https://chatgpt.com",
    sleep: async () => {},
  });
  const data = await transport.get("/backend-api/conversations?offset=0");
  assert.deepEqual(data, { items: [] });
  const apiCalls = calls.filter((call) => call.url.includes("/backend-api/"));
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[1].options.headers.Authorization, "Bearer tok-b");
  assert.equal(apiCalls[1].options.headers["ChatGPT-Account-ID"], "acc-1");
  assert.equal(apiCalls[1].options.credentials, "include");
});

test("chatgpt userName returns only the display name", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/api/auth/session")) {
      return bytesResponse(200, {
        accessToken: "sekret-token-value",
        account: { id: "acc-1" },
        user: { name: "张三", email: "zhang@example.com" },
      });
    }
    return bytesResponse(404, {});
  };
  const transport = createChatGptTransport({
    fetchImpl,
    origin: "https://chatgpt.com",
    sleep: async () => {},
  });
  const name = await transport.userName();
  assert.equal(name, "张三");
  assert.equal(name.includes("sekret-token-value"), false);
  assert.equal(name.includes("zhang@example.com"), false);
});

test("gemini transport posts the page token and decodes the frame", async () => {
  const html = `<html>WIZ_global_data = {"SNlM0e":"at-token","cfb2h":"bl-token","FdrFJe":"sid-token"};</html>`;
  let body = "";
  const fetchImpl = async (url, options = {}) => {
    if (!String(url).includes("batchexecute")) return bytesResponse(200, html);
    body = options.body;
    return bytesResponse(200, frame("MaZiqc", [null, null, []]));
  };
  const transport = createGeminiTransport({
    fetchImpl,
    origin: "https://gemini.google.com",
    sleep: async () => {},
  });
  const payload = await transport.batch("MaZiqc", [50, null, [0, null, 1]]);
  assert.deepEqual(payload, [null, null, []]);
  assert.match(body, /at=at-token/);
  assert.match(decodeURIComponent(body), /MaZiqc/);
});

test("missing gemini login fails before any rpc", async () => {
  const fetchImpl = async () => bytesResponse(200, "<html>signed out</html>");
  const transport = createGeminiTransport({
    fetchImpl,
    origin: "https://gemini.google.com",
    sleep: async () => {},
  });
  await assert.rejects(() => transport.batch("MaZiqc", []), /没有登录 Gemini/);
});

test("gemini userName reads the active account on that profile path", async () => {
  const urls = [];
  const html = `<html><a aria-label="Google Account: Other (other@gmail.com)"></a><button aria-label="Google Account: Ada (ada@gmail.com)"></button>WIZ_global_data = {"SNlM0e":"at-token","oPEP7c":"ada@gmail.com"};</html>`;
  const fetchImpl = async (url) => {
    urls.push(String(url));
    return bytesResponse(200, html);
  };
  const transport = createGeminiTransport({
    fetchImpl,
    origin: "https://gemini.google.com",
    appPath: "/u/3/app",
    sleep: async () => {},
  });
  const name = await transport.userName();
  assert.equal(name, "Ada");
  assert.equal(urls[0], "https://gemini.google.com/u/3/app");
  assert.equal(name.includes("at-token"), false);
  assert.equal(name.includes("@"), false);
});

test("deepseek transport reads the stored token and retries a rejected one once", async () => {
  const storage = { getItem: () => JSON.stringify({ value: "stored-token" }) };
  assert.equal(readDeepseekToken(storage), "stored-token");
  let token = "old-token";
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), authorization: options.headers.Authorization, credentials: options.credentials });
    if (options.headers.Authorization === "Bearer old-token") {
      token = "new-token";
      return bytesResponse(200, { code: 40003, msg: "Authorization Failed", data: null });
    }
    return bytesResponse(200, { code: 0, data: { biz_code: 0, biz_data: { chat_sessions: [] } } });
  };
  const transport = createDeepseekTransport({
    fetchImpl,
    origin: "https://chat.deepseek.com",
    sleep: async () => {},
    token: () => token,
  });
  const data = await transport.get("/api/v0/chat_session/fetch_page?page_size=1");
  assert.equal(data.code, 0);
  assert.deepEqual(calls.map((call) => call.authorization), ["Bearer old-token", "Bearer new-token"]);
  assert.equal(calls[1].credentials, "include");
  await assert.rejects(() => transport.get("//chat.deepseek.com/api"), /请求路径不合法/);
});

test("deepseek userName reads the current user and drops the token", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/api/v0/users/current")) {
      return bytesResponse(200, {
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            token: "deepseek-secret-token",
            email: "ada@example.com",
            mobile_number: "13800001111",
          },
        },
      });
    }
    return bytesResponse(500, { code: 1 });
  };
  const transport = createDeepseekTransport({
    fetchImpl,
    origin: "https://chat.deepseek.com",
    sleep: async () => {},
    token: () => "stored-token",
  });
  const name = await transport.userName();
  assert.equal(name, "ada");
  assert.equal(name.includes("deepseek-secret-token"), false);
  assert.equal(name.includes("13800001111"), false);
  const failed = createDeepseekTransport({
    fetchImpl: async () => bytesResponse(500, { code: 1, msg: "nope" }),
    origin: "https://chat.deepseek.com",
    sleep: async () => {},
    token: () => "",
  });
  assert.equal(await failed.userName(), "");
});
