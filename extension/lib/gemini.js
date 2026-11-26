import { delay } from "./http.js";
import { buildTranscript, dedupeById, sortByUpdatedDesc, timestampToIso } from "./format.js";

// Private batchexecute methods the Gemini web app uses for its own history.
const LIST_RPC = "MaZiqc";
const READ_RPC = "hNvQHb";
const FILE_NAME = /^[^/\\:*?"<>|\s]{1,120}\.[a-z0-9]{2,6}$/i;

export function conversationIdFromPath(pathname) {
  const match = String(pathname || "").match(/\/app\/([0-9a-f]{6,})/i);
  return match ? match[1] : null;
}

export function geminiApiId(id) {
  return `c_${String(id || "").replace(/^c_/, "")}`;
}

export function geminiUrl(id) {
  const bare = String(id || "").replace(/^c_/, "");
  return bare ? `https://gemini.google.com/app/${bare}` : null;
}

function indexOfByte(bytes, byte, from) {
  for (let i = from; i < bytes.length; i++) if (bytes[i] === byte) return i;
  return -1;
}

function pushJson(frames, chunk) {
  try {
    frames.push(JSON.parse(new TextDecoder().decode(chunk)));
  } catch {
    // Ignore keep-alive and other non-JSON frames.
  }
}

// Google prefixes the body with )]}' and then length-prefixed JSON frames.
// The length is a byte count, so this walks the raw buffer instead of JS characters.
export function parseBatchResponse(input, rpcId) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input));
  const frames = [];
  let i = 0;
  if (bytes[0] === 41 && bytes[1] === 93 && bytes[2] === 125 && bytes[3] === 39) {
    const nl = indexOfByte(bytes, 10, 0);
    i = nl < 0 ? bytes.length : nl + 1;
  }
  while (i < bytes.length) {
    if (bytes[i] === 10 || bytes[i] === 13) {
      i++;
      continue;
    }
    const nl = indexOfByte(bytes, 10, i);
    const lineEnd = nl < 0 ? bytes.length : nl;
    const line = new TextDecoder().decode(bytes.subarray(i, lineEnd)).trim();
    if (/^\d+$/.test(line)) {
      const len = Number(line);
      const start = lineEnd + 1;
      const end = start + len;
      if (!Number.isFinite(len) || end > bytes.length) break;
      pushJson(frames, bytes.subarray(start, end));
      i = end;
      continue;
    }
    if (line.startsWith("[") || line.startsWith("{")) pushJson(frames, bytes.subarray(i, lineEnd));
    i = lineEnd < 0 ? bytes.length : lineEnd + 1;
  }
  for (const frame of frames) {
    const payload = findRpc(frame, rpcId);
    if (payload == null) continue;
    if (typeof payload === "string") {
      try {
        return JSON.parse(payload);
      } catch {
        return null;
      }
    }
    return payload;
  }
  return null;
}

function findRpc(node, rpcId) {
  if (!Array.isArray(node)) return null;
  if (node[0] === "wrb.fr" && node[1] === rpcId) return node[2] ?? null;
  for (const child of node) {
    const found = findRpc(child, rpcId);
    if (found != null) return found;
  }
  return null;
}

export function nextCursor(payload) {
  const cursor = payload?.[1];
  return typeof cursor === "string" && cursor ? cursor : null;
}

function looksLikeRows(value) {
  return Array.isArray(value) && value.some((row) => Array.isArray(row) && typeof row[0] === "string");
}

export function listItemsFromPayload(payload) {
  if (!Array.isArray(payload)) return [];
  const rows = [payload[2], payload[0]].find(looksLikeRows) || [];
  const items = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== "string") continue;
    const id = row[0].replace(/^c_/, "");
    if (!/^[a-z0-9_-]{6,}$/i.test(id)) continue;
    items.push({
      id,
      title: typeof row[1] === "string" && row[1].trim() ? row[1].trim() : "未命名对话",
      pinned: row[2] === true || row[2] === 1,
      updatedAt: timestampToIso(Array.isArray(row[5]) ? row[5][0] : row[5]),
    });
  }
  return items;
}

function collectFilenames(node, out = []) {
  if (typeof node === "string") {
    if (FILE_NAME.test(node) && !out.includes(node)) out.push(node);
  } else if (Array.isArray(node)) {
    for (const child of node) collectFilenames(child, out);
  }
  return out;
}

function turnTime(turn) {
  const stamp = turn?.[4];
  return timestampToIso(Array.isArray(stamp) ? stamp[0] : stamp);
}

function chosenIds(turns) {
  const ids = new Set();
  for (const turn of turns) {
    const id = turn?.[1]?.[2];
    if (typeof id === "string" && id) ids.add(id);
  }
  return ids;
}

function isImageUrl(value) {
  return /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp)(?:\?\S*)?$/i.test(value);
}

function asImage(value) {
  return isImageUrl(value) ? `![图表](${value})` : value;
}

function pieceText(part) {
  if (typeof part === "string") return asImage(part);
  if (!Array.isArray(part)) return "";
  const head = typeof part[0] === "string" ? asImage(part[0]) : "";
  const images = [];
  const walk = (node) => {
    if (typeof node === "string") {
      if (isImageUrl(node)) images.push(`![图表](${node})`);
      return;
    }
    if (Array.isArray(node)) node.forEach(walk);
  };
  for (let index = 1; index < part.length; index++) walk(part[index]);
  const extra = images.filter((line) => !head.includes(line));
  return [head, ...extra].filter(Boolean).join("\n");
}

