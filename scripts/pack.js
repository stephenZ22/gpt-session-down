import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function packExtension({ extensionDir, outFile }) {
  mkdirSync(dirname(outFile), { recursive: true });
  rmSync(outFile, { force: true });
  const result = spawnSync(
    "zip",
    ["-r", "-X", "-q", outFile, ".", "-x", "*.DS_Store", "-x", "*/.DS_Store", "-x", "__MACOSX/*", "-x", "*/__MACOSX/*"],
    { cwd: extensionDir },
  );
  if (result.error) throw new Error("找不到 zip 命令。");
  if (result.status !== 0) {
    const detail = result.stderr?.toString().trim() || `zip 退出码 ${result.status}`;
    throw new Error(detail);
  }
  return { outFile, bytes: statSync(outFile).size };
}

function packRepo() {
  const extensionDir = join(root, "extension");
  const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
  const version = String(manifest.version || "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`版本号不能放进文件名：${version}`);
  const outFile = join(root, "dist", `gpt-session-down-${version}.zip`);
  const packed = packExtension({ extensionDir, outFile });
  console.log(`${relative(root, packed.outFile)}（${packed.bytes} 字节）`);
}

const invoked = process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
if (invoked) {
  try {
    packRepo();
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
