// Real Wrangler local test: `wrangler d1 migrations apply --local`
// plus `wrangler dev --local --test-scheduled` against a temporary
// local D1 persistence directory. Nothing is published and no
// Cloudflare account is used; the directory is deleted afterwards.
//
// Workers AI has no local simulation, so creating a post here must be
// rejected visibly (fail-closed) — the full create flow with a stub
// Workers AI is proven by scripts/test-local.mjs. This test seeds rows
// directly in the local D1 to prove, in the real runtime:
//   - Static Assets serves the site and story photos with _headers;
//   - visitor B sees A's seeded post/reel, likes, comments, cannot
//     delete; A deletes and B no longer sees the post or its photo;
//   - the Cron scheduled handler (via /__scheduled) deletes the
//     expired reel and legacy lists with photo/likes/comments while a
//     permanent feed post survives;
//   - dynamic answers and photos carry Cache-Control: no-store.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = join(root, "node_modules/.bin/wrangler");
let checks = 0;
function assert(condition, label) {
  checks += 1;
  if (!condition) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${checks} - ${label}`);
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const tmp = await mkdtemp(join(tmpdir(), "good-news-feed-wrangler-test-"));
const persistTo = join(tmp, "state");

function d1Execute(sql) {
  const result = spawnSync(
    wrangler,
    [
      "d1", "execute", "good-news-feed",
      "--local", "--persist-to", persistTo,
      "--command", sql, "--json", "-y",
    ],
    { cwd: root, encoding: "utf8", timeout: 120_000 },
  );
  if (result.status !== 0) {
    throw new Error(`wrangler d1 execute failed:\n${result.stdout}\n${result.stderr}`);
  }
  return JSON.parse(result.stdout);
}
function d1Count(table) {
  const [first] = d1Execute(`SELECT COUNT(*) AS n FROM ${table}`);
  return first.results[0].n;
}

const tokenA = `${randomUUID()}-${randomUUID()}`;
const tokenB = `${randomUUID()}-${randomUUID()}`;
const authorKeyA = `guest:${createHash("sha256").update(tokenA).digest("hex")}`;
const jpegHex = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  "base64",
).toString("hex");

const GOOD_TEXT =
  "Volunteers in the village planted two thousand mangrove seedlings along " +
  "the river bank on Saturday, and the local school announced that every " +
  "seedling will be cared for by students through the rainy season. The " +
  "district office said the new green belt already protects homes from " +
  "flooding and gives young fish a safe place to grow. Families celebrated " +
  "with a shared meal and promised to return every month to tend the trees.";
const source = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><title>Mangroves planted</title></head>` +
      `<body><article><h1>Mangroves planted</h1><p>${GOOD_TEXT}</p></article></body></html>`,
  );
});
await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
const sourceBase = `http://127.0.0.1:${source.address().port}`;

