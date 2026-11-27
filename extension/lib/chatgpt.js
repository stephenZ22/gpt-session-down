import { delay } from "./http.js";
import { buildTranscript, dedupeById, sortByUpdatedDesc, timestampToIso } from "./format.js";
import { normalizeWidgetState } from "./widgets.js";

const STATE_KEY = /view[_-]?state|widget[_-]?state/i;

const PAGE_SIZE = 28;
const SKIP_TYPES = new Set([
  "thoughts",
  "reasoning_recap",
  "tether_browsing_display",
  "tether_quote",
  "user_editable_context",
  "model_editable_context",
]);
const SKIP_CHANNELS = new Set(["thoughts", "analysis"]);

export function conversationIdFromPath(pathname) {
  const match = String(pathname || "").match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match ? match[1] : null;
}

export function chatGptUrl(id) {
  return id ? `https://chatgpt.com/c/${id}` : null;
}

export function normalizeListItem(item) {
  if (!item?.id) return null;
  return {
    id: item.id,
    title: item.title || "未命名对话",
    createdAt: timestampToIso(item.create_time),
    updatedAt: timestampToIso(item.update_time),
  };
}

export function readProjects(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const projects = [];
  for (const item of items) {
    const gizmo = item?.gizmo || item;
    const id = gizmo?.id || item?.id;
    if (!id) continue;
    projects.push({
      id,
      name: gizmo?.display?.name || gizmo?.title || item?.title || "项目",
    });
  }
  return projects;
}

export function readProjectConversations(data, projectName) {
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data?.conversations) ? data.conversations : [];
  return items.map((item) => {
    const normalized = normalizeListItem(item);
    return normalized ? { ...normalized, project: projectName } : null;
  }).filter(Boolean);
}

function partToText(part) {
  if (typeof part === "string") return part;
  if (typeof part === "number") return String(part);
  if (!part || typeof part !== "object") return "";
  if (typeof part.text === "string" && part.text.trim()) return part.text;
  if (typeof part.transcript === "string" && part.transcript.trim()) return part.transcript;
  if (part.content_type === "image_asset_pointer" || part.asset_pointer || part.content_type === "image") {
    const src = part.asset_pointer || part.url || part.image_url || "";
    if (!src) return "[图片]";
    const alt = part.width || part.height ? "图表" : "图片";
    return `![${alt}](${src})`;
  }
  if (part.content_type === "audio_asset_pointer" || part.content_type === "audio") return "[音频]";
  return "";
}

function unwrapState(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  return value;
}

function collectWidgetState(metadata) {
  if (!metadata || typeof metadata !== "object") return null;
  const layers = [];
  const take = (value) => {
    const parsed = unwrapState(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) layers.push(parsed);
  };
  for (const nestName of ["model_dil", "model_dil_v2"]) {
    const block = unwrapState(metadata[nestName]);
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [key, value] of Object.entries(block)) {
      if (STATE_KEY.test(key)) take(value);
    }
  }
  for (const [key, value] of Object.entries(metadata)) {
    if (STATE_KEY.test(key)) take(value);
  }
  const state = normalizeWidgetState(Object.assign({}, ...layers));
  return Object.keys(state).length ? state : null;
}

function imageOnlyMarkdown(content) {
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  return parts.map(partToText).filter((text) => text.startsWith("![")).join("\n");
}

function contentToText(content) {
  if (!content || SKIP_TYPES.has(content.content_type)) return "";
  const parts = Array.isArray(content.parts) ? content.parts : [];
  const text = parts.map(partToText).filter(Boolean).join("\n").trim();
  if (!text) return "";
  if (content.content_type === "code") {
    const lang = content.language || "";
    return `\`\`\`${lang}\n${text}\n\`\`\``;
  }
  return text;
}

function activeLeaf(mapping, currentId) {
  if (currentId && mapping[currentId]) return currentId;
  let bestId = null;
  let bestTime = -1;
  for (const node of Object.values(mapping)) {
    if (!node?.id) continue;
    if (Array.isArray(node.children) && node.children.length > 0) continue;
    const time = Number(node.message?.create_time) || 0;
    if (time >= bestTime) {
      bestTime = time;
      bestId = node.id;
    }
  }
  return bestId;
}

