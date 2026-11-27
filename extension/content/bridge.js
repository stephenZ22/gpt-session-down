import { chatGptUrl, conversationIdFromPath as chatGptId, createChatGptClient } from "../lib/chatgpt.js";
import { conversationIdFromPath as deepseekId, createDeepseekClient, deepseekUrl } from "../lib/deepseek.js";
import { buildDownload, normalizeFormats } from "../lib/export.js";
import { buildTranscript, cleanDocTitle } from "../lib/format.js";
import { geminiAppPath, geminiNameFromDocument, pickDisplayName } from "../lib/profile.js";
import { conversationIdFromPath as geminiId, createGeminiClient, geminiUrl } from "../lib/gemini.js";
import { delay } from "../lib/http.js";
import { createChatGptTransport, createDeepseekTransport, createGeminiTransport } from "../lib/transport.js";

if (globalThis.browser?.runtime) globalThis.chrome = globalThis.browser;

const CHANNEL = "gpt-session-down";
const SEEN_KEY = "seen";

const state = {
  phase: "idle",
  done: 0,
  total: 0,
  title: "",
  error: "",
  warnings: [],
  exported: 0,
  skipped: 0,
  failed: 0,
  filename: "",
  cancel: false,
  listReady: false,
  exportedIds: [],
  skippedIds: [],
};

let conversations = null;
let running = false;
let routed = false;
let usePage = true;
let isolated = null;
let hideTimer = 0;

function site() {
  const host = location.hostname;
  if (host === "chatgpt.com" || host === "chat.openai.com") return "chatgpt";
  if (host === "gemini.google.com") return "gemini";
  if (host === "chat.deepseek.com") return "deepseek";
  return null;
}

function currentId(kind) {
  if (kind === "chatgpt") return chatGptId(location.pathname);
  if (kind === "gemini") return geminiId(location.pathname);
  if (kind === "deepseek") return deepseekId(location.pathname);
  return null;
}

function itemUrl(kind, id) {
  if (kind === "chatgpt") return chatGptUrl(id);
  if (kind === "deepseek") return deepseekUrl(id);
  return geminiUrl(id);
}

function currentItem() {
  const kind = site();
  const id = currentId(kind);
  if (!id) return null;
  const cached = (conversations || []).find((item) => item.id === id);
  if (cached) return cached;
  return { id, title: cleanDocTitle(document.title) || "当前对话" };
}

function progressBody(extra = {}) {
  const current = currentItem();
  return {
    ok: true,
    phase: state.phase,
    done: state.done,
    total: state.total,
    title: state.title,
    error: state.error,
    warnings: state.warnings,
    exported: state.exported,
    skipped: state.skipped,
    failed: state.failed,
    filename: state.filename,
    listReady: state.listReady,
    site: site(),
    currentId: current?.id || null,
    currentTitle: current?.title || "",
    exportedIds: state.exportedIds,
    skippedIds: state.skippedIds,
    ...extra,
  };
}

function callPage(cmd, payload, timeoutMs = 90000) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("导出组件没有响应。刷新页面后再试。"));
    }, timeoutMs);
    function onMessage(event) {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.channel !== CHANNEL || data.dir !== "res" || data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ channel: CHANNEL, dir: "req", id, cmd, payload }, location.origin);
  });
}

async function ensureRoute() {
  if (routed) return;
  try {
    await callPage("ping", {}, 1000);
    usePage = true;
  } catch {
    usePage = false;
  }
  routed = true;
}

function isolatedTransport() {
  if (isolated) return isolated;
  const fetchImpl = globalThis.fetch.bind(globalThis);
  const origin = location.origin;
  const kind = site();
  if (kind === "chatgpt") isolated = createChatGptTransport({ fetchImpl, origin });
  else if (kind === "deepseek") isolated = createDeepseekTransport({ fetchImpl, origin });
  else isolated = createGeminiTransport({ fetchImpl, origin, appPath: geminiAppPath(location.pathname) });
  return isolated;
}

