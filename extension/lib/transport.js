import { decodeJson, errorFromBody, requestBytes } from "./http.js";
import { parseBatchResponse } from "./gemini.js";
import { chatgptDisplayName, deepseekDisplayName, geminiDisplayName } from "./profile.js";

export function readDeepseekToken(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== "function") return "";
  let raw = "";
  try {
    raw = storage.getItem("userToken") || "";
  } catch {
    return "";
  }
  const text = String(raw).trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text);
    const value = parsed?.value || parsed?.token;
    if (typeof value === "string" && value.trim()) return value.trim();
  } catch {
    // The site sometimes stores the raw bearer string.
  }
  return text;
}

function bearer(token) {
  const value = typeof token === "function" ? token() : token;
  const text = String(value || "").trim();
  if (!text) return "";
  return /^Bearer\s+/i.test(text) ? text : `Bearer ${text}`;
}

function assertPath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) {
    throw new Error("请求路径不合法");
  }
}

export function extractWiz(html) {
  const marker = "WIZ_global_data";
  const at = html.indexOf(marker);
  const start = at < 0 ? -1 : html.indexOf("{", at);
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  const pick = (key) => {
    const match = html.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]*)"`));
    return match ? match[1] : null;
  };
  return { SNlM0e: pick("SNlM0e"), cfb2h: pick("cfb2h"), FdrFJe: pick("FdrFJe") };
}

export function createChatGptTransport({ fetchImpl, origin, sleep }) {
  let session = null;

  async function loadSession() {
    const { status, buf } = await requestBytes(fetchImpl, `${origin}/api/auth/session`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    }, sleep);
    const data = decodeJson(buf);
    if (status >= 400 || !data?.accessToken) {
      throw new Error("没有登录 ChatGPT，或登录已过期。刷新页面后重试。");
    }
    session = data;
    return data;
  }

  async function send(path) {
    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${session.accessToken}`,
    };
    if (session.account?.id) headers["ChatGPT-Account-ID"] = session.account.id;
    const { status, buf } = await requestBytes(fetchImpl, `${origin}${path}`, {
      credentials: "include",
      headers,
    }, sleep);
    if (status < 200 || status >= 300) throw errorFromBody(status, buf);
    const data = decodeJson(buf);
    if (data == null) throw new Error("ChatGPT 返回的不是 JSON");
    return data;
  }

  return {
    async get(path) {
      assertPath(path);
      if (!session) await loadSession();
      try {
        return await send(path);
      } catch (err) {
        if (err.status !== 401 && err.status !== 403) throw err;
        await loadSession();
        return send(path);
      }
    },
    async userName() {
      try {
        if (!session) await loadSession();
        return chatgptDisplayName(session);
      } catch {
        return "";
      }
    },
  };
}

export function createGeminiTransport({ fetchImpl, origin, sleep, appPath = "/app" }) {
  let tokens = null;
  let pageHtml = "";
  const pagePath = typeof appPath === "string" && appPath.startsWith("/") && !appPath.startsWith("//") ? appPath : "/app";
  let reqId = 100000 + Math.floor(Math.random() * 800000);

  async function loadTokens() {
    const { status, buf } = await requestBytes(fetchImpl, `${origin}${pagePath}`, {
      credentials: "include",
      headers: { Accept: "text/html" },
    }, sleep);
    if (status >= 400) throw new Error("打不开 Gemini。刷新页面并确认已经登录。");
    pageHtml = new TextDecoder().decode(buf);
    const wiz = extractWiz(pageHtml);
    if (!wiz?.SNlM0e) throw new Error("没有登录 Gemini，或登录已过期。刷新页面后重试。");
    tokens = wiz;
    return wiz;
  }

  async function post(rpcId, payload) {
    const wiz = tokens || await loadTokens();
    reqId += 1;
    const freq = JSON.stringify([[[rpcId, JSON.stringify(payload), null, "generic"]]]);
    const params = new URLSearchParams({
      rpcids: rpcId,
      "source-path": "/app",
      hl: "zh-CN",
      _reqid: String(reqId),
      rt: "c",
    });
    if (wiz.cfb2h) params.set("bl", wiz.cfb2h);
    if (wiz.FdrFJe) params.set("f.sid", wiz.FdrFJe);
    const body = new URLSearchParams({ at: wiz.SNlM0e, "f.req": freq });
    const { status, buf } = await requestBytes(fetchImpl, `${origin}/_/BardChatUi/data/batchexecute?${params}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: body.toString(),
    }, sleep);
    if (status >= 400) throw errorFromBody(status, buf);
    const decoded = parseBatchResponse(buf, rpcId);
    if (decoded == null) throw new Error("Gemini 没有返回可读的会话数据");
    return decoded;
  }

  return {
    async batch(rpcId, payload) {
      try {
        return await post(rpcId, payload);
      } catch (err) {
        if (err.status !== 400 && err.status !== 401) throw err;
        tokens = null;
        return post(rpcId, payload);
      }
    },
    async userName() {
      try {
        if (!pageHtml) await loadTokens();
        return geminiDisplayName(pageHtml);
      } catch {
        return "";
      }
    },
  };
}

export function createDeepseekTransport({ fetchImpl, origin, sleep, token = readDeepseekToken }) {
  async function send(path, retried) {
    assertPath(path);
    const headers = {
      Accept: "application/json",
      "x-client-platform": "web",
      "x-client-locale": "zh_CN",
    };
    const auth = bearer(token);
    if (auth) headers.Authorization = auth;
    const { status, buf } = await requestBytes(fetchImpl, `${origin}${path}`, {
      credentials: "include",
      headers,
    }, sleep);
    if ((status === 401 || status === 403) && !retried) return send(path, true);
    if (status < 200 || status >= 300) throw errorFromBody(status, buf);
    const data = decodeJson(buf);
    if (data == null) throw new Error("DeepSeek 返回的不是 JSON");
    if (data.code === 40003 && !retried) return send(path, true);
    return data;
  }

  return {
    async get(path) {
      return send(path, false);
    },
    async userName() {
      try {
        return deepseekDisplayName(await send("/api/v0/users/current", false));
      } catch {
        return "";
      }
    },
  };
}
