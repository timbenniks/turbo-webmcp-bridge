import * as esbuild from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

mkdirSync(dist, { recursive: true });
mkdirSync(join(dist, "popup"), { recursive: true });
mkdirSync(join(dist, "offscreen"), { recursive: true });
mkdirSync(join(dist, "icons"), { recursive: true });

cpSync(join(root, "manifest.json"), join(dist, "manifest.json"));
cpSync(join(root, "src/popup/popup.html"), join(dist, "popup/popup.html"));
cpSync(join(root, "src/popup/popup.css"), join(dist, "popup/popup.css"));
cpSync(
  join(root, "src/offscreen/offscreen.html"),
  join(dist, "offscreen/offscreen.html"),
);
cpSync(join(root, "icons"), join(dist, "icons"), { recursive: true });
// Keep source art in repo, not in the loadable extension bundle
try {
  const { unlinkSync } = await import("node:fs");
  unlinkSync(join(dist, "icons/icon-source.png"));
} catch {
  // optional
}

const shared = {
  bundle: true,
  format: "esm",
  target: ["chrome120"],
  sourcemap: true,
  logLevel: "info",
};

const entryPoints = [
  { in: join(root, "src/background.ts"), out: "background" },
  { in: join(root, "src/content.ts"), out: "content" },
  { in: join(root, "src/page-bridge.ts"), out: "page-bridge" },
  { in: join(root, "src/popup/popup.ts"), out: "popup/popup" },
  { in: join(root, "src/offscreen/offscreen.ts"), out: "offscreen/offscreen" },
];

async function build() {
  const ctx = await esbuild.context({
    ...shared,
    entryPoints,
    outdir: dist,
    outbase: join(root, "src"),
    entryNames: "[dir]/[name]",
  });

  if (watch) {
    await ctx.watch();
    console.log("[chrome] watching…");
  } else {
    await ctx.rebuild();
    await ctx.dispose();
    // Ensure manifest stays in sync
    const manifest = JSON.parse(
      readFileSync(join(root, "manifest.json"), "utf8"),
    );
    writeFileSync(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2));
    console.log("[chrome] build complete → dist/");
  }
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
