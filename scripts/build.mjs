// Builds the static client into dist/client/ for Cloudflare Static
// Assets: index.html, _headers, assets/main.js, assets/main.css, the
// 22 curated story photos at stable /assets/story-<id>.jpg paths, and
// the site identity files from public/ (share image, favicons,
// manifest). Wrangler bundles the Worker itself from
// worker/src/index.ts at dev/deploy time.
// No Muse / Hatch build tooling is involved.

import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const clientOut = join(dist, "client");
const assetsOut = join(clientOut, "assets");

await rm(dist, { recursive: true, force: true });
await mkdir(assetsOut, { recursive: true });

// Client bundle. Curated story photos are copied below at stable
// /assets/story-<id>.jpg paths so the feed cards and the server-side
// share previews name exactly the same photo file.
await build({
  entryPoints: [
    join(root, "client/src/main.tsx"),
    join(root, "client/src/vendor-entry.ts"),
  ],
  outdir: assetsOut,
  entryNames: "[name]",
  chunkNames: "chunk-[hash]",
  splitting: true,
  bundle: true,
  minify: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  jsx: "automatic",
  loader: { ".jpg": "file", ".png": "file", ".webp": "file" },
  assetNames: "[name]-[hash]",
  publicPath: "/assets/",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "info",
});

// Design CSS: Tailwind v4 (preflight + any utilities) around the exact
// copied design rules in theme.css.
const themePath = join(root, "client/src/theme.css");
const themeCss = await readFile(themePath, "utf8");
const processed = await postcss([tailwindcss()]).process(themeCss, {
  from: themePath,
  to: join(assetsOut, "main.css"),
});
await writeFile(join(assetsOut, "main.css"), processed.css);

await cp(join(root, "client/index.html"), join(clientOut, "index.html"));
await cp(join(root, "public/_headers"), join(clientOut, "_headers"));

// Site identity: share image, favicons, and manifest.
for (const name of [
  "og-image.png",
  "favicon.svg",
  "favicon-32.png",
  "favicon.ico",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "site.webmanifest",
]) {
  await cp(join(root, "public", name), join(clientOut, name));
}

// Curated story photos at their stable paths.
for (let id = 1; id <= 22; id += 1) {
  await cp(
    join(root, "client/src/assets", `story-${id}.jpg`),
    join(assetsOut, `story-${id}.jpg`),
  );
}

console.log("Built dist/client/ for Cloudflare Static Assets");
