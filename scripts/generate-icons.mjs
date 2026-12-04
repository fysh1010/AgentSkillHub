import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "public", "app-icon.svg");
const output = join(root, "src-tauri", "icons");
const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");

// 三个桌面平台共用同一 SVG；保留 macOS 的 ICNS 与桌面 PNG/ICO。
execFileSync(process.execPath, [cli, "icon", source, "--output", output], {
  cwd: root,
  stdio: "inherit",
  windowsHide: true,
});

for (const unused of [
  "android",
  "ios",
  "StoreLogo.png",
  "Square30x30Logo.png",
  "Square44x44Logo.png",
  "Square71x71Logo.png",
  "Square89x89Logo.png",
  "Square107x107Logo.png",
  "Square142x142Logo.png",
  "Square150x150Logo.png",
  "Square284x284Logo.png",
  "Square310x310Logo.png",
]) {
  rmSync(join(output, unused), { recursive: true, force: true });
}
