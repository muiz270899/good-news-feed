// Local test of the Cloudflare Worker code with a local D1 substitute
// (node:sqlite behind the D1 prepare/bind/all/run/batch surface), a
// stub source site, and a stub Workers AI binding. No Cloudflare
// account, no real model, nothing published.
//
// It proves the one-shared-database behaviour end to end:
//   1. Visitor A creates a permanent home-feed post (checker bot reads
//      only the source link, Workers AI stub allows it).
//   2. Visitor B sees it, likes, comments, and cannot delete it.
//   3. A deletes it; B no longer sees it and its photo is gone.
//   4. A reel is visible to B only in reels, expires exactly 24 hours
//      after creation, and the scheduled (Cron) handler deletes the
//      expired reel with its photo, likes, and comments while a
//      permanent feed post survives.
//   5. Legacy Indonesia/Bhutan lists expire the same way.
//   6. Bad-news source, unavailable Workers AI, and an unclear verdict
//      are all rejected visibly; nothing is stored.
//   7. Without Workers AI, creation is refused visibly while reading
//      still works. Dynamic answers and photos carry no-store.
// All test data lives in a temporary database and is removed afterwards.

import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
function assert(condition, label) {
  checks += 1;
  if (!condition) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${checks} - ${label}`);
}

// --- Local D1 substitute -------------------------------------------------
function toSqliteParam(value) {
  return value instanceof ArrayBuffer ? new Uint8Array(value) : value;
}
function fromSqliteRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    // Real D1 returns BLOB columns as a plain array of byte numbers.
    out[key] = value instanceof Uint8Array ? Array.from(value) : value;
  }
  return out;
}
class LocalD1 {
  constructor(path, migrationSql) {
    this.db = new DatabaseSync(path);
    this.db.exec(migrationSql);
  }
  prepare(sql) {
    const db = this.db;
    let params = [];
    const statement = {
      bind(...values) {
        params = values;
        return statement;
      },
      async all() {
        const rows = db.prepare(sql).all(...params.map(toSqliteParam));
        return { results: rows.map(fromSqliteRow), success: true, meta: {} };
      },
      async run() {
        const info = db.prepare(sql).run(...params.map(toSqliteParam));
        return { success: true, meta: { changes: Number(info.changes) } };
      },
    };
    return statement;
  }
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  count(sql, params = []) {
    return this.db.prepare(sql).get(...params).n;
  }
  exec(sql, params = []) {
    this.db.prepare(sql).run(...params);
  }
  close() {
    this.db.close();
  }
}

// --- Stub source site + stub Workers AI ----------------------------------
const GOOD_TEXT =
  "Volunteers in the village planted two thousand mangrove seedlings along " +
  "the river bank on Saturday, and the local school announced that every " +
  "seedling will be cared for by students through the rainy season. The " +
  "district office said the new green belt already protects homes from " +
  "flooding and gives young fish a safe place to grow. Families celebrated " +
  "with a shared meal and promised to return every month to tend the trees.";
const BAD_TEXT =
  "BADNEWSMARKER A terrible flood destroyed homes across the district last " +
  "night, officials confirmed, leaving hundreds of families without shelter, " +
  "clean water, or electricity. Rescue teams said the damage is severe and " +
  "the river is still rising, with more heavy rain expected through the " +
  "week and roads cut off in every direction from the town centre.";

let aiMode = "normal"; // normal | throw | unclear
const stubAi = {
  async run(model, inputs) {
    if (aiMode === "throw") throw new Error("stub Workers AI unavailable");
    if (aiMode === "unclear") return { response: "I am not sure about this." };
    const prompt = inputs.messages?.[0]?.content ?? "";
    const reject = prompt.includes("BADNEWSMARKER");
    return {
      response: JSON.stringify(
        reject
          ? { verdict: "reject", category: "not_good_news" }
          : { verdict: "allow", category: "none" },
      ),
    };
  },
};

const PHOTO = {
  dataBase64:
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  mimeType: "image/jpeg",
};

function contentArgs(token, title, sourceUrl, photo = PHOTO) {
  return {
    token,
    title,
    body: "Isi uji kabar baik dari pengujian lokal.",
    place: "Bogor, Indonesia",
    countryCode: "ID",
    countryKey: "indonesia",
    countryEn: "Indonesia",
    countryId: "Indonesia",
    region: "id",
    sourceUrl,
    photo,
  };
}

const tmp = await mkdtemp(join(tmpdir(), "good-news-feed-cf-test-"));
const source = createServer((req, res) => {
  const bad = (req.url ?? "").includes("bad");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><title>${bad ? "Flood disaster" : "Mangroves planted"}</title></head>` +
      `<body><article><h1>${bad ? "Flood disaster" : "Mangroves planted"}</h1>` +
      `<p>${bad ? BAD_TEXT : GOOD_TEXT}</p></article></body></html>`,
  );
});
await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
const sourceBase = `http://127.0.0.1:${source.address().port}`;

