import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE_ID = "dev.sessionexport.gpt-session-down";

export function converterArgs(extensionDir, projectLocation) {
  return [
    "safari-web-extension-converter",
    extensionDir,
    "--project-location",
    projectLocation,
    "--app-name",
    "会话导出",
    "--bundle-identifier",
    BUNDLE_ID,
    "--swift",
    "--macos-only",
    "--no-open",
    "--no-prompt",
    "--force",
  ];
}

export function safariManifest(manifest) {
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const listen = scripts.find((script) => script.js?.includes("content/listen.js"));
  const contentScripts = [];
  if (listen?.matches?.length) {
    contentScripts.push({
      matches: listen.matches,
      js: ["content/page-boot.js"],
      run_at: "document_start",
    });
  }
  for (const script of scripts) {
    if (script.js?.includes("content/page-fetch.js")) continue;
    const next = { ...script };
    delete next.world;
    delete next.type;
    contentScripts.push(next);
  }
  return { ...manifest, content_scripts: contentScripts };
}

export function pointProjectAtSafariManifest(source) {
  return source.replaceAll("../../../extension/manifest.json", "../../manifest.json");
}

export function repairProjectBundleId(source, bundleId) {
  const extensionId = `${bundleId}.Extension`;
  return source.replace(/"PRODUCT_BUNDLE_IDENTIFIER": "([^"]*)"/g, (full, value) => {
    if (value === bundleId || value === extensionId) return full;
    return `"PRODUCT_BUNDLE_IDENTIFIER": "${bundleId}"`;
  });
}

function repairGeneratedProjects(projectLocation, extensionDir) {
  if (!existsSync(projectLocation)) return;
  mkdirSync(projectLocation, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
  writeFileSync(join(projectLocation, "manifest.json"), `${JSON.stringify(safariManifest(manifest), null, 2)}\n`);
  const pending = [projectLocation];
  while (pending.length) {
    const dir = pending.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.name === "project.xcproj") {
        const source = readFileSync(path, "utf8");
        const repaired = pointProjectAtSafariManifest(repairProjectBundleId(source, BUNDLE_ID));
        if (repaired !== source) writeFileSync(path, repaired);
      }
    }
  }
}

export function convertForSafari({ extensionDir, projectLocation, runner = spawnSync }) {
  const result = runner("xcrun", converterArgs(extensionDir, projectLocation), { stdio: "inherit" });
  if (result?.error?.code === "ENOENT") throw new Error("找不到 xcrun。安装 Xcode 后再运行 npm run safari。");
  if (result?.status !== 0) throw new Error("Safari 工程没有生成。确认本机已安装 Xcode。");
  repairGeneratedProjects(projectLocation, extensionDir);
  return projectLocation;
}

function main() {
  const extensionDir = join(root, "extension");
  const projectLocation = join(root, "safari");
  convertForSafari({ extensionDir, projectLocation });
  const project = join(projectLocation, "会话导出", "会话导出.xcodeproj");
  const shown = existsSync(project) ? relative(root, project) : relative(root, projectLocation);
  console.log(`用 Xcode 打开 ${shown}，选择 My Mac 后运行。`);
}

const invoked = process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
if (invoked) {
  try {
    main();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
