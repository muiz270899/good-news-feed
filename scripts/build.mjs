// Builds the static client into dist/client/ for Cloudflare Static
// Assets: index.html, _headers, content-hashed main JavaScript and CSS,
// stable no-cache aliases for pages opened before a deploy, the 22
// curated story photos at stable /assets/story-<id>.jpg paths, and the
// site identity files from public/ (share image, favicons, manifest).
// Wrangler bundles the Worker itself from worker/src/index.ts at
// dev/deploy time. No Muse / Hatch build tooling is involved.

import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const clientOut = join(dist, "client");
const assetsOut = join(clientOut, "assets");

await rm(dist, { recursive: true, force: true });
await mkdir(assetsOut, { recursive: true });

// Client bundle. The entry name carries esbuild's content hash, so a
// phone can never pair fresh HTML with a stale fixed-name bundle after
// a deploy. Curated story photos are copied below at stable
// /assets/story-<id>.jpg paths so the feed cards and the server-side
// share previews name exactly the same photo file.
const bundle = await build({
  entryPoints: [
    join(root, "client/src/main.tsx"),
    join(root, "client/src/vendor-entry.ts"),
  ],
  outdir: assetsOut,
  entryNames: "[name]-[hash]",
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
  metafile: true,
  logLevel: "info",
});

const mainOutput = Object.entries(bundle.metafile.outputs).find(
  ([, output]) => output.entryPoint?.endsWith("client/src/main.tsx"),
);
if (!mainOutput) {
  throw new Error("esbuild did not report the main client entry output");
}
const mainJsName = basename(mainOutput[0]);

// Design CSS: Tailwind v4 (preflight + any utilities) around the exact
// copied design rules in theme.css. Its file name also carries a
// content hash for the same stale-bundle reason as the JavaScript.
const themePath = join(root, "client/src/theme.css");
const themeCss = await readFile(themePath, "utf8");
const processed = await postcss([tailwindcss()]).process(themeCss, {
  from: themePath,
  to: join(assetsOut, "main.css"),
});
const cssHash = createHash("sha256")
  .update(processed.css)
  .digest("hex")
  .slice(0, 12)
  .toUpperCase();
const mainCssName = `main-${cssHash}.css`;
await writeFile(join(assetsOut, mainCssName), processed.css);

// Stable aliases contain exactly the current build. A page opened
// before this deploy (or the Worker's no-assets fallback shell) asks
// for these names; public/_headers keeps them no-cache so a reload
// receives current code instead of an old share implementation.
await cp(join(assetsOut, mainJsName), join(assetsOut, "main.js"));
await writeFile(join(assetsOut, "main.css"), processed.css);

const indexHtml = await readFile(join(root, "client/index.html"), "utf8");
if (
  !indexHtml.includes('href="/assets/main.css"') ||
  !indexHtml.includes('src="/assets/main.js"')
) {
  throw new Error("client/index.html no longer names the main assets to hash");
}
await writeFile(
  join(clientOut, "index.html"),
  indexHtml
    .replace('href="/assets/main.css"', `href="/assets/${mainCssName}"`)
    .replace('src="/assets/main.js"', `src="/assets/${mainJsName}"`),
);

const headers = await readFile(join(root, "public/_headers"), "utf8");
await writeFile(
  join(clientOut, "_headers"),
  `${headers.trimEnd()}\n\n/assets/${mainJsName}\n  Cache-Control: public, max-age=31536000, immutable\n\n/assets/${mainCssName}\n  Cache-Control: public, max-age=31536000, immutable\n`,
);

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

// Self-hosted Archivo and Caveat fonts (SIL Open Font License 1.1,
// licence texts copied beside them) at stable /fonts/ paths, so
// reading the page makes no request to Google Fonts.
await cp(join(root, "public", "fonts"), join(clientOut, "fonts"), {
  recursive: true,
});

// Curated story photos at their stable paths.
for (let id = 1; id <= 22; id += 1) {
  await cp(
    join(root, "client/src/assets", `story-${id}.jpg`),
    join(assetsOut, `story-${id}.jpg`),
  );
}

// Foto-cepat experiment assets: WebP quality-75 curated photos at
// exactly the same pixel dimensions plus tiny blurred placeholders,
// served only to links carrying ?eksperimen=foto-cepat. The main
// site keeps naming the original photos above.
await mkdir(join(assetsOut, "exp"), { recursive: true });
for (let id = 1; id <= 36; id += 1) {
  await cp(
    join(root, "client/src/assets/exp", `story-${id}.webp`),
    join(assetsOut, "exp", `story-${id}.webp`),
  );
  await cp(
    join(root, "client/src/assets/exp", `story-${id}-blur.webp`),
    join(assetsOut, "exp", `story-${id}-blur.webp`),
  );
}

// Static 1200x630 JPEG share previews at fresh, query-free paths.
// X kept showing a grey card for the relayed dynamic preview even
// after robots.txt allowed it, so share crawlers now get plain static
// files under /assets/, the same shape as the story photos that
// already worked. Feed-card photos above are unchanged.
await cp(
  join(root, "client/src/assets", "preview-home.jpg"),
  join(assetsOut, "preview-home.jpg"),
);
for (let id = 1; id <= 36; id += 1) {
  await cp(
    join(root, "client/src/assets", `preview-story-${id}.jpg`),
    join(assetsOut, `preview-story-${id}.jpg`),
  );
}

console.log(
  `Built dist/client/ for Cloudflare Static Assets (${mainJsName}, ${mainCssName})`,
);