// The mapping is a tree. Edits and regenerations are sibling branches.
// The conversation on screen is the path from current_node back to the root.
export function visibleMessages(conversation) {
  const mapping = conversation?.mapping || {};
  const messages = [];
  const seen = new Set();
  let id = activeLeaf(mapping, conversation?.current_node);
  const chain = [];
  while (id && mapping[id] && !seen.has(id)) {
    seen.add(id);
    chain.push(mapping[id]);
    id = mapping[id].parent;
  }
  chain.reverse();
  for (const node of chain) {
    const message = node?.message;
    const role = message?.author?.role;
    if (!message || (role !== "user" && role !== "assistant" && role !== "tool")) continue;
    if (message.metadata?.is_visually_hidden_from_conversation) continue;
    if (SKIP_CHANNELS.has(message.channel)) continue;
    if (role === "tool") {
      const chart = imageOnlyMarkdown(message.content);
      if (chart) {
        messages.push({ role: "assistant", content: chart, createdAt: timestampToIso(message.create_time) });
      }
      continue;
    }
    const text = contentToText(message.content);
    if (!text) continue;
    const entry = {
      role,
      content: text,
      createdAt: timestampToIso(message.create_time),
    };
    const widgetState = collectWidgetState(message.metadata);
    if (widgetState) entry.widgetState = widgetState;
    messages.push(entry);
  }
  return messages;
}

export function transcriptFromConversation(conversation) {
  return buildTranscript({
    source: "chatgpt",
    id: conversation?.id || conversation?.conversation_id || null,
    title: conversation?.title || "未命名对话",
    url: chatGptUrl(conversation?.id || conversation?.conversation_id),
    createdAt: timestampToIso(conversation?.create_time),
    updatedAt: timestampToIso(conversation?.update_time),
  }, visibleMessages(conversation));
}

async function drainList(request, sleep, archived, onProgress, loaded, shouldStop) {
  const items = [];
  const seen = new Set();
  let offset = 0;
  while (offset < 100000) {
    if (shouldStop?.()) break;
    const params = new URLSearchParams({
      offset: String(offset),
      limit: String(PAGE_SIZE),
      order: "updated",
    });
    if (archived) params.set("is_archived", "true");
    const data = await request(`/backend-api/conversations?${params}`);
    const page = Array.isArray(data?.items) ? data.items : [];
    if (page.length === 0) break;
    let fresh = 0;
    for (const item of page) {
      const normalized = normalizeListItem(item);
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      items.push(normalized);
      fresh++;
    }
    loaded.count += fresh;
    onProgress?.({ loaded: loaded.count });
    if (fresh === 0 || page.length < PAGE_SIZE) break;
    offset += page.length;
    await sleep(150);
  }
  return items;
}

async function loadProjects(request, sleep, warnings, onProgress, loaded, shouldStop) {
  let sidebar;
  try {
    sidebar = await request("/backend-api/gizmos/snorlax/sidebar?owned_only=true&conversations_per_gizmo=0");
  } catch (err) {
    if (err.status !== 404 && err.status !== 403) warnings.push(`项目列表跳过：${err.message}`);
    return [];
  }
  const out = [];
  for (const project of readProjects(sidebar)) {
    if (shouldStop?.()) break;
    let cursor = "0";
    const seenCursors = new Set();
    for (let page = 0; page < 100; page++) {
      if (shouldStop?.()) break;
      if (seenCursors.has(cursor)) break;
      seenCursors.add(cursor);
      let data;
      try {
        const params = new URLSearchParams({ cursor: String(cursor) });
        data = await request(`/backend-api/gizmos/${encodeURIComponent(project.id)}/conversations?${params}`);
      } catch (err) {
        warnings.push(`项目「${project.name}」跳过：${err.message}`);
        break;
      }
      const items = readProjectConversations(data, project.name);
      if (!items.length) break;
      out.push(...items);
      loaded.count += items.length;
      onProgress?.({ loaded: loaded.count });
      const next = typeof data?.cursor === "string" ? data.cursor : "";
      if (!next || next === cursor) break;
      cursor = next;
      await sleep(150);
    }
  }
  return out;
}

export function createChatGptClient({ request, sleep = delay }) {
  return {
    async listAll({ onProgress, shouldStop } = {}) {
      const warnings = [];
      const loaded = { count: 0 };
      const active = await drainList(request, sleep, false, onProgress, loaded, shouldStop);
      const activeIds = new Set(active.map((item) => item.id));
      let archived = [];
      try {
        if (!shouldStop?.()) archived = await drainList(request, sleep, true, onProgress, loaded, shouldStop);
      } catch (err) {
        if (err.status !== 404 && err.status !== 403) warnings.push(`归档列表跳过：${err.message}`);
      }
      const projects = shouldStop?.()
        ? []
        : await loadProjects(request, sleep, warnings, onProgress, loaded, shouldStop);
      const conversations = sortByUpdatedDesc(dedupeById([
        ...active,
        ...archived.filter((item) => !activeIds.has(item.id)).map((item) => ({ ...item, archived: true })),
        ...projects,
      ]));
      return { conversations, warnings };
    },

    async getTranscript(id, meta = {}) {
      const data = await request(`/backend-api/conversation/${encodeURIComponent(id)}`);
      const transcript = transcriptFromConversation(data);
      if (meta.project) transcript.project = meta.project;
      if (meta.archived) transcript.archived = true;
      return transcript;
    },
  };
}
