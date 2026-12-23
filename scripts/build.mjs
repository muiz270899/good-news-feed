// Builds the static client into dist/client/ for Cloudflare Static
// Assets: index.html, _headers, assets/main.js, assets/main.css, and
// the 22 curated story photos (hashed names). Wrangler bundles the
// Worker itself from worker/src/index.ts at dev/deploy time.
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

// Client bundle. Story photos are emitted as hashed files under
// /assets/ and imported by URL, exactly like the Muse version.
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

console.log("Built dist/client/ for Cloudflare Static Assets");
