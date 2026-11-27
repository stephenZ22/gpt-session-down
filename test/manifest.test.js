import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root), "utf8"));
const listen = readFileSync(new URL("content/listen.js", root), "utf8");
const bridge = readFileSync(new URL("content/bridge.js", root), "utf8");
const background = readFileSync(new URL("background.js", root), "utf8");

test("the popup can inject a classic listener into an already open tab", () => {
  assert.ok(manifest.permissions.includes("scripting"));
  const isolated = manifest.content_scripts.find((script) => script.js?.includes("content/listen.js"));
  assert.ok(isolated);
  assert.equal(isolated.type, undefined);
  assert.equal(manifest.content_scripts.some((script) => script.js?.includes("content/bridge.js")), false);
  assert.match(listen, /chrome\.runtime\.onMessage\.addListener/);
  assert.doesNotMatch(listen, /^\s*import\s/m);
  assert.match(bridge, /export async function handleMessage/);
  assert.doesNotMatch(bridge, /chrome\.runtime\.onMessage\.addListener/);
  const resources = manifest.web_accessible_resources.flatMap((entry) => entry.resources);
  assert.ok(resources.includes("content/bridge.js"));
  assert.ok(resources.includes("content/page-fetch.js"));
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.content_scripts.some((script) => script.js?.includes("content/page-fetch.js")), false);
  assert.doesNotMatch(background, /^\s*import\s/m);
  assert.match(background, /chrome\.runtime\.onInstalled\.addListener/);
  assert.match(background, /chrome\.tabs\.onUpdated\.addListener/);
  assert.match(background, /await import\(url\)/);
  assert.match(background, /content\/listen\.js/);
  assert.match(background, /content\/page-fetch\.js/);
});
