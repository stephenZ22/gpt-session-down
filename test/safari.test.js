import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { converterArgs, pointProjectAtSafariManifest, repairProjectBundleId, safariManifest } from "../scripts/safari.js";

test("safari converter builds a mac app from the extension directory", () => {
  const args = converterArgs("/repo/extension", "/repo/safari");
  assert.equal(args[0], "safari-web-extension-converter");
  assert.equal(args[1], "/repo/extension");
  assert.ok(args.includes("--macos-only"));
  assert.ok(args.includes("--no-open"));
  assert.ok(args.includes("--no-prompt"));
  assert.ok(args.includes("--force"));
  assert.equal(args.includes("--copy-resources"), false);
  assert.ok(args.includes("/repo/safari"));
});

test("safari manifest loads the page hook as a classic script", () => {
  const manifest = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const safari = safariManifest(manifest);
  const boot = readFileSync(new URL("../extension/content/page-boot.js", import.meta.url), "utf8");
  const listed = safari.content_scripts.flatMap((script) => script.js || []);
  assert.ok(listed.includes("content/page-boot.js"));
  assert.equal(listed.includes("content/page-fetch.js"), false);
  assert.equal(safari.content_scripts.some((script) => script.world || script.type), false);
  assert.equal(manifest.content_scripts.some((script) => script.js?.includes("content/page-fetch.js") && script.type === "module"), true);
  assert.doesNotMatch(boot, /^\s*import\s/m);
  assert.match(boot, /import\(runtime\.getURL\("content\/page-fetch\.js"\)\)/);
});

test("safari project points at the classic manifest", () => {
  const source = '{ "path": "../../../extension/manifest.json", "target-membership": [ "app/resources" ] }';
  const pointed = pointProjectAtSafariManifest(source);
  assert.match(pointed, /"\.\.\/\.\.\/manifest\.json"/);
  assert.equal(pointed.includes("extension/manifest.json"), false);
});

test("safari project keeps the requested bundle identifier", () => {
  const source = [
    '"PRODUCT_BUNDLE_IDENTIFIER": "dev.sessionexport.----"',
    '"PRODUCT_BUNDLE_IDENTIFIER": "dev.sessionexport.gpt-session-down.Extension"',
  ].join("\n");
  const repaired = repairProjectBundleId(source, "dev.sessionexport.gpt-session-down");
  assert.match(repaired, /"PRODUCT_BUNDLE_IDENTIFIER": "dev\.sessionexport\.gpt-session-down"/);
  assert.match(repaired, /"PRODUCT_BUNDLE_IDENTIFIER": "dev\.sessionexport\.gpt-session-down\.Extension"/);
  assert.equal(repaired.includes("----"), false);
});