function makeClient() {
  const kind = site();
  if (kind === "chatgpt" || kind === "deepseek") {
    const cmd = kind === "chatgpt" ? "chatgpt-get" : "deepseek-get";
    const request = usePage
      ? (path) => callPage(cmd, { path })
      : (path) => isolatedTransport().get(path);
    return kind === "chatgpt"
      ? createChatGptClient({ request, sleep: delay })
      : createDeepseekClient({ request, sleep: delay });
  }
  const batch = usePage
    ? (rpcId, payload) => callPage("gemini-batch", { rpcId, payload })
    : (rpcId, payload) => isolatedTransport().batch(rpcId, payload);
  return createGeminiClient({ batch, sleep: delay });
}

function textOf(node) {
  return (node?.innerText || "").replace(/\u00a0/g, " ").trim();
}

function readDomMessages(kind) {
  if (kind === "chatgpt") {
    return [...document.querySelectorAll("[data-message-author-role]")].flatMap((node) => {
      const role = node.getAttribute("data-message-author-role");
      if (role !== "user" && role !== "assistant") return [];
      const content = textOf(node);
      return content ? [{ role, content }] : [];
    });
  }
  const blocks = [...document.querySelectorAll(".conversation-container")];
  if (blocks.length) {
    return blocks.flatMap((block) => {
      const messages = [];
      const user = textOf(block.querySelector("user-query, .query-content"));
      const assistant = textOf(block.querySelector("model-response, message-content, .response-content"));
      if (user) messages.push({ role: "user", content: user });
      if (assistant) messages.push({ role: "assistant", content: assistant });
      return messages;
    });
  }
  return [...document.querySelectorAll("user-query, model-response")].flatMap((node) => {
    const content = textOf(node);
    if (!content) return [];
    const role = node.tagName.toLowerCase() === "user-query" ? "user" : "assistant";
    return [{ role, content }];
  });
}

function readDeepseekDom() {
  return [...document.querySelectorAll("[data-message-id]")].flatMap((node) => {
    const roleAttr = `${node.getAttribute("data-message-author-role") || ""} ${node.getAttribute("data-role") || ""}`.toLowerCase();
    const role = roleAttr.includes("user") ? "user" : roleAttr.includes("assistant") ? "assistant" : null;
    const content = textOf(node);
    return role && content ? [{ role, content }] : [];
  });
}

async function readOne(client, item) {
  try {
    return await client.getTranscript(item.id, item, () => state.cancel);
  } catch (err) {
    const current = currentItem();
    if (!current || current.id !== item.id) throw err;
    const kind = site();
    const messages = kind === "deepseek" ? readDeepseekDom() : readDomMessages(kind);
    if (!messages.length) throw err;
    return buildTranscript({
      source: kind,
      id: item.id,
      title: item.title || current.title,
      url: itemUrl(kind, item.id),
      createdAt: item.createdAt || null,
      updatedAt: item.updatedAt || null,
      project: item.project,
      archived: item.archived,
      via: "dom",
      incomplete: true,
    }, messages);
  }
}

