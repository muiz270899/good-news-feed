// Automatic-discovery tests: duplicate layers, spaced schedule,
// daily cap, concurrent insertion, and a failing feed. Local only,
// stub feeds/pages/AI, temporary database, nothing published.
import { build } from "esbuild";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
function assert(condition, label) {
  checks += 1;
  if (!condition) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${checks} - ${label}`);
}

const tmp = await mkdtemp(join(tmpdir(), "gnf-discovery-test-"));
try {
  const bundlePath = join(tmp, "discovery.mjs");
  await build({
    stdin: {
      contents: `
        export * from "./worker/src/discovery.ts";
        export { d1Db } from "./worker/src/db.ts";
        export { loadConfig } from "./worker/src/env.ts";
      `,
      resolveDir: root,
      loader: "ts",
    },
    outfile: bundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const mod = await import(pathToFileURL(bundlePath).href);
  const {
    normalizeSourceUrl, duplicateReason, jakartaDayKey, nextDiscoveryAt,
    discoveryMaxInsert, parseFeedItems, prefilterScore, runDiscoveryAttempt,
    insertDiscoveredPost, countryInfo, pageTextPhotoCredit, localizedPlace,
    DISCOVERY_FEEDS, d1Db, loadConfig,
  } = mod;

  // --- Normalisation + duplicate layers ---
  assert(
    normalizeSourceUrl("http://www.Example.com/story/?utm_source=x&fbclid=y&id=7#top") ===
      normalizeSourceUrl("https://example.com/story?id=7"),
    "same source with tracking parameters, www, http, slash, fragment normalises equal",
  );
  const existing = [{
    label: "post:1",
    title: "Seoul sees return of Eurasian otters after 30 years in Han River",
    summary: "Scientists recorded Eurasian river otters returning to the Han River in Seoul, growing from one individual in 2016 to a breeding group.",
    countryKey: "south-korea",
    dateMs: Date.parse("2026-12-24T16:30:00Z"),
    normalizedUrl: "https://example.com/otters",
    photoHash: "abc123",
  }];
  const base = {
    title: "Eurasian otters return to Seoul Han River after 30 years",
    summary: "Otters are back in the Han River in Seoul after three decades, scientists recorded a breeding group.",
    countryKey: "south-korea",
    dateMs: Date.parse("2026-12-25T01:00:00Z"),
    normalizedUrl: "https://other.example/otters-return",
    photoHash: "different",
  };
  assert(duplicateReason(base, existing)?.startsWith("duplicate_"),
    "same event from another publisher with reworded title is a duplicate");
  assert(duplicateReason({ ...base, title: "Completely different headline about trees", summary: "Trees planted in a park by students.", photoHash: "abc123" }, existing)?.startsWith("duplicate_photo"),
    "same photo from a different link is a duplicate");
  assert(duplicateReason({ ...base, title: "Village students plant mangroves along the coast", summary: "Students planted mangrove seedlings and will tend them monthly.", countryKey: "indonesia", normalizedUrl: "https://example.com/mangroves", photoHash: "zzz" }, existing) === null,
    "a genuinely different story in another country is not a duplicate");
  assert(duplicateReason({ ...base, normalizedUrl: "https://example.com/otters" }, existing)?.startsWith("duplicate_source"),
    "same normalised source address is a duplicate");

  // --- Spaced schedule: one at a time, gap, late catch-up of two ---
  const morning = Date.parse("2026-12-25T22:50:00Z"); // 05:50 WIB 26 Dec
  assert(jakartaDayKey(morning) === "2026-12-26", "Jakarta day key uses Asia/Jakarta");
  const gap1 = (nextDiscoveryAt(morning, 1) - morning) / 60000;
  assert(gap1 >= 80 && gap1 <= 105, `normal gap after first post is ${gap1} minutes (80-105)`);
  const lateStart = Date.parse("2026-12-25T03:00:00Z"); // 10:00 WIB
  const gapLate = (nextDiscoveryAt(lateStart, 1) - lateStart) / 60000;
  assert(gapLate >= 80 && gapLate <= 90, `first-day late start gap compresses only to ${gapLate} minutes, still spaced`);
  assert(discoveryMaxInsert(Date.parse("2026-12-25T03:00:00Z"), 0) === 1,
    "normal attempt inserts at most one post");
  assert(discoveryMaxInsert(Date.parse("2026-12-25T15:00:00Z"), 7) === 2,
    "only late evening (22:00 WIB) may catch up with two");
  assert(discoveryMaxInsert(Date.parse("2026-12-25T15:00:00Z"), 10) === 0,
    "daily cap of ten stops further insertion");
  const tomorrow = nextDiscoveryAt(Date.parse("2026-12-25T10:00:00Z"), 10);
  assert(jakartaDayKey(tomorrow) === "2026-12-26", "after ten today, next attempt is tomorrow morning Jakarta");

  // --- Feed parsing + prefilter ---
  const feed = { id: "test", publisher: "Test News", url: "https://feeds.example/rss", lang: "en", trust: "good" };
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title>Otters return to Seoul river after 30 years</title><link>https://news.example/otters?utm_source=rss</link><description>Scientists recorded otters returning to the Han River.</description><pubDate>Thu, 24 Dec 2026 16:30:59 +0000</pubDate></item>
    <item><title>Good News in History, December 24</title><link>https://news.example/history</link><description>Apollo 8 orbited the Moon.</description><pubDate>Thu, 24 Dec 2026 08:00:00 +0000</pubDate></item>
    <item><title>City plans to plant trees next year</title><link>https://news.example/plan</link><description>A plan was announced.</description><pubDate>Thu, 24 Dec 2026 09:00:00 +0000</pubDate></item>
  </channel></rss>`;
  const items = parseFeedItems(rss, feed);
  const now = Date.parse("2026-12-25T02:45:00Z"); // 09:45 WIB
  assert(items.length === 3, "RSS items parsed with title, link, date");
  assert(prefilterScore(items[0], now) !== null, "fresh otter return passes prefilter");
  assert(prefilterScore(items[1], now) === null, "history roundup rejected by prefilter");
  assert(prefilterScore(items[2], now) === null, "plan without result rejected by prefilter");
  const weak = (title, description = "") => prefilterScore({ feed, title, link: "https://news.example/x", description, publishedMs: now - 3600000, score: 0 }, now);
  assert(weak("Kebakaran rumah di Jakarta, sejumlah orang dievakuasi ke rumah sakit") === null,
    "house fire without a clear safe outcome rejected by prefilter");
  assert(weak("PLTN terapung ditargetkan beroperasi 2032") === null,
    "Indonesian target-year plan rejected by prefilter");
  assert(weak("26 miners rescued after two days", "One miner died but others were rescued.") === null,
    "rescue story carrying a death is rejected, only good news enters");
  assert(weak("Sri Lanka seizure highlights growing trade in unprotected insects") === null,
    "wildlife trafficking seizure story rejected by prefilter");

  // 25 Dec 2026 slot waste: politics/greeting/fear titles from general
  // outlets must not spend AI calls, while a dedicated good-news
  // candidate and a concrete charity record still pass prefilter.
  const mixed = { ...feed, id: "mixed", trust: "mixed" };
  const weakMixed = (title, description = "") => prefilterScore({ feed: mixed, title, link: "https://news.example/x", description, publishedMs: now - 3600000, score: 0 }, now);
  assert(weakMixed("Trump ungkap tradisi keluarganya saat Natal", "Keluarga dan anak merayakan bersama di rumah.") === null,
    "politics family-tradition title rejected by prefilter");
  assert(weakMixed("Pesan Natal Kardinal Suharyo, dari rumah singgah hingga air gratis", "Komunitas keluarga anak rumah makanan bantuan.") === null,
    "greeting-message title rejected by prefilter");
  assert(weakMixed("As Bangladesh's ousted leader says she'll return any minute, people fear violence", "Families and children hope for help, community hospital clinic food.") === null,
    "mixed-trust title without a positive happening rejected by prefilter");
  assert(weak("How Bogota Took Back Its Streets With Paint and Plants", "Residents planted trees and restored streets for families and children.") !== null,
    "dedicated good-news city improvement passes prefilter");
  assert(weakMixed("Tatas for Toys strip show breaks own charity record for hospitalized children", "The charity record raised donations for children in hospital.") !== null,
    "concrete charity record passes prefilter");
  // 13:45 WIB 25 Dec 2026 wasted AI calls: disaster-death, dated
  // history, and Indonesian preparation titles must fail prefilter.
  assert(weakMixed("Congo river floods kill dozens in Kinshasa", "Families children hospital help community river.") === null,
    "flood deaths title rejected by prefilter");
  assert(weakMixed("Christmas Day 1906: record number of hotpots distributed to the deserving poor", "Charity children hospital food record community.") === null,
    "dated history title rejected by prefilter");
  assert(weakMixed("Korlantas siapkan bantuan darurat bagi kendaraan bermasalah di jalan", "Bantuan keluarga anak rumah sakit komunitas.") === null,
    "Indonesian preparation-without-result title rejected by prefilter");

  assert(pageTextPhotoCredit("Banner image: A gray wolf in Minnesota. Image by W Eugene Slowik Jr/dalliedee via Center for Biological Diversity (CC-BY 2.0). Credits Rhett Butler") ===
    "W Eugene Slowik Jr/dalliedee via Center for Biological Diversity (CC-BY 2.0)",
    "banner photo credit is read from article text, not the generic site tagline");
  assert(localizedPlace("Northern Minnesota, United States", countryInfo("US"), "id") ===
    "Minnesota utara, Amerika Serikat",
    "Indonesian place translates direction and country");
  assert(DISCOVERY_FEEDS[0].id === "reasons" && DISCOVERY_FEEDS.at(-1).id === "gnn",
    "403-answering feed is last in rotation, dedicated good-news feed leads");

  // --- Local database + stub fetch/AI ---
  const migrationSql =
    (await readFile(join(root, "migrations/0001_initial.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0002_photo_credit.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0003_bot_category.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0004_auto_discovery.sql"), "utf8"));
  function makeDb(name) {
    const sqlite = new DatabaseSync(join(tmp, name));
    sqlite.exec(migrationSql);
    const d1 = {
      prepare(sql) {
        let params = [];
        const statement = {
          bind(...values) { params = values; return statement; },
          async all() {
            const rows = sqlite.prepare(sql).all(...params.map((v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v));
            return { results: rows, success: true, meta: {} };
          },
          async run() {
            const info = sqlite.prepare(sql).run(...params.map((v) => v instanceof ArrayBuffer ? new Uint8Array(v) : v));
            return { success: true, meta: { changes: Number(info.changes) } };
          },
        };
        return statement;
      },
      async batch(statements) {
        sqlite.exec("BEGIN");
        try {
          const out = [];
          for (const s of statements) out.push(await s.run());
          sqlite.exec("COMMIT");
          return out;
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    };
    return { db: d1Db(d1), sqlite };
  }

  const jpeg = new Uint8Array(14000);
  jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x04, 0xb0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
  const pageHtml = `<!doctype html><html><head>
    <title>Seoul sees return of Eurasian otters after 30 years in Han River</title>
    <meta property="og:site_name" content="Test News">
    <meta property="og:description" content="Scientists recorded Eurasian otters returning to the Han River in Seoul, South Korea.">
    <meta property="og:image" content="https://images.example/otter.jpg">
    <meta property="article:published_time" content="2026-12-24T16:30:59+00:00">
    <link rel="canonical" href="https://news.example/otters">
    </head><body><article>
    <figure><img src="https://images.example/otter.jpg" width="1200" height="800" alt="Otters in the Han River">
    <figcaption>Eurasian otters in the Han River, Seoul. Photo: Hangnamori via iNaturalist</figcaption></figure>
    <p>Seoul scientists have recorded the gradual return of the Eurasian river otter to the Han River in Seoul, South Korea, after 30 years of absence. A solitary individual recorded in 2016 has grown into a breeding group, and people walking beside the Han can now encounter otters hunting for fish near the river banks. The return shows cleaner water and recovering habitat in the middle of the capital city.</p>
    </article></body></html>`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input?.url ?? input);
    if (url.includes("feeds.example")) return new Response(rss, { status: 200, headers: { "content-type": "application/rss+xml" } });
    if (url.includes("bad.example")) return new Response("forbidden", { status: 403 });
    if (url.includes("images.example")) return new Response(jpeg, { status: 200, headers: { "content-type": "image/jpeg" } });
    if (url.includes("news.example/otters")) return new Response(pageHtml, { status: 200, headers: { "content-type": "text/html" } });
    return new Response("not found", { status: 404 });
  };
  const stubAi = {
    async run() {
      return { response: JSON.stringify({
        allow: true, reason: "wildlife return with evidence", category: "wildlife",
        countryCode: "KR", placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
        translatedTitle: "Berang-berang Eurasia kembali ke Sungai Han di Seoul setelah 30 tahun",
        summaryEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence. A solitary otter recorded in 2016 has grown into a breeding group, showing cleaner water and recovering habitat in South Korea's capital.",
        summaryId: "Ilmuwan di Seoul mencatat berang-berang sungai Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun. Seekor berang-berang yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak, menunjukkan air yang lebih bersih dan habitat yang pulih di ibu kota Korea Selatan.",
        confidence: 0.93,
      }) };
    },
  };
  const config = loadConfig({ CHECKER_MODEL: "stub", AUTO_DISCOVERY_ENABLED: "true" });
  try {
    const { db, sqlite } = makeDb("run.db");
    const ctx = { db, config, ai: stubAi };
    const badFeed = { ...feed, id: "bad", publisher: "Bad", url: "https://bad.example/rss" };
    const first = await runDiscoveryAttempt(ctx, { now, feeds: [badFeed, feed], trigger: "test" });
    assert(first.accepted.length === 1, "first attempt inserts exactly one post, not a burst");
    assert(first.feedErrors.length === 1, "a 403 feed is recorded and does not stop the attempt");
    assert(first.accepted[0].country === "South Korea" && first.accepted[0].category === "wildlife",
      "accepted post carries proved country and category");
    const gapAfterFirst = (first.nextAt - now) / 60000;
    assert(gapAfterFirst >= 80 && gapAfterFirst <= 105,
      `next attempt waits ${gapAfterFirst} minutes after the first post`);
    const second = await runDiscoveryAttempt(ctx, { now: now + 100 * 60000, feeds: [feed], trigger: "test" });
    assert(second.accepted.length === 0, "second attempt with the same feed inserts no duplicate");
    const postCount = sqlite.prepare("SELECT COUNT(*) AS n FROM posts WHERE origin_kind='auto'").get().n;
    assert(postCount === 1, "exactly one auto post exists after two attempts");
    const candidate = sqlite.prepare("SELECT status, post_id FROM discovery_candidates WHERE normalized_url LIKE '%otters%'").get();
    assert(candidate.status === "accepted" && candidate.post_id === first.accepted[0].id,
      "accepted candidate is recorded with its post id");
    const runs = sqlite.prepare("SELECT COUNT(*) AS n FROM discovery_runs").get().n;
    assert(runs === 2, "both attempts leave an audit row");
    sqlite.close();

    // Format-only failure repair: first AI summary has one sentence,
    // the repair call rewrites it to two sentences and the same
    // candidate is accepted in the same slot (25 Dec 2026 caribou /
    // Tatas losses). Content gate is revalidated after repair.
    const repairDb = makeDb("repair.db");
    let repairCalls = 0;
    const repairAi = {
      async run(_model, payload) {
        repairCalls += 1;
        const prompt = payload.messages[0].content;
        if (prompt.includes("Rewrite only the two summaries")) {
          return { response: JSON.stringify({
            translatedTitle: "Berang-berang Eurasia kembali ke Sungai Han di Seoul setelah 30 tahun",
            summaryEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence. A solitary otter recorded in 2016 has grown into a breeding group, showing cleaner water and recovering habitat in South Korea's capital.",
            summaryId: "Ilmuwan di Seoul mencatat berang-berang sungai Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun. Seekor berang-berang yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak, menunjukkan air yang lebih bersih dan habitat yang pulih di ibu kota Korea Selatan.",
          }) };
        }
        return { response: JSON.stringify({
          allow: true, reason: "wildlife return with evidence", category: "wildlife",
          countryCode: "KR", placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
          translatedTitle: "Berang-berang Eurasia kembali ke Sungai Han di Seoul setelah 30 tahun",
          summaryEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence and a solitary otter recorded in 2016 has grown into a breeding group showing cleaner water",
          summaryId: "Ilmuwan di Seoul mencatat berang-berang sungai Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun dan seekor berang-berang yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak",
          confidence: 0.93,
        }) };
      },
    };
    const repairedRun = await runDiscoveryAttempt(
      { db: repairDb.db, config, ai: repairAi },
      { now, feeds: [feed], trigger: "test" },
    );
    assert(repairedRun.accepted.length === 1, "summary format failure is repaired and accepted in the same slot");
    assert(repairCalls === 2, "repair uses exactly one extra AI call");
    repairDb.sqlite.close();

    // Carry-forward: a candidate that passed content and failed only
    // summary format is re-examined even after it leaves the RSS
    // feed (Tatas for Toys loss, 25 Dec 2026). Feed is a 403 feed,
    // so only the carried candidate can be accepted.
    const carryDb = makeDb("carry.db");
    carryDb.sqlite.prepare(
      `INSERT INTO discovery_candidates
         (normalized_url, source_url, feed_id, publisher, title, status, reason, first_seen_at, last_seen_at)
       VALUES (?, ?, 'guardian-society', 'The Guardian', ?, 'rejected_transient', 'summary_length', ?, 0)`,
    ).run(
      "https://news.example/otters",
      "https://news.example/otters",
      "Seoul sees return of Eurasian otters after 30 years in Han River",
      now - 3600000,
    );
    const carryRun = await runDiscoveryAttempt(
      { db: carryDb.db, config, ai: stubAi },
      { now, feeds: [badFeed], trigger: "test" },
    );
    assert(carryRun.accepted.length === 1,
      "format-failed candidate is carried forward and re-judged without RSS");
    carryDb.sqlite.close();

    // Concurrent insertion of the same post: one card only.
    const race = makeDb("race.db");
    const country = countryInfo("KR");
    const makePost = (n) => ({
      titleEn: `Otters return to Seoul river ${n}`, titleId: "Berang-berang kembali",
      bodyEn: "Otters returned to the Han River in Seoul after 30 years, scientists recorded a breeding group.",
      bodyId: "Berang-berang kembali ke Sungai Han di Seoul setelah 30 tahun.",
      placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
      country, category: "wildlife", publisher: "Test News",
      sourceUrl: "https://news.example/otters",
      normalizedUrl: "https://news.example/otters",
      eventFingerprint: "fingerprint-otters",
      storyDateMs: Date.parse("2026-12-24T16:30:00Z"),
      discoveredDay: "2026-12-25",
      photo: { bytes: jpeg, mimeType: "image/jpeg", credit: "Hangnamori", hash: "hash-otters", urlKey: "https://images.example/otter.jpg" },
    });
    const raced = await Promise.all([
      insertDiscoveredPost(race.db, makePost(1), now),
      insertDiscoveredPost(race.db, makePost(2), now),
    ]);
    assert(raced.filter((r) => "id" in r).length === 1 &&
           raced.filter((r) => "duplicate" in r).length === 1,
      "two concurrent insertions of the same post create exactly one card");
    assert(race.sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n === 1,
      "race database holds one post");
    assert(race.sqlite.prepare("SELECT COUNT(*) AS n FROM photos").get().n === 1,
      "losing concurrent attempt leaves no orphan photo");
    race.sqlite.close();

    // Daily cap: ten unique accepted, eleventh refused by the insert.
    const cap = makeDb("cap.db");
    let insertedCount = 0;
    for (let i = 1; i <= 11; i += 1) {
      const post = makePost(i);
      post.titleEn = `Unique good story number ${i} in Seoul`;
      post.sourceUrl = `https://news.example/story-${i}`;
      post.normalizedUrl = `https://news.example/story-${i}`;
      post.eventFingerprint = `fingerprint-${i}`;
      post.photo = { ...post.photo, hash: `hash-${i}` };
      const outcome = await insertDiscoveredPost(cap.db, post, now + i * 1000);
      if ("id" in outcome) insertedCount += 1;
    }
    assert(insertedCount === 10, "daily cap accepts ten unique posts and refuses the eleventh");
    cap.sqlite.close();
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log(`\nDiscovery tests: ${checks} checks passed.`);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
