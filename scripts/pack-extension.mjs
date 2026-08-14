#!/usr/bin/env node
/**
 * Pack packages/chrome/dist into dist-release/webmcp-bridge-chrome-v{version}.zip
 * for GitHub Releases / manual "Load unpacked" distribution.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chromeDist = join(root, "packages/chrome/dist");
const manifestPath = join(root, "packages/chrome/manifest.json");
const outDir = join(root, "dist-release");

if (!existsSync(join(chromeDist, "manifest.json"))) {
  console.error("packages/chrome/dist is missing. Run: pnpm --filter @webmcp-bridge/chrome build");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const version = manifest.version ?? "0.0.0";
const stage = join(outDir, `webmcp-bridge-chrome-v${version}`);
const zipPath = join(outDir, `webmcp-bridge-chrome-v${version}.zip`);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(chromeDist, stage, { recursive: true });

// Drop source maps from the distributable zip (smaller, less noisy)
for (const name of [
  "background.js.map",
  "content.js.map",
  "page-bridge.js.map",
]) {
  rmSync(join(stage, name), { force: true });
}
rmSync(join(stage, "popup/popup.js.map"), { force: true });
rmSync(join(stage, "offscreen/offscreen.js.map"), { force: true });

writeFileSync(
  join(stage, "INSTALL.txt"),
  [
    "WebMCP Bridge — Chrome extension",
    "",
    "1. Unzip this archive if needed.",
    "2. Open chrome://extensions",
    "3. Enable Developer mode",
    "4. Load unpacked → select THIS folder",
    "5. Pair with the local bridge token from ~/.webmcp-bridge/token",
    "   (or click Connect once one-click pairing ships)",
    "",
    `Version: ${version}`,
    "",
  ].join("\n"),
);

rmSync(zipPath, { force: true });
const zip = spawnSync(
  "zip",
  ["-r", zipPath, `webmcp-bridge-chrome-v${version}`],
  { cwd: outDir, stdio: "inherit" },
);

if (zip.status !== 0) {
  console.error("zip failed — is the zip CLI installed?");
  process.exit(zip.status ?? 1);
}

console.log(`Wrote ${zipPath}`);
