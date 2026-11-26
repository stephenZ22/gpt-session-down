import assert from "node:assert/strict";
import test from "node:test";
import { requestBytes } from "../extension/lib/http.js";

function bytesResponse(status, body) {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return { status, arrayBuffer: async () => copy };
}

test("requestBytes retries a rate limit and then returns the body", async () => {
  let calls = 0;
  const sleeps = [];
  const result = await requestBytes(async () => {
    calls += 1;
    if (calls < 3) return bytesResponse(429, "slow");
    return bytesResponse(200, "ok");
  }, "https://chatgpt.com/backend-api/conversations", {}, async (ms) => {
    sleeps.push(ms);
  });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [800, 1600]);
  assert.equal(new TextDecoder().decode(result.buf), "ok");
});