let d1;
let d1NoAi;
try {
  // Bundle the real Worker entry exactly as Wrangler would.
  const bundlePath = join(tmp, "worker.mjs");
  await build({
    entryPoints: [join(root, "worker/src/index.ts")],
    outfile: bundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { createWorker } = await import(pathToFileURL(bundlePath).href);
  const migrationSql = await readFile(
    join(root, "migrations/0001_initial.sql"),
    "utf8",
  );

  const ownerToken = `owner-test-${randomUUID()}-${randomUUID()}`;
  d1 = new LocalD1(join(tmp, "test.db"), migrationSql);
  const env = {
    DB: d1,
    AI: stubAi,
    CHECKER_MODEL: "stub-model",
    CHECKER_ALLOW_PRIVATE_SOURCE_HOSTS: "true",
    OWNER_TOKEN: ownerToken,
    OWNER_NAME: "Pemilik Uji",
    PURGE_SECRET: "purge-test-secret",
  };
  const worker = createWorker();
  const base = "http://localhost";
  async function api(name, args, headers = {}) {
    const response = await worker.fetch(
      new Request(`${base}/api/${name}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(args),
      }),
      env,
    );
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
      json: await response.json(),
    };
  }
  async function runCron() {
    let pending;
    await worker.scheduled({}, env, {
      waitUntil(promise) {
        pending = promise;
      },
    });
    await pending;
  }

  const health = await worker.fetch(new Request(`${base}/api/health`), env);
  const healthJson = await health.json();
  assert(
    healthJson.ok && healthJson.database === "d1" && healthJson.checkerConfigured,
    "health reports D1 and Workers AI checker configured",
  );
  assert(
    health.headers.get("cache-control") === "no-store",
    "dynamic answers carry Cache-Control no-store",
  );

  const tokenA = `${randomUUID()}-${randomUUID()}`;
  const tokenB = `${randomUUID()}-${randomUUID()}`;

  const emptyFeed = await api("listFeed", { token: tokenB });
  assert(emptyFeed.json.posts.length === 0, "visitor B starts with no visitor posts");
  const initialReels = await api("listReels", { token: tokenB });
  assert(
    initialReels.json.legacyCountries.map((c) => c.countryKey).sort().join(",") ===
      "bhutan,indonesia",
    "legacy Indonesia and Bhutan reel lists are seeded once",
  );

  // 1-2. A creates a permanent feed post; B sees, likes, comments.
  const created = await api(
    "createPost",
    contentArgs(tokenA, "Uji postingan bersama", `${sourceBase}/good-news`),
  );
  assert(created.status === 200 && created.json.id > 0, "visitor A creates a feed post");
  const postId = created.json.id;
  const feedB = await api("listFeed", { token: tokenB });
  const seenByB = feedB.json.posts.find((p) => p.id === postId);
  assert(Boolean(seenByB), "visitor B sees A's post in the shared feed");
  assert(seenByB.canDelete === false, "visitor B gets no delete right on A's post");
  const feedA = await api("listFeed", { token: tokenA });
  assert(
    feedA.json.posts.find((p) => p.id === postId)?.canDelete === true,
    "creator A can delete the post",
  );
  const photoResponse = await worker.fetch(
    new Request(`${base}${seenByB.photoUrl}`),
    env,
  );
  assert(photoResponse.ok, "visitor photo serves to visitor B from D1");
  assert(
    Buffer.from(await photoResponse.arrayBuffer()).equals(
      Buffer.from(PHOTO.dataBase64, "base64"),
    ),
    "visitor photo bytes are the exact uploaded JPEG, not stringified bytes",
  );
  assert(
    photoResponse.headers.get("cache-control") === "no-store",
    "visitor photo carries Cache-Control no-store",
  );

  const like = await api("toggleLike", { token: tokenB, storyKey: `post:${postId}` });
  assert(like.json.liked === true && like.json.count === 1, "visitor B likes the post");
  const comment = await api("addComment", {
    token: tokenB,
    storyKey: `post:${postId}`,
    body: "Komentar uji dari pengunjung kedua.",
  });
  assert(comment.status === 200, "visitor B comments");
  const feedAAfter = await api("listFeed", { token: tokenA });
  assert(feedAAfter.json.likeCounts[`post:${postId}`] === 1, "A sees B's like count");
  assert(
    feedAAfter.json.comments.some((c) => c.id === comment.json.id),
    "A sees B's comment",
  );

  const forbiddenDelete = await api("deletePost", { token: tokenB, id: postId });
  assert(forbiddenDelete.status === 400, "visitor B cannot delete A's post");

  const ownerDelete = await api("deleteComment", {
    token: ownerToken,
    id: comment.json.id,
  });
  assert(ownerDelete.status === 200, "feed owner can delete a comment");

  // Checker bot: bad source, unavailable AI, unclear verdict.
  const rejected = await api(
    "createPost",
    contentArgs(tokenA, "Uji sumber buruk", `${sourceBase}/bad-news`),
  );
  assert(
    rejected.status === 400 && rejected.json.error.includes("Bot pemeriksa menolak"),
    "checker bot rejects a bad-news source visibly",
  );
  aiMode = "throw";
  const aiDown = await api(
    "createPost",
    contentArgs(tokenA, "Uji AI mati", `${sourceBase}/good-news`),
  );
  assert(
    aiDown.status === 400 && aiDown.json.error.includes("tidak dapat menilai"),
    "unavailable Workers AI rejects visibly, never silently passes",
  );
  aiMode = "unclear";
  const aiUnclear = await api(
    "createPost",
    contentArgs(tokenA, "Uji AI ragu", `${sourceBase}/good-news`),
  );
  assert(
    aiUnclear.status === 400 && aiUnclear.json.error.includes("tidak dapat menilai"),
    "unclear Workers AI verdict rejects visibly",
  );
  aiMode = "normal";
  const feedAfterRejects = await api("listFeed", { token: tokenB });
  assert(
    feedAfterRejects.json.posts.length === 1,
    "rejected creations stored nothing",
  );

  // Oversized photo stays out of D1 (row limit protection).
  const bigPhoto = {
    dataBase64: Buffer.alloc(1_550_000, 7).toString("base64"),
    mimeType: "image/jpeg",
  };
  const tooBig = await api(
    "createPost",
    contentArgs(tokenA, "Uji foto besar", `${sourceBase}/good-news`, bigPhoto),
  );
  assert(
    tooBig.status === 400 && tooBig.json.error.includes("Foto terlalu besar"),
    "photo above the D1-safe cap is refused",
  );

  // 3. A deletes; B no longer sees it; photo gone.
  const deleted = await api("deletePost", { token: tokenA, id: postId });
  assert(deleted.status === 200, "creator A deletes the post");
  const feedBAfterDelete = await api("listFeed", { token: tokenB });
  assert(
    !feedBAfterDelete.json.posts.some((p) => p.id === postId),
    "visitor B no longer sees the deleted post",
  );
  const gonePhoto = await worker.fetch(new Request(`${base}${seenByB.photoUrl}`), env);
  assert(gonePhoto.status === 404, "deleted post photo is gone for everyone");

  // Permanent post that must survive the reel purge below.
  const permanent = await api(
    "createPost",
    contentArgs(tokenA, "Uji postingan permanen", `${sourceBase}/good-news`),
  );
  assert(permanent.status === 200, "permanent feed post created");

  // 4. Reel: shared, separate from feed, exactly 24 hours.
  const reel = await api(
    "createReel",
    contentArgs(tokenA, "Uji reels bersama", `${sourceBase}/good-news`),
  );
  assert(reel.status === 200 && reel.json.id > 0, "visitor A creates a reel");
  const reelsB = await api("listReels", { token: tokenB });
  const seenReel = reelsB.json.reels.find((r) => r.id === reel.json.id);
  assert(Boolean(seenReel), "visitor B sees A's reel");
  assert(
    new Date(seenReel.expiresAt).getTime() - new Date(seenReel.createdAt).getTime() ===
      86_400_000,
    "reel expires exactly 24 hours after creation",
  );
  const feedWithReel = await api("listFeed", { token: tokenB });
  assert(
    !feedWithReel.json.posts.some((p) => p.title === "Uji reels bersama"),
    "reel never enters the home feed",
  );
  await api("toggleReelLike", { token: tokenB, reelId: reel.json.id });
  await api("addReelComment", {
    token: tokenB,
    reelId: reel.json.id,
    body: "Komentar reels uji.",
  });
  const legacyComment = await api("addLegacyReelComment", {
    token: tokenB,
    countryKey: "indonesia",
    storyKey: "curated:1",
    body: "Komentar reels lama uji.",
  });
  assert(legacyComment.status === 200, "visitor B comments on a legacy reel list");

  // Backdate past expiry, then the Cron (scheduled) handler purges.
  d1.exec("UPDATE reels SET expires_at = ? WHERE id = ?", [
    Date.now() - 1000,
    reel.json.id,
  ]);
  await runCron();
  const reelsAfter = await api("listReels", { token: tokenB });
  assert(
    !reelsAfter.json.reels.some((r) => r.id === reel.json.id),
    "visitor B no longer sees the expired reel after cron purge",
  );
  assert(
    d1.count("SELECT COUNT(*) AS n FROM reel_likes") === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reel_comments") === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reels") === 0,
    "expired reel row, likes, and comments are deleted from D1",
  );
  const goneReelPhoto = await worker.fetch(
    new Request(`${base}${seenReel.photoUrl}`),
    env,
  );
  assert(goneReelPhoto.status === 404, "expired reel photo is deleted");
  const feedAfterPurge = await api("listFeed", { token: tokenB });
  assert(
    feedAfterPurge.json.posts.some((p) => p.id === permanent.json.id),
    "permanent feed post survives the reel purge",
  );

  // 5. Legacy lists expire the same way, comments included.
  d1.exec("UPDATE reel_legacy_countries SET expires_at = ?", [Date.now() - 1000]);
  await runCron();
  const reelsFinal = await api("listReels", { token: tokenB });
  assert(reelsFinal.json.legacyCountries.length === 0, "legacy reel lists are gone");
  assert(
    d1.count("SELECT COUNT(*) AS n FROM reel_legacy_comments") === 0,
    "legacy reel comments are deleted with the lists",
  );

  // Manual purge endpoint stays closed without its secret.
  const purgeClosed = await api("purgeExpiredReels", {});
  assert(purgeClosed.status === 400, "purge endpoint is closed without the secret");
  const purgeOpen = await api(
    "purgeExpiredReels",
    {},
    { "x-purge-secret": "purge-test-secret" },
  );
  assert(purgeOpen.status === 200, "purge endpoint works with the secret");

  // Clean the permanent test post as its creator.
  const cleanupDelete = await api("deletePost", {
    token: tokenA,
    id: permanent.json.id,
  });
  assert(cleanupDelete.status === 200, "test post cleaned up by its creator");
  assert(
    d1.count("SELECT COUNT(*) AS n FROM posts") === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM photos") === 0,
    "test data fully cleaned from D1",
  );

  // 6. Fail-closed without Workers AI.
  d1NoAi = new LocalD1(join(tmp, "no-ai.db"), migrationSql);
  const envNoAi = { DB: d1NoAi, CHECKER_MODEL: "stub-model" };
  const healthNoAi = await (
    await worker.fetch(new Request(`${base}/api/health`), envNoAi)
  ).json();
  assert(
    healthNoAi.checkerConfigured === false,
    "health reports checker not configured without Workers AI",
  );
  const refusedResponse = await worker.fetch(
    new Request(`${base}/api/createPost`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        contentArgs(tokenA, "Uji tanpa bot", `${sourceBase}/good-news`),
      ),
    }),
    envNoAi,
  );
  const refused = await refusedResponse.json();
  assert(
    refusedResponse.status === 400 &&
      refused.error.includes("belum dapat dipakai"),
    "creation without Workers AI is refused visibly, never silently passed",
  );
  const readableResponse = await worker.fetch(
    new Request(`${base}/api/listFeed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: tokenB }),
    }),
    envNoAi,
  );
  assert(readableResponse.status === 200, "reading still works without Workers AI");

  console.log(`\nLOCAL WORKER TEST PASSED (${checks} checks)`);
} finally {
  d1?.close();
  d1NoAi?.close();
  source.close();
  await rm(tmp, { recursive: true, force: true });
}
