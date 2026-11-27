const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function decodeBasicEntities(value) {
  return String(value || "")
    .replace(/&#(\d+);/g, (_, digits) => {
      const code = Number(digits);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, digits) => {
      const code = Number.parseInt(digits, 16);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function flatten(value) {
  return decodeBasicEntities(value).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
}

export function cleanDisplayName(value) {
  if (typeof value !== "string") return "";
  const text = flatten(value);
  if (!text || text.length > 40) return "";
  if (EMAIL_RE.test(text)) return "";
  if (/^Bearer\s+/i.test(text)) return "";
  if (/^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(text)) return "";
  if (!/[\p{L}\p{N}]/u.test(text)) return "";
  return text;
}

export function pickDisplayName(...candidates) {
  let fromEmail = "";
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const text = flatten(candidate);
    if (!text) continue;
    if (EMAIL_RE.test(text)) {
      if (!fromEmail) fromEmail = cleanDisplayName(text.slice(0, text.indexOf("@")));
      continue;
    }
    const name = cleanDisplayName(text);
    if (name) return name;
  }
  return fromEmail;
}

export function chatgptDisplayName(session) {
  const user = session?.user;
  if (!user || typeof user !== "object") return "";
  return pickDisplayName(user.name, user.nickname, user.given_name, user.email);
}

export function deepseekDisplayName(payload) {
  const biz = payload?.data?.biz_data ?? payload?.biz_data ?? payload?.data ?? payload;
  const user = biz?.user && typeof biz.user === "object" ? biz.user : biz;
  if (!user || typeof user !== "object" || Array.isArray(user)) return "";
  const profiles = [];
  if (user.id_profile && typeof user.id_profile === "object") profiles.push(user.id_profile);
  if (Array.isArray(user.id_profiles)) {
    for (const item of user.id_profiles) {
      if (item && typeof item === "object") profiles.push(item);
    }
  }
  return pickDisplayName(
    user.nickname,
    user.nick_name,
    user.display_name,
    user.name,
    user.username,
    ...profiles.flatMap((item) => [item.nickname, item.nick_name, item.display_name, item.name, item.username]),
    user.email,
    ...profiles.map((item) => item.email),
  );
}

function jsonString(raw) {
  if (!raw) return "";
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

function parseAccountLabel(raw) {
  const label = flatten(raw);
  if (!/(Google|账号|帐户|帳戶|Account)/i.test(label)) return null;
  const match = label.match(/^(.*)\s+\(([^()\s]+@[^()\s]+)\)\s*$/);
  if (!match) return null;
  const prefix = match[1].replace(
    /^.*?(?:Google\s*Account|Google\s*账号|Google\s*帐户|Google\s*帳戶|Cuenta de Google|Compte Google|Google-Konto|Account Google)\s*[:：]\s*/i,
    "",
  );
  return { name: prefix, email: match[2] };
}

export function geminiDisplayName(html) {
  const text = String(html || "");
  const activeEmail = jsonString(text.match(/"oPEP7c"\s*:\s*"([^"\\]*)"/)?.[1] || "");
  const found = [];
  const re = /aria-label="([^"]*)"/g;
  let match;
  while ((match = re.exec(text))) {
    const parsed = parseAccountLabel(match[1]);
    if (parsed) found.push(parsed);
  }
  if (activeEmail) {
    const hit = found.find((item) => item.email.toLowerCase() === activeEmail.toLowerCase());
    if (hit) return pickDisplayName(hit.name, hit.email);
    return pickDisplayName(activeEmail);
  }
  if (found[0]) return pickDisplayName(found[0].name, found[0].email);
  return "";
}

export function geminiNameFromDocument(doc) {
  if (!doc?.querySelectorAll) return "";
  for (const node of doc.querySelectorAll("[aria-label]")) {
    const parsed = parseAccountLabel(node.getAttribute?.("aria-label") || "");
    if (!parsed) continue;
    const name = pickDisplayName(parsed.name, parsed.email);
    if (name) return name;
  }
  return "";
}

export function geminiAppPath(pathname) {
  const match = String(pathname || "").match(/^\/u\/(\d+)(?:\/|$)/);
  return match ? `/u/${match[1]}/app` : "/app";
}
