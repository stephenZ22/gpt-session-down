const safari = !!globalThis.browser?.runtime;
if (safari) globalThis.chrome = globalThis.browser;

const RENDER_CAP = 200;
const SITE_LABEL = { chatgpt: "ChatGPT", gemini: "Gemini", deepseek: "DeepSeek" };

const siteEl = document.querySelector("#site");
const refreshBtn = document.querySelector("#refresh");
const searchEl = document.querySelector("#search");
const skipEl = document.querySelector("#skip");
const currentBtn = document.querySelector("#current");
const selectedBtn = document.querySelector("#selected");
const allBtn = document.querySelector("#all");
const progressEl = document.querySelector("#progress");
const errorEl = document.querySelector("#error");
const selectAllEl = document.querySelector("#select-all");
const countEl = document.querySelector("#count");
const listEl = document.querySelector("#list");
const capEl = document.querySelector("#cap");
const warningsEl = document.querySelector("#warnings");

let tabId = null;
let conversations = [];
let seen = new Set();
let checked = new Set();
let status = { phase: "idle", currentId: null };
let loaded = false;
let pollTimer = 0;

const FORMAT_NAMES = ["markdown", "json", "pdf", "html"];

function formatsOf() {
  const picked = [...document.querySelectorAll('input[name="format"]:checked')].map((input) => input.value);
  return picked.length ? picked : ["markdown"];
}

function applyFormats(saved) {
  let picked = ["markdown"];
  if (Array.isArray(saved)) picked = saved.filter((item) => FORMAT_NAMES.includes(item));
  else if (saved === "both") picked = ["markdown", "json"];
  else if (FORMAT_NAMES.includes(saved)) picked = [saved];
  if (!picked.length) picked = ["markdown"];
  for (const input of document.querySelectorAll('input[name="format"]')) {
    input.checked = picked.includes(input.value);
  }
}

function filtered() {
  const query = searchEl.value.trim().toLowerCase();
  if (!query) return conversations;
  return conversations.filter((item) => {
    const haystack = `${item.title || ""} ${item.project || ""}`.toLowerCase();
    return haystack.includes(query);
  });
}

function selectedIds() {
  const visible = new Set(filtered().map((item) => item.id));
  return [...checked].filter((id) => visible.has(id));
}

function busy() {
  return status.phase === "list" || status.phase === "export";
}

function sendOnce(message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(response);
    });
  });
}

function disconnected(err) {
  return /Receiving end does not exist|Could not establish connection/i.test(err?.message || "");
}

let pageHooked = false;

function execute(details) {
  return chrome.scripting.executeScript({ ...details, injectImmediately: true }).catch(() => (
    chrome.scripting.executeScript(details)
  ));
}

async function attach() {
  await execute({
    target: { tabId },
    files: ["content/listen.js"],
  });
  if (safari || pageHooked) return;
  pageHooked = true;
  execute({
    target: { tabId },
    world: "MAIN",
    func: async (url) => {
      if (globalThis.__gptSessionDownHook) return;
      try {
        await import(url);
      } catch {
        // The page hook is optional. Requests can still use the isolated session.
      }
    },
    args: [chrome.runtime.getURL("content/page-fetch.js")],
  }).catch(() => {
    pageHooked = false;
  });
}

async function send(message) {
  try {
    return await sendOnce(message);
  } catch (err) {
    if (!disconnected(err)) throw err;
    try {
      await attach();
    } catch (injectErr) {
      throw new Error(injectErr?.message || "没能把扩展接到这个页面。");
    }
    return await sendOnce(message);
  }
}

function formatWhen(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function renderList() {
  const rows = filtered();
  const shown = rows.slice(0, RENDER_CAP);
  const scroll = listEl.scrollTop;
  listEl.replaceChildren();
  if (!loaded) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = status.phase === "list" ? "正在读取…" : "还没有列表";
    listEl.append(empty);
  } else if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = conversations.length ? "没有匹配的会话" : "这个账号下没有会话";
    listEl.append(empty);
  } else {
    for (const item of shown) {
      const label = document.createElement("label");
      label.className = "row";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = checked.has(item.id);
      box.addEventListener("change", () => {
        if (box.checked) checked.add(item.id);
        else checked.delete(item.id);
        renderChrome();
      });
      const text = document.createElement("span");
      text.className = "text";
      const title = document.createElement("div");
      title.className = "title";
      title.textContent = item.title || "未命名对话";
      title.title = item.title || "";
      const meta = document.createElement("div");
      meta.className = "meta";
      const bits = [];
      if (item.pinned) bits.push("置顶");
      if (item.archived) bits.push("归档");
      if (item.project) bits.push(item.project);
      if (seen.has(item.id)) bits.push("已导出");
      const when = formatWhen(item.updatedAt);
      if (when) bits.push(when);
      meta.textContent = bits.join(" · ");
      text.append(title, meta);
      label.append(box, text);
      listEl.append(label);
    }
  }
  listEl.scrollTop = scroll;
  capEl.hidden = rows.length <= RENDER_CAP;
  capEl.textContent = `列表只显示前 ${RENDER_CAP} 条。导出列表会包含筛选结果里的全部 ${rows.length} 条。`;
  renderChrome();
}