function joinPieces(pieces) {
  let out = "";
  for (const piece of pieces) {
    if (!piece) continue;
    if (!out) {
      out = piece;
      continue;
    }
    const imageBreak = piece.startsWith("![") || /!\[[^\]]*\]\([^)\n]*\)$/.test(out);
    out += imageBreak ? `\n${piece}` : piece;
  }
  return out.trim();
}

function pickAnswer(turn, chosen) {
  const candidates = Array.isArray(turn?.[3]?.[0]) ? turn[3][0] : [];
  if (!candidates.length) return "";
  const picked = candidates.find((candidate) => Array.isArray(candidate) && chosen.has(candidate[0])) || candidates[0];
  const body = picked?.[1];
  if (typeof body === "string") return asImage(body).trim();
  if (!Array.isArray(body)) return "";
  return joinPieces(body.map(pieceText));
}

// Pages arrive newest-first. Reverse after dropping duplicate turn ids.
export function orderTurns(turns) {
  const ordered = [];
  const seen = new Set();
  for (const turn of turns || []) {
    const key = Array.isArray(turn?.[0]) ? `${turn[0][0]}:${turn[0][1]}` : JSON.stringify(turn?.[0]);
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(turn);
  }
  ordered.reverse();
  return ordered;
}

export function transcriptFromTurns(turns, meta = {}) {
  const ordered = orderTurns(turns);
  const chosen = chosenIds(ordered);
  const messages = [];
  const seenFiles = new Set();
  for (const turn of ordered) {
    const user = Array.isArray(turn?.[2]) ? turn[2][0] : null;
    const userText = typeof user?.[0] === "string" ? user[0].trim() : "";
    const files = collectFilenames(user?.[4]).filter((name) => {
      if (seenFiles.has(name)) return false;
      seenFiles.add(name);
      return true;
    });
    const content = [userText, files.length ? `附件：${files.join("、")}` : ""].filter(Boolean).join("\n\n");
    const createdAt = turnTime(turn);
    if (content) messages.push({ role: "user", content, createdAt });
    const answer = pickAnswer(turn, chosen);
    if (answer) messages.push({ role: "assistant", content: answer, createdAt });
  }
  const createdAt = messages.find((message) => message.createdAt)?.createdAt || meta.createdAt || null;
  const updatedAt = meta.updatedAt || [...messages].reverse().find((message) => message.createdAt)?.createdAt || null;
  return buildTranscript({
    source: "gemini",
    id: String(meta.id || "").replace(/^c_/, "") || null,
    title: meta.title || "未命名对话",
    url: geminiUrl(meta.id),
    createdAt,
    updatedAt,
    project: meta.project,
    archived: meta.archived,
    via: meta.via,
    incomplete: meta.incomplete,
  }, messages);
}

async function listFlag(batch, sleep, pinFlag, onProgress, acc, shouldStop) {
  let cursor = null;
  const seenCursors = new Set();
  for (let page = 0; page < 100; page++) {
    if (shouldStop?.()) break;
    if (cursor && seenCursors.has(cursor)) break;
    if (cursor) seenCursors.add(cursor);
    const payload = await batch(LIST_RPC, [50, cursor, [pinFlag, null, 1]]);
    const items = listItemsFromPayload(payload);
    if (!items.length) break;
    acc.push(...items);
    onProgress?.({ loaded: acc.length });
    const next = nextCursor(payload);
    if (!next) break;
    cursor = next;
    await sleep(200);
  }
}

function turnRecords(payload) {
  return Array.isArray(payload?.[0]) ? payload[0] : [];
}

async function readPage(batch, apiId, pageSize, cursor, flag) {
  try {
    return await batch(READ_RPC, [apiId, pageSize, cursor, 1, [flag], [4], null, 1]);
  } catch (err) {
    if (pageSize === 10) throw err;
    return batch(READ_RPC, [apiId, 10, cursor, 1, [flag], [4], null, 1]);
  }
}

export function createGeminiClient({ batch, sleep = delay }) {
  return {
    async listAll({ onProgress, shouldStop } = {}) {
      const acc = [];
      await listFlag(batch, sleep, 1, onProgress, acc, shouldStop);
      if (!shouldStop?.()) await listFlag(batch, sleep, 0, onProgress, acc, shouldStop);
      return { conversations: sortByUpdatedDesc(dedupeById(acc)), warnings: [] };
    },

    async getTranscript(id, meta = {}, shouldStop) {
      const apiId = geminiApiId(id);
      const turns = [];
      let cursor = null;
      let flag = 0;
      const seenCursors = new Set();
      for (let page = 0; page < 50; page++) {
        if (shouldStop?.()) break;
        if (cursor && seenCursors.has(cursor)) break;
        if (cursor) seenCursors.add(cursor);
        let payload = await readPage(batch, apiId, 50, cursor, flag);
        if (page === 0 && !cursor && turnRecords(payload).length === 0 && flag === 0) {
          flag = 1;
          payload = await readPage(batch, apiId, 50, cursor, flag);
        }
        const records = turnRecords(payload);
        if (!records.length) break;
        turns.push(...records);
        const next = nextCursor(payload);
        if (!next) break;
        cursor = next;
        await sleep(200);
      }
      return transcriptFromTurns(turns, {
        id,
        title: meta.title,
        updatedAt: meta.updatedAt,
        createdAt: meta.createdAt,
        project: meta.project,
        archived: meta.archived,
      });
    },
  };
}