let dev;
try {
  const migrate = spawnSync(
    wrangler,
    [
      "d1", "migrations", "apply", "good-news-feed",
      "--local", "--persist-to", persistTo, "-y",
    ],
    { cwd: root, encoding: "utf8", timeout: 180_000 },
  );
  assert(migrate.status === 0, "wrangler applies D1 migrations locally");

  // Seed one deletable post, one permanent post, and one live reel,
  // all authored by visitor A, directly in the local D1.
  const now = Date.now();
  d1Execute(
    `INSERT INTO photos (id, mime_type, bytes, created_at) VALUES
       ('photo-post', 'image/jpeg', X'${jpegHex}', ${now}),
       ('photo-permanent', 'image/jpeg', X'${jpegHex}', ${now}),
       ('photo-reel', 'image/jpeg', X'${jpegHex}', ${now});
     INSERT INTO posts (title, body, place, country_code, country_key, country_en, country_id, region, source_url, photo_id, author_name, author_key, created_at)
       VALUES ('Uji postingan Wrangler', 'Isi uji.', 'Bogor, Indonesia', 'ID', 'indonesia', 'Indonesia', 'Indonesia', 'id', '${sourceBase}/good-news', 'photo-post', NULL, '${authorKeyA}', ${now});
     INSERT INTO posts (title, body, place, country_code, country_key, country_en, country_id, region, source_url, photo_id, author_name, author_key, created_at)
       VALUES ('Uji postingan permanen Wrangler', 'Isi uji.', 'Bogor, Indonesia', 'ID', 'indonesia', 'Indonesia', 'Indonesia', 'id', '${sourceBase}/good-news', 'photo-permanent', NULL, '${authorKeyA}', ${now});
     INSERT INTO reels (title, body, place, country_code, country_key, country_en, country_id, region, source_url, photo_id, author_name, author_key, created_at, expires_at)
       VALUES ('Uji reels Wrangler', 'Isi uji.', 'Bogor, Indonesia', 'ID', 'indonesia', 'Indonesia', 'Indonesia', 'id', '${sourceBase}/good-news', 'photo-reel', NULL, '${authorKeyA}', ${now}, ${now + 86_400_000});`,
  );

  const port = await freePort();
  const inspectorPort = await freePort();
  dev = spawn(
    wrangler,
    [
      "dev", "--local",
      "--persist-to", persistTo,
      "--port", String(port),
      "--ip", "127.0.0.1",
      "--inspector-port", String(inspectorPort),
      "--test-scheduled",
      "--show-interactive-dev-session=false",
      "--var", "CHECKER_ALLOW_PRIVATE_SOURCE_HOSTS:true",
      // The production legacy-list end time in wrangler.jsonc is in
      // the past, so a fresh database correctly seeds nothing. This
      // local test proves the seed-then-expire mechanism itself, so
      // it pins its own future end time instead of resurrecting the
      // production lists or depending on the calendar date.
      "--var", "SEED_LEGACY_REELS:true",
      "--var",
      `LEGACY_REELS_EXPIRES_AT:${new Date(Date.now() + 86_400_000).toISOString()}`,
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  let devLogs = "";
  dev.stdout.on("data", (d) => (devLogs += d));
  dev.stderr.on("data", (d) => (devLogs += d));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const health = await fetch(`${base}/api/health`);
      if (health.ok) {
        up = true;
        break;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!up) throw new Error(`wrangler dev did not start\n${devLogs}`);
  assert(true, "wrangler dev --local serves the Worker");

  async function api(name, args) {
    const response = await fetch(`${base}/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      json: await response.json(),
    };
  }

  const home = await fetch(`${base}/`);
  const homeHtml = await home.text();
  assert(home.ok && homeHtml.includes("Good News Feed"), "home page serves from Static Assets");
  assert(
    home.headers.get("cache-control") === "no-store",
    "home HTML is no-store so phones receive current hashed asset names",
  );
  assert(
    home.headers.get("content-type") === "text/html; charset=utf-8" &&
      home.headers.get("content-disposition") === null,
    "home navigation is an HTML page, never an unnamed download",
  );
  assert(
    homeHtml.includes('property="og:image"') &&
      homeHtml.includes("/assets/preview-home.jpg") &&
      homeHtml.includes('property="og:image:type" content="image/jpeg"') &&
      homeHtml.includes('name="twitter:card" content="summary_large_image"') &&
      homeHtml.includes('rel="canonical"') &&
      homeHtml.includes('href="/favicon.svg"') &&
      !homeHtml.includes('href="data:,"'),
    "home head carries share preview, canonical, and real favicons",
  );
  const ogImage = await fetch(`${base}/assets/preview-home.jpg`, {
    headers: { "user-agent": "Twitterbot/1.0" },
  });
  assert(
    ogImage.ok &&
      ogImage.headers.get("content-type") === "image/jpeg" &&
      (await ogImage.arrayBuffer()).byteLength > 10_000,
    "1200x630 home share preview serves as static JPEG",
  );
  const faviconSvg = await fetch(`${base}/favicon.svg`);
  assert(
    faviconSvg.ok &&
      (faviconSvg.headers.get("content-type") ?? "").includes("image/svg+xml"),
    "favicon.svg serves",
  );
  const faviconIco = await fetch(`${base}/favicon.ico`);
  assert(faviconIco.ok, "favicon.ico serves");
  const appleIcon = await fetch(`${base}/apple-touch-icon.png`);
  assert(
    appleIcon.ok && appleIcon.headers.get("content-type") === "image/png",
    "apple touch icon serves",
  );
  const manifestResponse = await fetch(`${base}/site.webmanifest`);
  const manifest = await manifestResponse.json();
  assert(
    manifest.name === "Good News Feed" &&
      manifestResponse.headers.get("content-type") ===
        "application/manifest+json" &&
      manifestResponse.headers.get("content-disposition") === null,
    "web manifest names the site and serves as manifest JSON, not a download",
  );
  const mainCssPath = homeHtml.match(/href="(\/assets\/main-[^"]+\.css)"/)?.[1];
  const mainJsPath = homeHtml.match(/src="(\/assets\/main-[^"]+\.js)"/)?.[1];
  assert(
    Boolean(mainCssPath && mainJsPath) &&
      !homeHtml.includes('href="/assets/main.css"') &&
      !homeHtml.includes('src="/assets/main.js"'),
    "home HTML names content-hashed main CSS and JavaScript, not fixed names",
  );
  const mainJs = await fetch(`${base}${mainJsPath}`);
  const mainJsText = await mainJs.text();
  assert(
    mainJs.ok &&
      mainJsText.length > 100_000 &&
      mainJs.headers.get("content-type") ===
        "text/javascript; charset=utf-8" &&
      mainJs.headers.get("content-disposition") === null &&
      (mainJs.headers.get("cache-control") ?? "").includes("immutable"),
    "content-hashed client bundle serves as JavaScript with immutable caching",
  );
  const mainCss = await fetch(`${base}${mainCssPath}`);
  assert(
    mainCss.ok &&
      (await mainCss.text()).length > 10_000 &&
      mainCss.headers.get("content-type") === "text/css; charset=utf-8" &&
      mainCss.headers.get("content-disposition") === null &&
      (mainCss.headers.get("cache-control") ?? "").includes("immutable"),
    "content-hashed main CSS serves as CSS with immutable caching",
  );
  const mainJsAlias = await fetch(`${base}/assets/main.js`);
  assert(
    mainJsAlias.ok &&
      (await mainJsAlias.text()) === mainJsText &&
      mainJsAlias.headers.get("content-type") ===
        "text/javascript; charset=utf-8" &&
      mainJsAlias.headers.get("content-disposition") === null &&
      mainJsAlias.headers.get("cache-control") === "no-cache",
    "stable main.js alias contains the current bundle, serves as JavaScript, and stays no-cache",
  );
  const mainCssAlias = await fetch(`${base}/assets/main.css`);
  assert(
    mainCssAlias.ok &&
      mainCssAlias.headers.get("content-type") ===
        "text/css; charset=utf-8" &&
      mainCssAlias.headers.get("content-disposition") === null &&
      mainCssAlias.headers.get("cache-control") === "no-cache",
    "stable main.css alias serves as CSS and stays no-cache",
  );
  assert(
    mainJsText.includes("/story/curated-") && mainJsText.includes("/story/post-"),
    "client bundle builds unique story addresses for sharing",
  );
  const storyPhoto = await fetch(`${base}/assets/story-1.jpg`);
  assert(
    storyPhoto.ok && storyPhoto.headers.get("content-type") === "image/jpeg",
    "curated story photo serves",
  );
  assert(
    (storyPhoto.headers.get("cache-control") ?? "").includes("max-age=86400"),
    "_headers gives stable story photos one-day caching",
  );

  // Unique story addresses, robots, sitemap, and honest 404s in the
  // real runtime.
  const curatedPage = await fetch(`${base}/story/curated-1`);
  const curatedHtml = await curatedPage.text();
  assert(
    curatedPage.ok &&
      curatedHtml.includes("Hundreds release rescued animals back to the mangroves") &&
      curatedHtml.includes("/assets/preview-story-1.jpg") &&
      curatedHtml.includes("/story/curated-1"),
    "curated story address serves its own preview head",
  );
  assert(
    curatedHtml.includes(`href="${mainCssPath}"`) &&
      curatedHtml.includes(`src="${mainJsPath}"`),
    "story HTML uses the same content-hashed assets as the home page",
  );
  for (const [id, imagePath, type, width, height] of Array.from(
    { length: 36 },
    (_, index) => [
      index + 1,
      `/assets/preview-story-${index + 1}.jpg`,
      "image/jpeg",
      1200,
      630,
    ],
  )) {
    const previewHtml = await (await fetch(`${base}/story/curated-${id}`)).text();
    const decode = (value) =>
      value
        ?.replaceAll("&#39;", "'")
        .replaceAll("&quot;", '"')
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
    const twitterTitle = decode(
      previewHtml.match(/name="twitter:title" content="([^"]*)"/)?.[1],
    );
    const twitterDescription = decode(
      previewHtml.match(/name="twitter:description" content="([^"]*)"/)?.[1],
    );
    assert(
      twitterTitle &&
        [...twitterTitle].length <= 70 &&
        twitterDescription &&
        [...twitterDescription].length <= 200,
      `curated-${id} twitter title/description stay within 70/200 characters`,
    );
    const previewImage = await fetch(`${base}${imagePath}`, {
      method: "HEAD",
      headers: { "user-agent": "Twitterbot/1.0" },
    });
    assert(
      previewImage.ok &&
        previewImage.headers.get("content-type") === "image/jpeg",
      `curated-${id} static preview image answers HEAD as image/jpeg`,
    );
    assert(
      previewHtml.includes(`property="og:image" content="${base}${imagePath}"`) &&
        previewHtml.includes(
          `property="og:image:secure_url" content="${base}${imagePath}"`,
        ) &&
        previewHtml.includes(`property="og:image:type" content="${type}"`) &&
        previewHtml.includes(`property="og:image:width" content="${width}"`) &&
        previewHtml.includes(`property="og:image:height" content="${height}"`) &&
        previewHtml.includes(`name="twitter:image" content="${base}${imagePath}"`),
      `curated-${id} serves exact share image metadata in the real runtime`,
    );
  }
  const robots = await fetch(`${base}/robots.txt`);
  const robotsText = await robots.text();
  assert(
    robots.ok &&
      robotsText.includes("Allow: /curated-photo/") &&
      robotsText.includes("Allow: /post-photo/") &&
      robotsText.includes("Disallow: /api/") &&
      robotsText.includes("Disallow: /photos/") &&
      !robotsText.includes("Disallow: /curated-photo/") &&
      !robotsText.includes("Disallow: /post-photo/") &&
      robotsText.includes("/sitemap.xml"),
    "robots.txt serves real rules",
  );
  const sitemap = await fetch(`${base}/sitemap.xml`);
  const sitemapText = await sitemap.text();
  assert(
    sitemap.ok &&
      (sitemapText.match(/\/story\/curated-/g) ?? []).length === 36,
    "sitemap lists all 36 curated story addresses",
  );
  const missingPage = await fetch(`${base}/alamat-tidak-ada`);
  assert(
    missingPage.status === 404 &&
      (await missingPage.text()).includes("This story is not here"),
    "unknown address answers a real 404 page",
  );

  const feedB = await api("listFeed", { token: tokenB });
  assert(feedB.cacheControl === "no-store", "API answers carry Cache-Control no-store");
  const seenByB = feedB.json.posts.find((p) => p.title === "Uji postingan Wrangler");
  assert(Boolean(seenByB), "visitor B sees A's post from the shared local D1");
  assert(seenByB.canDelete === false, "visitor B gets no delete right on A's post");
  const postPage = await fetch(`${base}/story/post-${seenByB.id}`);
  const postHtml = await postPage.text();
  assert(
    postPage.ok &&
      postHtml.includes("Uji postingan Wrangler") &&
      postHtml.includes("/post-photo/photo-post") &&
      postHtml.includes(`/story/post-${seenByB.id}`),
    "visitor post address serves its own preview head and photo",
  );
  const sitemapWithPosts = await (await fetch(`${base}/sitemap.xml`)).text();
  assert(
    sitemapWithPosts.includes(`/story/post-${seenByB.id}`),
    "sitemap lists the live visitor post",
  );
  const photoResponse = await fetch(`${base}${seenByB.photoUrl}`);
  assert(photoResponse.ok, "visitor photo serves to visitor B");
  assert(
    Buffer.from(await photoResponse.arrayBuffer()).equals(
      Buffer.from(jpegHex, "hex"),
    ),
    "visitor photo bytes are the exact stored JPEG, not stringified bytes",
  );
  assert(
    photoResponse.headers.get("cache-control") === "no-store",
    "visitor photo carries Cache-Control no-store",
  );

  const like = await api("toggleLike", {
    token: tokenB,
    storyKey: `post:${seenByB.id}`,
  });
  assert(like.json.liked === true && like.json.count === 1, "visitor B likes the post");
  const comment = await api("addComment", {
    token: tokenB,
    storyKey: `post:${seenByB.id}`,
    body: "Komentar uji Wrangler dari pengunjung kedua.",
  });
  assert(comment.status === 200, "visitor B comments");
  const forbiddenDelete = await api("deletePost", { token: tokenB, id: seenByB.id });
  assert(forbiddenDelete.status === 400, "visitor B cannot delete A's post");

  // Workers AI has no local simulation: creation must fail closed.
  const createAttempt = await api("createPost", {
    token: tokenA,
    title: "Uji buat lokal",
    body: "Isi uji.",
    place: "Bogor, Indonesia",
    countryCode: "ID",
    countryKey: "indonesia",
    countryEn: "Indonesia",
    countryId: "Indonesia",
    region: "id",
    sourceUrl: `${sourceBase}/good-news`,
    photoMatch: {
      sessionId: "00000000-0000-4000-8000-000000000000",
      candidateIndex: 0,
      score: 0.999,
    },
  });
  assert(
    createAttempt.status === 400 &&
      createAttempt.json.error.includes("Bot pemeriksa"),
    "without local Workers AI, creation is rejected visibly (fail-closed)",
  );

  // Creator deletes; B no longer sees the post or its photo.
  const deleted = await api("deletePost", { token: tokenA, id: seenByB.id });
  assert(deleted.status === 200, "creator A deletes the post");
  const feedBAfterDelete = await api("listFeed", { token: tokenB });
  assert(
    !feedBAfterDelete.json.posts.some((p) => p.id === seenByB.id),
    "visitor B no longer sees the deleted post",
  );
  const gonePhoto = await fetch(`${base}${seenByB.photoUrl}`);
  assert(gonePhoto.status === 404, "deleted post photo is gone for everyone");
  const goneStory = await fetch(`${base}/story/post-${seenByB.id}`);
  const goneStoryHtml = await goneStory.text();
  assert(
    goneStory.status === 404 && !goneStoryHtml.includes("Uji postingan Wrangler"),
    "deleted post address answers 404 without its old title",
  );
  const sitemapAfterDelete = await (await fetch(`${base}/sitemap.xml`)).text();
  assert(
    !sitemapAfterDelete.includes(`/story/post-${seenByB.id}`),
    "sitemap drops the deleted visitor post",
  );

  // Reel: B sees, likes, comments; then expiry + Cron purge.
  const reelsB = await api("listReels", { token: tokenB });
  const seenReel = reelsB.json.reels.find((r) => r.title === "Uji reels Wrangler");
  assert(Boolean(seenReel), "visitor B sees A's reel");
  assert(
    reelsB.json.legacyCountries.map((c) => c.countryKey).sort().join(",") ===
      "bhutan,indonesia",
    "legacy Indonesia and Bhutan reel lists are seeded once",
  );
  await api("toggleReelLike", { token: tokenB, reelId: seenReel.id });
  await api("addReelComment", {
    token: tokenB,
    reelId: seenReel.id,
    body: "Komentar reels uji Wrangler.",
  });
  await api("addLegacyReelComment", {
    token: tokenB,
    countryKey: "indonesia",
    storyKey: "curated:1",
    body: "Komentar reels lama uji Wrangler.",
  });

  d1Execute(
    `UPDATE reels SET expires_at = ${Date.now() - 1000};
     UPDATE reel_legacy_countries SET expires_at = ${Date.now() - 1000};`,
  );
  const scheduled = await fetch(`${base}/__scheduled?cron=*+*+*+*+*`);
  assert(scheduled.ok, "Cron scheduled handler runs via /__scheduled");
  await new Promise((resolve) => setTimeout(resolve, 500));

  const reelsAfter = await api("listReels", { token: tokenB });
  assert(
    !reelsAfter.json.reels.some((r) => r.id === seenReel.id),
    "visitor B no longer sees the expired reel after cron purge",
  );
  assert(reelsAfter.json.legacyCountries.length === 0, "legacy reel lists are gone");
  const goneReelPhoto = await fetch(`${base}${seenReel.photoUrl}`);
  assert(goneReelPhoto.status === 404, "expired reel photo is deleted");
  assert(
    d1Count("reels") === 0 &&
      d1Count("reel_likes") === 0 &&
      d1Count("reel_comments") === 0 &&
      d1Count("reel_legacy_comments") === 0,
    "expired reel and legacy rows, likes, and comments are deleted from D1",
  );
  const feedAfterPurge = await api("listFeed", { token: tokenB });
  assert(
    feedAfterPurge.json.posts.some(
      (p) => p.title === "Uji postingan permanen Wrangler",
    ),
    "permanent feed post survives the cron purge",
  );
  assert(d1Count("photos") === 1, "only the permanent post photo remains in D1");

  console.log(`\nWRANGLER LOCAL TEST PASSED (${checks} checks)`);
} finally {
  dev?.kill("SIGTERM");
  source.close();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  dev?.kill("SIGKILL");
  await rm(tmp, { recursive: true, force: true });
}
