import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packExtension } from "../scripts/pack.js";

test("pack puts the manifest at the zip root and skips junk", () => {
  const dir = mkdtempSync(join(tmpdir(), "gpt-session-down-pack-"));
  try {
    const extensionDir = join(dir, "extension");
    mkdirSync(join(extensionDir, "lib"), { recursive: true });
    writeFileSync(join(extensionDir, "manifest.json"), "{\"version\":\"0.0.1\"}\n");
    writeFileSync(join(extensionDir, "lib", "a.js"), "export {}\n");
    writeFileSync(join(extensionDir, ".DS_Store"), "junk");
    const outFile = join(dir, "out.zip");
    packExtension({ extensionDir, outFile });
    const listing = spawnSync("unzip", ["-Z1", outFile], { encoding: "utf8" });
    assert.equal(listing.status, 0);
    const names = listing.stdout.split("\n").filter(Boolean);
    assert.ok(names.includes("manifest.json"));
    assert.ok(names.includes("lib/a.js"));
    assert.equal(names.some((name) => name.includes("DS_Store")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
