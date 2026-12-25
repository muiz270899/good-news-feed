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
    DISCOVERY_FEEDS, d1Db, loadConfig, runQueueFill, readyQueueCount,
    nextQueueFillAt, applyIndonesianGlossary, QUEUE_MAX_READY,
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
  assert(weakMixed("LeBron James ukir rekor 21 penampilan pada laga Natal 2026 NBA", "Rekor keluarga anak komunitas bantuan.") === null,
    "sports score/record title rejected by prefilter before examination");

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
    (await readFile(join(root, "migrations/0004_auto_discovery.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0005_ready_queue.sql"), "utf8"));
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

    // --- Ready queue (26 Dec 2026) ---
    // Glossary: otter is berang-berang, never beruang air (tardigrade).
    const gloss = applyIndonesianGlossary(
      "Eurasian otters return", "Otters returned to the waterfront.",
      "Beruang Air Eurasia kembali", "Beruang air kembali ke waterfront sungai.",
    );
    assert(gloss.reject === null && gloss.titleId.startsWith("Berang-berang") &&
      !/beruang air|waterfront/i.test(gloss.bodyId),
      "glossary fixes otter=berang-berang and waterfront in Indonesian text");
    assert(applyIndonesianGlossary(
      "Tardigrades survive space", "The tardigrade, a water bear, survived.",
      "Beruang air bertahan di luar angkasa", "Beruang air itu bertahan.",
    ).reject === null, "beruang air stays when the source really is a tardigrade");
    assert(applyIndonesianGlossary(
      "River terrapins released", "Terrapin hatchlings were released.",
      "Kura-kura sungai dilepas", "Anak kura-kura dilepas.",
    ).reject === "glossary_terrapin_not_tuntung",
      "terrapin without tuntung is rejected instead of guessed");
    // Fill schedule: 30-minute daytime fills, night pause, cap pause.
    const fillGap = (nextQueueFillAt(now, 0, 0) - now) / 60000;
    assert(fillGap === 30, "queue fill repeats every 30 minutes in the day");
    assert(jakartaDayKey(nextQueueFillAt(Date.parse("2026-12-25T18:00:00Z"), 5, 0)) === "2026-12-26" &&
      nextQueueFillAt(Date.parse("2026-12-25T18:00:00Z"), 5, 0) === Date.parse("2026-12-25T21:30:00Z"),
      "night fill waits until 04:30 Jakarta");
    assert(nextQueueFillAt(now, 3, 10) > now + 12 * 3600000,
      "after ten today with a small queue ready, filling pauses until tomorrow");

    const jpegHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", jpeg))]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
    const storyDateMs = Date.parse("2026-12-24T16:30:59Z");
    const makePayload = (overrides = {}) => ({
      titleEn: "Seoul sees return of Eurasian otters after 30 years in Han River",
      titleId: "Berang-berang Eurasia kembali ke Sungai Han di Seoul setelah 30 tahun",
      bodyEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence. A solitary otter recorded in 2016 has grown into a breeding group, showing cleaner water and recovering habitat in South Korea's capital.",
      bodyId: "Ilmuwan di Seoul mencatat berang-berang sungai Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun. Seekor berang-berang yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak, menunjukkan air yang lebih bersih dan habitat yang pulih di ibu kota Korea Selatan.",
      placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
      countryCode: "KR", countryKey: "south-korea", category: "wildlife",
      publisher: "Test News", sourceUrl: "https://news.example/otters",
      normalizedUrl: "https://news.example/otters",
      eventFingerprint: "fingerprint-queue-otters", storyDateMs,
      photoUrl: "https://images.example/otter.jpg", photoHash: jpegHash,
      photoCredit: "Hangnamori via iNaturalist", photoMime: "image/jpeg",
      photoUrlKey: "https://images.example/otter.jpg", glossaryFixes: [],
      feedId: "test", feedPublisher: "Test News",
      feedTitle: "Otters return to Seoul river after 30 years",
      feedUrl: "https://news.example/otters",
      ...overrides,
    });
    const seedReady = (sqlite, payload, score, preparedAt = now, expiresAt = storyDateMs + 7 * 86400000) => {
      sqlite.prepare(
        `INSERT INTO discovery_candidates
           (normalized_url, source_url, feed_id, publisher, title, status, reason,
            event_fingerprint, photo_hash, first_seen_at, last_seen_at,
            queue_payload, queue_score, prepared_at, expires_at, story_date)
         VALUES (?, ?, ?, ?, ?, 'ready', 'ready', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        payload.normalizedUrl, payload.sourceUrl, payload.feedId, payload.publisher,
        payload.titleEn, payload.eventFingerprint, payload.photoHash,
        preparedAt, preparedAt, JSON.stringify(payload), score,
        preparedAt, expiresAt, payload.storyDateMs,
      );
    };

    // Fill queues a gate-passing candidate and inserts nothing; the
    // spaced slot then inserts exactly one from the queue without
    // touching RSS. The AI writes beruang air; the glossary fixes it
    // before the candidate is allowed to become ready.
    const queueDb = makeDb("queue.db");
    const glossaryAi = {
      async run() {
        return { response: JSON.stringify({
          allow: true, reason: "wildlife return with evidence", category: "wildlife",
          countryCode: "KR", placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
          translatedTitle: "Beruang Air Eurasia kembali ke Sungai Han setelah 30 tahun",
          summaryEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence. A solitary otter recorded in 2016 has grown into a breeding group, showing cleaner water and recovering habitat in South Korea's capital.",
          summaryId: "Ilmuwan di Seoul mencatat beruang air Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun. Seekor beruang air yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak di waterfront ibu kota Korea Selatan.",
          confidence: 0.93,
        }) };
      },
    };
    const fill = await runQueueFill(
      { db: queueDb.db, config, ai: glossaryAi }, { now, feeds: [feed] },
    );
    assert(fill.queued === 1 && fill.readyAfter === 1,
      "background fill queues one gate-passing candidate");
    assert(queueDb.sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n === 0,
      "queue fill inserts no feed post");
    const readyRow = queueDb.sqlite.prepare(
      "SELECT queue_payload FROM discovery_candidates WHERE status='ready'",
    ).get();
    const readyPayload = JSON.parse(readyRow.queue_payload);
    assert(readyPayload.titleId.startsWith("Berang-berang") &&
      !/beruang air|waterfront/i.test(readyPayload.bodyId),
      "queued Indonesian text carries the glossary fix, not beruang air");
    const slot = await runDiscoveryAttempt(
      { db: queueDb.db, config, ai: glossaryAi },
      { now: now + 80 * 60000, feeds: [badFeed], trigger: "test" },
    );
    assert(slot.accepted.length === 1 && slot.insertedFromQueue === 1 &&
      slot.insertedDirect === 0 && slot.feedsChecked === 0,
      "spaced slot inserts exactly one from the queue without RSS search");
    assert(slot.readyBefore === 1 && slot.readyAfter === 0,
      "queue count falls by exactly the inserted candidate");
    assert(queueDb.sqlite.prepare(
      "SELECT title_id FROM posts WHERE origin_kind='auto'",
    ).get().title_id.startsWith("Berang-berang"),
      "inserted card title says Berang-berang, not Beruang Air");
    assert(queueDb.sqlite.prepare(
      "SELECT reason FROM discovery_candidates WHERE normalized_url LIKE '%otters%'",
    ).get().reason === "accepted_from_queue",
      "queue insertion is recorded as accepted_from_queue");
    queueDb.sqlite.close();

    // A candidate the AI rejects never becomes ready.
    const rejectDb = makeDb("queue-reject.db");
    const rejectAi = {
      async run() {
        return { response: JSON.stringify({
          allow: false, reason: "public relations without result", category: "community",
          countryCode: "KR", placeEn: "Seoul, South Korea", placeId: "Seoul, Korea Selatan",
          translatedTitle: "Judul uji penolakan antrean kabar baik",
          summaryEn: "Scientists in Seoul recorded Eurasian river otters returning to the Han River after 30 years of absence. A solitary otter recorded in 2016 has grown into a breeding group, showing cleaner water and recovering habitat in South Korea's capital.",
          summaryId: "Ilmuwan di Seoul mencatat berang-berang sungai Eurasia kembali ke Sungai Han setelah hilang selama 30 tahun. Seekor berang-berang yang tercatat pada 2016 kini berkembang menjadi kelompok yang berbiak, menunjukkan air yang lebih bersih dan habitat yang pulih di ibu kota Korea Selatan.",
          confidence: 0.9,
        }) };
      },
    };
    const rejectFill = await runQueueFill(
      { db: rejectDb.db, config, ai: rejectAi }, { now, feeds: [feed] },
    );
    assert(rejectFill.queued === 0 && rejectFill.readyAfter === 0 &&
      rejectFill.rejected >= 1,
      "AI-rejected candidate does not enter the ready queue");
    rejectDb.sqlite.close();

    // Full queue: filling stops without examining anything.
    const fullDb = makeDb("queue-full.db");
    const queuedTopics = [
      ["Mangrove seedlings planted along the muddy coast", "Bibit mangrove ditanam di pesisir berlumpur", "Fishers planted mangrove seedlings along the muddy coast to shelter young fish and crabs. The green belt now protects homes from waves and erosion.", "TH", "thailand", "Chiang Mai, Thailand"],
      ["Solar lamps light the mountain school dormitory", "Lampu surya menerangi asrama sekolah gunung", "Solar lamps now light the mountain school dormitory so students can read after sunset. Teachers say evening study hours doubled within one month.", "NP", "country-np", "Pokhara, Nepal"],
      ["Cataract operations restore sight for elderly farmers", "Operasi katarak memulihkan penglihatan petani lanjut usia", "Eye surgeons operated on elderly farmers and restored their sight in a weekend clinic. Patients walked home seeing their grandchildren clearly again.", "BD", "country-bd", "Dhaka, Bangladesh"],
      ["Coral fragments grow on underwater nursery frames", "Fragmen karang tumbuh pada rangka pembibitan bawah laut", "Divers tied coral fragments onto underwater nursery frames where they grow before reef planting. Fish already shelter among the young branches.", "FJ", "country-fj", "Suva, Fiji"],
      ["Library bus reaches remote desert settlements weekly", "Bus perpustakaan menjangkau permukiman gurun terpencil", "A library bus now visits remote desert settlements every week with books and storytelling. Children borrow picture books and return them on the next visit.", "AU", "country-au", "Perth, Australia"],
      ["Wetland birds return after reed beds recover", "Burung lahan basah kembali sesudah rumpun gelagah pulih", "Herons and egrets returned to the wetland after reed beds recovered from years of drainage. Birdwatchers counted record nests this spring.", "NL", "country-nl", "Utrecht, Netherlands"],
      ["Community kitchen serves hot meals after the flood", "Dapur umum menyajikan makanan hangat sesudah banjir", "Cooks in the community kitchen served hot meals to families returning after the flood. Neighbours donated rice, vegetables, and cooking gas.", "PH", "philippines", "Cebu, Philippines"],
      ["Elephant calf rescued from the irrigation canal", "Anak gajah diselamatkan dari saluran irigasi", "Rangers lifted an elephant calf from a steep irrigation canal and reunited it with the herd. The calf walked beside its mother by evening.", "LK", "country-lk", "Colombo, Sri Lanka"],
    ];
    queuedTopics.forEach(([titleEn, titleId, bodyEn, countryCode, countryKey, placeEn], index) => {
      const i = index + 1;
      seedReady(fullDb.sqlite, makePayload({
        titleEn, titleId, bodyEn,
        bodyId: "Relawan dan warga bekerja bersama sampai hasil baik itu benar-benar terlihat dan dirasakan masyarakat setempat. Cerita ini dicatat dari halaman sumber aslinya dengan foto dan kredit yang jelas.",
        sourceUrl: `https://news.example/queued-${i}`,
        normalizedUrl: `https://news.example/queued-${i}`,
        eventFingerprint: `fingerprint-queued-${i}`,
        photoHash: `hash-queued-${i}`,
        countryCode, countryKey, placeEn, placeId: placeEn,
        feedUrl: `https://news.example/queued-${i}`,
      }), 50 - i);
    });
    const fullFill = await runQueueFill(
      { db: fullDb.db, config, ai: stubAi }, { now, feeds: [feed] },
    );
    assert(fullFill.skipped === "queue_full" && fullFill.examined === 0 &&
      fullFill.queued === 0 && fullFill.readyAfter === QUEUE_MAX_READY,
      "full ready queue stops filling without examining candidates");
    fullDb.sqlite.close();

    // Expired and newly-duplicated ready candidates are pruned with
    // reasons, never inserted, and their history rows stay.
    const pruneDb = makeDb("queue-prune.db");
    await insertDiscoveredPost(pruneDb.db, makePost(1), now);
    seedReady(pruneDb.sqlite, makePayload({
      titleEn: "Old queued story about mountain forests recovering slowly",
      titleId: "Cerita antrean lama tentang hutan gunung yang pulih perlahan",
      bodyEn: "Rangers recorded mountain forest recovering after years of protection and planting by local villages. Young trees now cover the slopes and streams run clear again through the valley below.",
      sourceUrl: "https://news.example/old-queued",
      normalizedUrl: "https://news.example/old-queued",
      eventFingerprint: "fingerprint-old-queued", photoHash: "hash-old-queued",
      storyDateMs: now - 8 * 86400000,
      feedUrl: "https://news.example/old-queued",
    }), 90, now - 86400000, now - 3600000);
    seedReady(pruneDb.sqlite, makePayload({
      titleEn: "Different headline about coastal cleanup volunteers",
      titleId: "Judul berbeda tentang relawan pembersih pantai",
      bodyEn: "Volunteers cleaned the coastal beach and removed plastic waste with local families this weekend. Children joined the cleanup and the beach is now safe for swimming again.",
      eventFingerprint: "fingerprint-duplicate-queued",
      photoHash: "hash-duplicate-queued",
    }), 80);
    const pruneFill = await runQueueFill(
      { db: pruneDb.db, config, ai: stubAi }, { now, feeds: [badFeed] },
    );
    assert(pruneFill.pruned === 2 && pruneFill.readyAfter === 0,
      "expired and duplicate ready candidates are pruned, not inserted");
    assert(pruneDb.sqlite.prepare(
      "SELECT COUNT(*) AS n FROM discovery_candidates WHERE reason LIKE 'queue_%'",
    ).get().n === 2, "pruned candidates keep history rows with queue reasons");
    assert(pruneDb.sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n === 1,
      "pruning inserts nothing");
    pruneDb.sqlite.close();

    // Top ready candidate fails the photo re-check; the next ready
    // candidate inserts instead, still exactly one post.
    const recheckDb = makeDb("queue-recheck.db");
    seedReady(recheckDb.sqlite, makePayload({
      titleEn: "Village solar pumps bring clean water to farming families",
      titleId: "Pompa surya desa membawa air bersih untuk keluarga petani",
      bodyEn: "Solar pumps now bring clean water to farming families in a dry valley village. Women no longer walk hours to the river and children attend school instead of carrying water.",
      sourceUrl: "https://news.example/solar-pumps",
      normalizedUrl: "https://news.example/solar-pumps",
      eventFingerprint: "fingerprint-solar-pumps",
      photoUrl: "https://images.example/missing.jpg",
      photoHash: "deadbeefdeadbeef",
      countryCode: "KE", countryKey: "kenya",
      placeEn: "Nairobi, Kenya", placeId: "Nairobi, Kenya",
      feedUrl: "https://news.example/solar-pumps",
    }), 99);
    seedReady(recheckDb.sqlite, makePayload(), 1);
    const recheckSlot = await runDiscoveryAttempt(
      { db: recheckDb.db, config, ai: stubAi },
      { now, feeds: [badFeed], trigger: "test" },
    );
    assert(recheckSlot.accepted.length === 1 && recheckSlot.insertedFromQueue === 1,
      "failed top ready candidate falls through to the next, still one post");
    assert(recheckDb.sqlite.prepare(
      "SELECT status, reason FROM discovery_candidates WHERE normalized_url LIKE '%solar-pumps%'",
    ).get().reason === "queue_photo_recheck_failed",
      "photo re-check failure is recorded on the top candidate");
    assert(recheckDb.sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n === 1,
      "re-check fallthrough creates exactly one card");
    recheckDb.sqlite.close();

    // Two concurrent slots with one ready candidate: one card only,
    // and the candidate ends accepted, not rejected as duplicate.
    const queueRaceDb = makeDb("queue-race.db");
    seedReady(queueRaceDb.sqlite, makePayload(), 10);
    const queueRaced = await Promise.all([
      runDiscoveryAttempt({ db: queueRaceDb.db, config, ai: stubAi },
        { now, feeds: [badFeed], trigger: "test" }),
      runDiscoveryAttempt({ db: queueRaceDb.db, config, ai: stubAi },
        { now, feeds: [badFeed], trigger: "test" }),
    ]);
    assert(queueRaced.reduce((sum, r) => sum + r.accepted.length, 0) === 1 &&
      queueRaceDb.sqlite.prepare("SELECT COUNT(*) AS n FROM posts").get().n === 1,
      "two concurrent queue slots create exactly one card");
    assert(queueRaceDb.sqlite.prepare(
      "SELECT status FROM discovery_candidates WHERE normalized_url LIKE '%otters%'",
    ).get().status === "accepted",
      "raced queue candidate ends accepted, not rejected duplicate");
    queueRaceDb.sqlite.close();

    // Daily cap reached: a ready candidate waits, nothing inserts.
    seedReady(cap.sqlite, makePayload({
      titleEn: "Queued story waiting for tomorrow morning slot",
      titleId: "Cerita antrean menunggu jadwal besok pagi",
      bodyEn: "Volunteers restored a neighbourhood park and planted shade trees with local school children. Families now gather there every evening and the park stays clean and green.",
      sourceUrl: "https://news.example/waiting-queued",
      normalizedUrl: "https://news.example/waiting-queued",
      eventFingerprint: "fingerprint-waiting-queued",
      photoHash: "hash-waiting-queued",
      feedUrl: "https://news.example/waiting-queued",
    }), 10);
    const capSlot = await runDiscoveryAttempt(
      { db: cap.db, config, ai: stubAi }, { now, feeds: [badFeed], trigger: "test" },
    );
    assert(capSlot.accepted.length === 0 && capSlot.maxInsert === 0 &&
      (await readyQueueCount(cap.db)) === 1,
      "daily cap of ten keeps the ready candidate queued for tomorrow");
    cap.sqlite.close();
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log(`\nDiscovery tests: ${checks} checks passed.`);
} finally {
  await rm(tmp, { recursive: true, force: true });
}
