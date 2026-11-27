import { pickDisplayName } from "./profile.js";
import { flattenChatWidgets } from "./widgets.js";

export function timestampToIso(value) {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  const raw = Array.isArray(value) ? Number(value[0]) : Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  let ms = raw;
  if (raw > 1e14) ms = raw / 1000;
  else if (raw < 1e11) ms = raw * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return date.toISOString();
}

export function cleanDocTitle(title) {
  const cleaned = String(title || "")
    .replace(/\s*[-–—|]\s*(ChatGPT|Gemini|Google Gemini|DeepSeek)\s*$/i, "")
    .replace(/^(ChatGPT|Gemini|Google Gemini|DeepSeek)\s*[-–—|]\s*/i, "")
    .trim();
  if (/^(ChatGPT|Gemini|Google Gemini|DeepSeek)$/i.test(cleaned)) return "";
  return cleaned;
}

export function buildTranscript(meta, messages) {
  const transcript = {
    source: meta.source,
    id: meta.id,
    title: meta.title || "未命名对话",
    url: meta.url || null,
    createdAt: meta.createdAt || null,
    updatedAt: meta.updatedAt || null,
    exportedAt: new Date().toISOString(),
    messages,
  };
  if (meta.project) transcript.project = meta.project;
  if (meta.archived) transcript.archived = true;
  if (meta.via && meta.via !== "api") transcript.via = meta.via;
  if (meta.incomplete) transcript.incomplete = true;
  const userName = pickDisplayName(meta.userName);
  if (userName) transcript.userName = userName;
  return transcript;
}

function yamlString(value) {
  const text = String(value ?? "");
  if (text === "") return '""';
  if (/[:#&*!|>%@`'"{}\[\]\n\r,]/.test(text) || /^\s|\s$/.test(text) || /^(true|false|null|yes|no)$/i.test(text)) {
    return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
  }
  return text;
}

const ASSISTANT_LABEL = {
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  deepseek: "DeepSeek",
};

export function roleLabel(source, role, userName) {
  if (role === "user") return pickDisplayName(userName) || "用户";
  if (role === "assistant") return ASSISTANT_LABEL[source] || "助手";
  return role || "助手";
}

export function renderMarkdown(transcript) {
  const lines = ["---"];
  lines.push(`source: ${yamlString(transcript.source)}`);
  lines.push(`id: ${yamlString(transcript.id)}`);
  lines.push(`title: ${yamlString(transcript.title)}`);
  if (transcript.url) lines.push(`url: ${yamlString(transcript.url)}`);
  if (transcript.project) lines.push(`project: ${yamlString(transcript.project)}`);
  if (transcript.archived) lines.push("archived: true");
  if (transcript.createdAt) lines.push(`created_at: ${yamlString(transcript.createdAt)}`);
  if (transcript.updatedAt) lines.push(`updated_at: ${yamlString(transcript.updatedAt)}`);
  lines.push(`exported_at: ${yamlString(transcript.exportedAt)}`);
  if (transcript.userName) lines.push(`user: ${yamlString(transcript.userName)}`);
  if (transcript.via) lines.push(`via: ${yamlString(transcript.via)}`);
  lines.push("---", "", `# ${transcript.title}`, "");
  if (transcript.incomplete) {
    lines.push("> 这次没有拿到完整接口数据，下面是页面上已经加载的消息，长对话可能缺前面的内容。", "");
  }
  let lastRole = null;
  for (const message of transcript.messages) {
    if (message.role !== lastRole) {
      if (message.role === "user" || message.role === "assistant") {
        lines.push(`<!-- speaker:${message.role} -->`);
      }
      lines.push(`## ${roleLabel(transcript.source, message.role, transcript.userName)}`, "");
      lastRole = message.role;
    }
    let content = String(message.content || "").trim();
    if (transcript.source === "chatgpt") content = flattenChatWidgets(content, message.widgetState).trim();
    lines.push(content, "");
  }
  return `${lines.join("\n").trim()}\n`;
}

export function sanitizeFilePart(value) {
  const text = String(value || "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (text.slice(0, 60).trim() || "untitled");
}

export function fileBase(transcript, index) {
  const when = (transcript.updatedAt || transcript.createdAt || "").slice(0, 10).replace(/-/g, "");
  const title = sanitizeFilePart(transcript.title);
  const id = sanitizeFilePart(String(transcript.id || "").replace(/^c_/, "")).slice(0, 8);
  const n = String(index + 1).padStart(3, "0");
  return [n, when, title, id].filter(Boolean).join("-");
}

export function fileStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

export function dedupeById(items) {
  const map = new Map();
  for (const item of items) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, { ...item });
      continue;
    }
    if (item.project && !prev.project) prev.project = item.project;
    if (item.archived && !prev.archived) prev.archived = true;
    if (item.pinned && !prev.pinned) prev.pinned = true;
    if (!prev.updatedAt && item.updatedAt) prev.updatedAt = item.updatedAt;
    if ((!prev.title || prev.title === "未命名对话") && item.title) prev.title = item.title;
  }
  return [...map.values()];
}

export function sortByUpdatedDesc(items) {
  return items.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}