function renderChrome() {
  const rows = filtered();
  const picked = selectedIds();
  const label = SITE_LABEL[status.site] || "未连接";
  siteEl.textContent = status.currentTitle ? `${label} · 当前：${status.currentTitle}` : label;
  countEl.textContent = loaded ? `已选 ${picked.length} / ${rows.length}` : "";
  selectAllEl.checked = rows.length > 0 && picked.length === rows.length;
  selectAllEl.indeterminate = picked.length > 0 && picked.length < rows.length;
  selectAllEl.disabled = !rows.length || busy();
  currentBtn.disabled = busy() || !status.currentId;
  selectedBtn.disabled = busy() || picked.length === 0;
  allBtn.disabled = busy() || rows.length === 0;
  allBtn.textContent = searchEl.value.trim() ? "导出筛选结果" : "全部导出";
  refreshBtn.disabled = busy();
  if (status.phase === "list") progressEl.textContent = `正在读取列表 · 已获取 ${status.done || 0}`;
  else if (status.phase === "export") progressEl.textContent = `正在导出 ${status.done || 0}/${status.total || 0} · ${status.title || ""}`;
  else if (status.filename) progressEl.textContent = status.filename;
  else progressEl.textContent = "";
  errorEl.hidden = !status.error;
  errorEl.textContent = status.error || "";
  warningsEl.replaceChildren();
  for (const warning of status.warnings || []) {
    const item = document.createElement("li");
    item.textContent = warning;
    warningsEl.append(item);
  }
}

function applyStatus(next) {
  if (!next) return;
  const rest = { ...next };
  delete rest.conversations;
  delete rest.seenIds;
  status = { ...status, ...rest };
  for (const id of next.exportedIds || []) seen.add(id);
  renderChrome();
}

function showList(response) {
  conversations = response.conversations || [];
  seen = new Set(response.seenIds || []);
  loaded = true;
  status.warnings = response.warnings || status.warnings;
  renderList();
}

async function poll() {
  clearTimeout(pollTimer);
  try {
    const next = await send({ type: "status" });
    if (!next?.ok && next?.error) {
      status = { ...status, phase: "error", error: next.error };
      renderChrome();
      return;
    }
    applyStatus(next);
    if (next.listReady && !loaded && next.phase !== "list") {
      const listed = await send({ type: "list" });
      if (listed?.conversations) showList(listed);
    }
    if (next.phase === "list" || next.phase === "export") pollTimer = setTimeout(poll, 400);
    else renderList();
  } catch (err) {
    status = { ...status, phase: "error", error: err?.message || "页面还没接上扩展。刷新这个标签页后再点一次图标。" };
    progressEl.textContent = "";
    errorEl.hidden = false;
    errorEl.textContent = status.error;
    currentBtn.disabled = true;
    selectedBtn.disabled = true;
    allBtn.disabled = true;
  }
}

async function startList(force) {
  if (force || !loaded) {
    loaded = false;
    renderList();
  }
  const response = await send({ type: "list", force });
  if (response?.conversations) {
    applyStatus(response);
    showList(response);
  } else {
    applyStatus(response || {});
    poll();
  }
}

async function startExport(message) {
  const response = await send({
    type: "export",
    formats: formatsOf(),
    skipUnchanged: skipEl.checked,
    ...message,
  });
  if (!response?.ok && !response?.started) {
    status = { ...status, error: response?.error || "导出没有开始" };
    renderChrome();
    return;
  }
  applyStatus({ ...response, phase: "export" });
  poll();
}

selectAllEl.addEventListener("change", () => {
  const ids = filtered().map((item) => item.id);
  if (selectAllEl.checked) ids.forEach((id) => checked.add(id));
  else ids.forEach((id) => checked.delete(id));
  renderList();
});

searchEl.addEventListener("input", () => renderList());
refreshBtn.addEventListener("click", () => startList(true).catch((err) => {
  status.error = err.message;
  renderChrome();
}));
function showSendError(err) {
  status.error = err.message || String(err);
  renderChrome();
}

currentBtn.addEventListener("click", () => startExport({ scope: "current" }).catch(showSendError));
selectedBtn.addEventListener("click", () => startExport({ ids: selectedIds() }).catch(showSendError));
allBtn.addEventListener("click", () => startExport({ ids: filtered().map((item) => item.id) }).catch(showSendError));
for (const input of document.querySelectorAll('input[name="format"], #skip')) {
  input.addEventListener("change", () => {
    if (input.name === "format" && !document.querySelector('input[name="format"]:checked')) input.checked = true;
    chrome.storage.local.set({ formats: formatsOf(), skipUnchanged: skipEl.checked });
  });
}

function supported(url) {
  try {
    const host = new URL(url).hostname;
    return host === "chatgpt.com" || host === "chat.openai.com" || host === "gemini.google.com" || host === "chat.deepseek.com";
  } catch {
    return false;
  }
}

const saved = await chrome.storage.local.get({ format: "markdown", formats: null, skipUnchanged: true });
applyFormats(saved.formats ?? saved.format);
skipEl.checked = saved.skipUnchanged !== false;

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
tabId = tab?.id;
if (!tab || !supported(tab.url || "")) {
  siteEl.textContent = "打开 chatgpt.com、gemini.google.com 或 chat.deepseek.com";
  errorEl.hidden = false;
  errorEl.textContent = "登录之后，点工具栏里的图标。";
  currentBtn.disabled = true;
  selectedBtn.disabled = true;
  allBtn.disabled = true;
  refreshBtn.disabled = true;
} else {
  try {
    await startList(false);
  } catch (err) {
    status.error = err?.message || "页面还没接上扩展。刷新这个标签页后再点一次图标。";
    errorEl.hidden = false;
    errorEl.textContent = status.error;
    currentBtn.disabled = true;
    selectedBtn.disabled = true;
    allBtn.disabled = true;
  }
}
