import { geminiAppPath, geminiNameFromDocument } from "../lib/profile.js";
import { createChatGptTransport, createDeepseekTransport, createGeminiTransport, readDeepseekToken } from "../lib/transport.js";

const CHANNEL = "gpt-session-down";

function rememberAuth(input, init, captured) {
  try {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    const auth = headers.get("authorization") || "";
    if (/^Bearer\s+\S/.test(auth)) captured.value = auth;
  } catch {
    // A malformed request header is ignored. The stored token is still usable.
  }
}

// Runs in the page world so requests use the same logged-in fetch as the site.
// The access token stays in this closure and is not posted back to the page.
if (!globalThis.__gptSessionDownHook) {
  globalThis.__gptSessionDownHook = true;
  const nativeFetch = window.fetch.bind(window);
  const captured = { value: "" };
  window.fetch = function patchedFetch(input, init) {
    rememberAuth(input, init, captured);
    return nativeFetch(input, init);
  };
  const fetchImpl = window.fetch.bind(window);
  const origin = location.origin;
  const chatgpt = createChatGptTransport({ fetchImpl, origin });
  const gemini = createGeminiTransport({ fetchImpl, origin, appPath: geminiAppPath(location.pathname) });
  const deepseek = createDeepseekTransport({
    fetchImpl,
    origin,
    token: () => captured.value || readDeepseekToken(),
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.dir !== "req") return;
    handle(data).then(
      (result) => reply(data.id, { result }),
      (error) => reply(data.id, { error: error?.message || String(error) }),
    );
  });

  function reply(id, body) {
    window.postMessage({ channel: CHANNEL, dir: "res", id, ...body }, location.origin);
  }

  async function currentUserName() {
    const host = location.hostname;
    if (host === "chatgpt.com" || host === "chat.openai.com") return chatgpt.userName();
    if (host === "chat.deepseek.com") return deepseek.userName();
    if (host === "gemini.google.com") return (await gemini.userName()) || geminiNameFromDocument(document);
    return "";
  }

  async function handle(data) {
    if (data.cmd === "ping") return { ok: true };
    if (data.cmd === "user-name") return { name: await currentUserName() };
    if (data.cmd === "chatgpt-get") return chatgpt.get(data.payload?.path);
    if (data.cmd === "gemini-batch") return gemini.batch(data.payload?.rpcId, data.payload?.payload);
    if (data.cmd === "deepseek-get") return deepseek.get(data.payload?.path);
    throw new Error("未知命令");
  }
}