function ensureToast() {
  let host = document.getElementById("gpt-session-down-toast");
  if (host) return host.shadowRoot;
  host = document.createElement("div");
  host.id = "gpt-session-down-toast";
  host.style.cssText = "position:fixed;z-index:2147483647;right:16px;bottom:16px;";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      .box { width: 280px; padding: 12px; border: 1px solid #d9d2c5; border-radius: 12px;
        background: #fffdf8; color: #1f1c16; box-shadow: 0 8px 24px rgba(40, 30, 10, 0.12);
        font: 13px/1.45 ui-sans-serif, "PingFang SC", sans-serif; }
      p { margin: 0; }
      button { margin-top: 8px; border: 1px solid #d9d2c5; background: #fff; border-radius: 8px;
        padding: 4px 8px; font: inherit; cursor: pointer; }
      .bad { color: #8d2f2f; }
    </style>
    <div class="box">
      <p class="text"></p>
      <button type="button">取消</button>
    </div>
  `;
  root.querySelector("button").addEventListener("click", () => {
    state.cancel = true;
    updateToast("正在取消…");
  });
  document.documentElement.append(host);
  return root;
}

function updateToast(message, isError = false) {
  const root = ensureToast();
  const text = root.querySelector(".text");
  text.textContent = message;
  text.classList.toggle("bad", isError);
  root.querySelector("button").hidden = state.phase !== "list" && state.phase !== "export";
  clearTimeout(hideTimer);
}

function hideToastSoon(ms) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    document.getElementById("gpt-session-down-toast")?.remove();
  }, ms);
}

function resetJob(phase, total = 0) {
  running = true;
  state.phase = phase;
  state.cancel = false;
  state.done = 0;
  state.total = total;
  state.title = "";
  state.error = "";
  state.exported = 0;
  state.skipped = 0;
  state.failed = 0;
  state.filename = "";
  state.exportedIds = [];
  state.skippedIds = [];
}

function beginList() {
  resetJob("list");
  updateToast("正在读取会话列表…");
  (async () => {
    try {
      await ensureRoute();
      const result = await makeClient().listAll({
        onProgress({ loaded }) {
          state.done = loaded;
          updateToast(`正在读取会话列表 · 已获取 ${loaded}`);
        },
        shouldStop: () => state.cancel,
      });
      conversations = result.conversations;
      state.warnings = result.warnings;
      state.listReady = true;
      state.phase = "idle";
      updateToast(state.cancel ? "已取消" : `已读取 ${conversations.length} 条会话`);
      hideToastSoon(2500);
    } catch (err) {
      state.phase = "error";
      state.error = err.message || String(err);
      updateToast(state.error, true);
    } finally {
      running = false;
    }
  })();
}

async function loadSeen() {
  const data = await chrome.storage.local.get(SEEN_KEY);
  return data[SEEN_KEY] || {};
}

function seenKey(id) {
  return `${site()}:${id}`;
}

let pdfFontBytes = null;

async function loadPdfFont() {
  if (pdfFontBytes) return pdfFontBytes;
  const res = await fetch(chrome.runtime.getURL("fonts/NotoSansSC-Regular.ttf"));
  if (!res.ok) throw new Error("找不到导出 PDF 用的字体。");
  pdfFontBytes = new Uint8Array(await res.arrayBuffer());
  return pdfFontBytes;
}

function downloadFile(file) {
  const body = file.bytes
    ? new Blob([file.bytes], { type: file.mime })
    : new Blob([file.text], { type: file.mime });
  const href = URL.createObjectURL(body);
  const link = document.createElement("a");
  link.href = href;
  link.download = file.filename;
  document.documentElement.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

async function readUserName() {
  let name = "";
  if (usePage) {
    try {
      const result = await callPage("user-name", {}, 8000);
      name = pickDisplayName(typeof result === "string" ? result : result?.name);
    } catch {
      name = "";
    }
  }
  if (!name) {
    try {
      const transport = isolatedTransport();
      if (typeof transport.userName === "function") name = pickDisplayName(await transport.userName());
    } catch {
      name = "";
    }
  }
  if (!name && site() === "gemini") {
    try {
      name = geminiNameFromDocument(document);
    } catch {
      name = "";
    }
  }
  return name;
}

function beginExport(items, format, skipUnchanged) {
  resetJob("export", items.length);
  updateToast(`准备导出 ${items.length} 条会话`);
  (async () => {
    const seen = await loadSeen().catch(() => ({}));
    const transcripts = [];
    const errors = [];
    try {
      await ensureRoute();
      const userName = await readUserName();
      const client = makeClient();
      for (const item of items) {
        if (state.cancel) break;
        state.done += 1;
        state.title = item.title || item.id;
        updateToast(`正在导出 ${state.done}/${state.total} · ${state.title}`);
        const key = seenKey(item.id);
        if (skipUnchanged && item.updatedAt && seen[key] === item.updatedAt) {
          state.skippedIds.push(item.id);
          state.skipped += 1;
          continue;
        }
        try {
          const transcript = await readOne(client, item);
          if (!transcript || state.cancel) break;
          if (userName) transcript.userName = userName;
          transcripts.push(transcript);
          state.exportedIds.push(item.id);
          seen[key] = transcript.updatedAt || item.updatedAt || transcript.exportedAt;
          state.exported += 1;
          await delay(280);
        } catch (err) {
          errors.push({ id: item.id, title: item.title || "", message: err.message || String(err) });
          state.failed += 1;
        }
      }
      await chrome.storage.local.set({ [SEEN_KEY]: seen }).catch(() => {});
      if (transcripts.length === 0 && errors.length === 0) {
        state.phase = "idle";
        updateToast(state.cancel ? "已取消" : "没有新的会话需要导出");
        hideToastSoon(2200);
        return;
      }
      const fontBytes = format.includes("pdf") ? await loadPdfFont() : null;
      const files = await buildDownload(site(), transcripts, format, errors, new Date(), fontBytes);
      for (const file of files) downloadFile(file);
      state.filename = files.map((file) => file.filename).join("、");
      state.error = errors.length ? `${errors.length} 条失败，其余已下载` : "";
      state.phase = errors.length ? "error" : "idle";
      const summary = `已下载 ${state.filename}（导出 ${state.exported}，跳过 ${state.skipped}，失败 ${state.failed}）`;
      updateToast(state.cancel ? `${summary}。导出已中断` : summary, errors.length > 0);
      if (!errors.length) hideToastSoon(8000);
    } catch (err) {
      state.phase = "error";
      state.error = err.message || String(err);
      updateToast(state.error, true);
    } finally {
      running = false;
    }
  })();
}

function itemsFromMessage(msg) {
  if (msg.scope === "current") {
    const current = currentItem();
    return current ? [current] : [];
  }
  const wanted = Array.isArray(msg.ids) ? msg.ids : [];
  const byId = new Map((conversations || []).map((item) => [item.id, item]));
  return wanted.filter((id) => typeof id === "string" && id).map((id) => byId.get(id) || { id, title: "未命名对话" });
}

async function matchedSeenIds() {
  if (!conversations) return [];
  const seen = await loadSeen().catch(() => ({}));
  return conversations
    .filter((item) => item.updatedAt && seen[seenKey(item.id)] === item.updatedAt)
    .map((item) => item.id);
}

export async function handleMessage(msg) {
  if (!site()) return { ok: false, error: "这个页面不是 ChatGPT、Gemini 或 DeepSeek。" };
  if (!msg || typeof msg.type !== "string") return { ok: false, error: "无法识别的请求。" };
  if (msg.type === "status") return progressBody();
  if (msg.type === "cancel") {
    state.cancel = true;
    return { ok: true };
  }
  if (msg.type === "list") {
    if (running) return progressBody({ pending: true, error: msg.force ? "已经有一个任务在进行" : "" });
    if (conversations && !msg.force) {
      return {
        ...progressBody(),
        conversations,
        seenIds: await matchedSeenIds(),
      };
    }
    beginList();
    return progressBody({ pending: true });
  }
  if (msg.type === "export") {
    if (running) return { ok: false, error: "已经有一个任务在进行" };
    const items = itemsFromMessage(msg);
    if (!items.length) return { ok: false, error: msg.scope === "current" ? "先打开一条会话。" : "没有可导出的会话。" };
    beginExport(items, normalizeFormats(msg.formats || msg.format), msg.skipUnchanged !== false);
    return progressBody({ started: true });
  }
  return { ok: false, error: "无法识别的请求。" };
}
