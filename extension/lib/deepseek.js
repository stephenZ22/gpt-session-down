import { delay } from "./http.js";
import { buildTranscript, dedupeById, sortByUpdatedDesc, timestampToIso } from "./format.js";

const SKIP_BLOCKS = new Set(["THINK", "THINKING", "REASONING", "TIP"]);

export function conversationIdFromPath(pathname) {
  const match = String(pathname || "").match(/\/chat\/s\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match ? match[1] : null;
}

export function deepseekUrl(id) {
  return id ? `https://chat.deepseek.com/a/chat/s/${id}` : null;
}

export function unwrapBiz(data) {
  if (!data || typeof data !== "object") throw new Error("DeepSeek 返回的不是 JSON");
  if (data.code && data.code !== 0) {
    if (data.code === 40003) throw new Error("没有登录 DeepSeek，或登录已过期。刷新页面后重试。");
    throw new Error(data.msg || `DeepSeek 返回错误 ${data.code}`);
  }
  const biz = data.data;
  if (biz && biz.biz_code && biz.biz_code !== 0) {
    throw new Error(biz.biz_msg || `DeepSeek 返回错误 ${biz.biz_code}`);
  }
  return biz?.biz_data ?? data;
}

export function normalizeListItem(item) {
  if (!item?.id) return null;
  const normalized = {
    id: String(item.id),
    title: item.title || "未命名对话",
    createdAt: timestampToIso(item.inserted_at),
    updatedAt: timestampToIso(item.updated_at),
  };
  if (item.pinned) normalized.pinned = true;
  return normalized;
}

function messageId(msg) {
  const id = msg?.message_id ?? msg?.id;
  return id == null || id === "" ? null : String(id);
}

function parentId(msg) {
  const id = msg?.parent_id ?? msg?.parent_message_id;
  return id == null || id === "" ? null : String(id);
}

function leafScore(msg) {
  const id = Number(messageId(msg));
  if (Number.isFinite(id)) return id;
  return Number(msg?.inserted_at || msg?.created_at || msg?.updated_at) || 0;
}

function httpUrl(value) {
  const text = String(value || "").trim();
  if (!/^https?:\/\//i.test(text)) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

function linkLabel(value, fallback) {
  const text = String(value || "").replace(/[\[\]]/g, " ").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function mdHref(url) {
  return url.replace(/[()]/g, (ch) => (ch === "(" ? "%28" : "%29")).replace(/\s/g, "%20");
}

function sourceTitle(item, index, url) {
  const title = linkLabel(item.title || item.name || item.site_name || "", "");
  if (title) return title;
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // The URL already passed httpUrl, so this only fails on a malformed host.
    }
  }
  return `来源 ${index}`;
}

function readIndex(item) {
  const value = Number(item?.cite_index ?? item?.citation_index ?? item?.citeIndex);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function collectSources(msg) {
  const sources = new Map();
  let auto = 1;
  const add = (item) => {
    if (!item || typeof item !== "object") return;
    const explicit = readIndex(item);
    const index = explicit || auto;
    auto = Math.max(auto, index + 1);
    if (sources.has(index)) return;
    const url = httpUrl(item.url || item.link || item.href);
    const hasName = Boolean(item.title || item.name || item.site_name);
    if (!url && !hasName) return;
    sources.set(index, { index, title: sourceTitle(item, index, url), url });
  };
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) add(item);
  };
  const fragments = [...(msg?.fragments || []), ...(msg?.content_blocks || []), ...(msg?.blocks || [])];
  for (const block of fragments) {
    if (!block || typeof block !== "object") continue;
    addList(block.results);
    addList(block.search_results);
    if (block.result) add(block.result);
  }
  addList(msg?.search_results);
  addList(msg?.citations);
  return sources;
}

function mapOutsideFences(src, mapChunk) {
  const text = String(src);
  const re = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g;
  let out = "";
  let last = 0;
  for (let match = re.exec(text); match; match = re.exec(text)) {
    const fenceStart = match.index + match[1].length;
    out += mapChunk(text.slice(last, fenceStart));
    out += text.slice(fenceStart, re.lastIndex);
    last = re.lastIndex;
  }
  return out + mapChunk(text.slice(last));
}

function sourceLink(source) {
  return source.url ? `[${source.title}](${mdHref(source.url)})` : source.title;
}

function replaceCitations(text, sources) {
  if (!text || !sources.size || !/\[(?:citation|reference):\d+\]/i.test(text)) return text;
  const used = [];
  const replaced = mapOutsideFences(text, (chunk) => chunk.replace(
    /\[(?:citation|reference):(\d+)\]/gi,
    (full, num, offset, whole) => {
      const source = sources.get(Number(num));
      if (!source) return full;
      if (!used.includes(source)) used.push(source);
      const prev = offset > 0 ? whole[offset - 1] : "";
      const pad = prev && !/\s/.test(prev) ? " " : "";
      return `${pad}${sourceLink(source)}`;
    },
  ));
  if (!used.length) return text;
  const lines = used
    .sort((a, b) => a.index - b.index)
    .map((source) => `- ${source.index}. ${sourceLink(source)}`);
  return `${replaced.trim()}\n\n**来源**\n\n${lines.join("\n")}`;
}

function blockText(block) {
  if (typeof block === "string") return block.trim();
  if (!block || typeof block !== "object") return "";
  const type = String(block.type || block.kind || "").toUpperCase();
  if (SKIP_BLOCKS.has(type) || type.startsWith("TOOL")) return "";
  if (type === "IMAGE" || block.is_image) return "[图片]";
  if (type === "FILE") {
    const name = block.file_name || block.name || block.filename;
    return name ? `[文件] ${name}` : "[文件]";
  }
  const text = block.content ?? block.text ?? block.value;
  return typeof text === "string" ? text.trim() : "";
}

function blocksText(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return "";
  return blocks.map(blockText).filter(Boolean).join("\n\n").trim();
}

function attachmentLines(files) {
  if (!Array.isArray(files)) return [];
  return files.map((file) => {
    if (!file || typeof file !== "object") return "";
    if (file.is_image) return "[图片]";
    const name = file.file_name || file.name || file.filename;
    return name ? `[文件] ${name}` : "[文件]";
  }).filter(Boolean);
}

function messageText(msg) {
  const fromBlocks = blocksText(msg?.fragments) || blocksText(msg?.content_blocks) || blocksText(msg?.blocks);
  const plain = typeof msg?.content === "string" ? msg.content.trim() : "";
  const thinking = typeof msg?.thinking_content === "string" ? msg.thinking_content.trim() : "";
  const body = fromBlocks || (plain && plain !== thinking ? plain : "");
  const cited = replaceCitations(body, collectSources(msg));
  const extras = attachmentLines(msg?.files).filter((line) => line && !cited.includes(line));
  return [cited, ...extras].filter(Boolean).join("\n\n").trim();
}

function roleOf(msg) {
  const role = String(msg?.role || "").toLowerCase();
  if (role === "user") return "user";
  if (role === "assistant") return "assistant";
  return null;
}

function latestLeaf(messages, parents) {
  let best = null;
  let bestScore = -Infinity;
  for (const msg of messages) {
    const id = messageId(msg);
    if (!id || parents.has(id)) continue;
    const score = leafScore(msg);
    if (score >= bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

// Edits and regenerations share a parent. The on-screen chat is the path
// from current_message_id back to the root; other branches stay out.
export function visibleMessages(data) {
  const messages = Array.isArray(data?.chat_messages) ? data.chat_messages : [];
  const byId = new Map();
  const parents = new Set();
  for (const msg of messages) {
    const id = messageId(msg);
    if (!id || byId.has(id)) continue;
    byId.set(id, msg);
    const parent = parentId(msg);
    if (parent) parents.add(parent);
  }
  const current = data?.chat_session?.current_message_id ?? data?.current_message_id;
  let id = current != null && byId.has(String(current)) ? String(current) : latestLeaf(messages, parents);
  const chain = [];
  const seen = new Set();
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    chain.push(byId.get(id));
    id = parentId(byId.get(id));
  }
  chain.reverse();
  const visible = [];
  for (const msg of chain) {
    const role = roleOf(msg);
    const content = messageText(msg);
    if (!role || !content) continue;
    visible.push({ role, content });
  }
  return visible;
}

export function transcriptFromHistory(data, meta = {}) {
  const session = data?.chat_session || {};
  const id = meta.id || session.id || null;
  return buildTranscript({
    source: "deepseek",
    id: id == null ? null : String(id),
    title: session.title || meta.title || "未命名对话",
    url: deepseekUrl(id),
    createdAt: meta.createdAt || timestampToIso(session.inserted_at),
    updatedAt: meta.updatedAt || timestampToIso(session.updated_at),
    project: meta.project,
    archived: meta.archived,
    via: meta.via,
    incomplete: meta.incomplete,
  }, visibleMessages(data));
}

function pageQuery(cursor, pageSize) {
  const params = new URLSearchParams();
  params.set("page_size", String(pageSize));
  params.set("lte_cursor.pinned", cursor.pinned ? "true" : "false");
  if (cursor.updatedAt != null && cursor.updatedAt !== "") {
    params.set("lte_cursor.updated_at", String(cursor.updatedAt));
  }
  if (cursor.id) params.set("lte_cursor.id", String(cursor.id));
  return params.toString();
}

async function drainList(request, sleep, pinned, pageSize, onProgress, loaded, shouldStop, warnings) {
  const items = [];
  const seen = new Set();
  let cursor = { pinned };
  const seenCursors = new Set();
  for (let page = 0; page < 200; page++) {
    if (shouldStop?.()) break;
    const key = `${cursor.pinned}|${cursor.updatedAt ?? ""}|${cursor.id ?? ""}`;
    if (seenCursors.has(key)) break;
    seenCursors.add(key);
    const data = unwrapBiz(await request(`/api/v0/chat_session/fetch_page?${pageQuery(cursor, pageSize)}`));
    const batch = Array.isArray(data?.chat_sessions) ? data.chat_sessions : [];
    if (!batch.length) break;
    let fresh = 0;
    for (const item of batch) {
      const normalized = normalizeListItem(item);
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      items.push(normalized);
      fresh++;
    }
    loaded.count += fresh;
    onProgress?.({ loaded: loaded.count });
    const last = batch[batch.length - 1];
    const stalled = fresh === 0 && data?.has_more !== false;
    if (stalled && !warnings.length) {
      warnings.push("会话列表在这一页之后没有新的结果，可能还有更早的会话没列出来。");
    }
    if (fresh === 0 || batch.length < pageSize || data?.has_more === false) break;
    if (pinned && last?.pinned === false) break;
    cursor = { pinned: Boolean(last?.pinned), updatedAt: last?.updated_at, id: last?.id };
    await sleep(180);
  }
  return items;
}

export function createDeepseekClient({ request, sleep = delay, pageSize = 100 } = {}) {
  return {
    async listAll({ onProgress, shouldStop } = {}) {
      const warnings = [];
      const loaded = { count: 0 };
      let pinned = [];
      try {
        pinned = await drainList(request, sleep, true, pageSize, onProgress, loaded, shouldStop, warnings);
      } catch (err) {
        if (err.status !== 404 && err.status !== 403) warnings.push(`置顶列表跳过：${err.message}`);
      }
      const rest = shouldStop?.()
        ? []
        : await drainList(request, sleep, false, pageSize, onProgress, loaded, shouldStop, warnings);
      return {
        conversations: sortByUpdatedDesc(dedupeById([...pinned, ...rest])),
        warnings,
      };
    },

    async getTranscript(id, meta = {}) {
      const data = unwrapBiz(await request(`/api/v0/chat/history_messages?chat_session_id=${encodeURIComponent(id)}`));
      return transcriptFromHistory(data, { ...meta, id });
    },
  };
}
