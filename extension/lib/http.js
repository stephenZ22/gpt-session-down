export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retries network failures and rate limits. Callers handle 401 themselves.
export async function requestBytes(fetchImpl, url, options = {}, sleep = delay) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, options);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await sleep(400 * 2 ** attempt);
      continue;
    }
    if (response.status === 429 || response.status === 502 || response.status === 503) {
      lastError = new Error(`请求被限流（${response.status}）`);
      lastError.status = response.status;
      await sleep(800 * 2 ** attempt);
      continue;
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, buf };
  }
  throw lastError || new Error("请求失败");
}

export function decodeJson(buf) {
  const text = new TextDecoder().decode(buf);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function errorFromBody(status, buf) {
  const text = new TextDecoder().decode(buf).slice(0, 300);
  let detail = text.replace(/\s+/g, " ").trim();
  try {
    const data = JSON.parse(text);
    const raw = data?.detail || data?.message || data?.error?.message || data?.error || detail;
    detail = typeof raw === "string" ? raw : JSON.stringify(raw);
  } catch {
    // The body is not JSON.
  }
  if (text.trimStart().startsWith("<")) detail = "服务器返回了网页而不是数据";
  const err = new Error(`${status} ${detail}`.trim());
  err.status = status;
  return err;
}
