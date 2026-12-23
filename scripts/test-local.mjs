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

  // Share destinations are built by one pure client module. Permanent
  // feed stories must share their unique Good News Feed address on
  // every choice, never the original source address. This is the
  // exact Malaysia story from Muiz's 24 Dec 2026 screenshot.
  const shareBundlePath = join(tmp, "share-links.mjs");
  await build({
    entryPoints: [join(root, "client/src/share-links.ts")],
    outfile: shareBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { shareDestinations } = await import(
    pathToFileURL(shareBundlePath).href
  );
  const liveOrigin = "https://good-news-feed.muizfingerstyle.workers.dev";
  const malaysia = shareDestinations({
    title: "Former egg collectors now guard Malaysia's river terrapins",
    sharePath: "/story/curated-13",
    sourceUrl: "https://made.eco/post/u41awvde",
    origin: liveOrigin,
  });
  const malaysiaX = new URL(malaysia.x);
  assert(
    malaysiaX.searchParams.get("text") ===
      "Former egg collectors now guard Malaysia's river terrapins" &&
      malaysiaX.searchParams.get("url") === `${liveOrigin}/story/curated-13` &&
      !malaysia.x.includes("made.eco") &&
      !malaysia.x.includes(encodeURIComponent("https://made.eco/post/u41awvde")),
    "Malaysia story X share carries its unique Good News Feed address, never made.eco",
  );
  function assertAllShareChoices(input, expectedUrl, sourceNeedle, label) {
    const destinations = shareDestinations(input);
    const decodedHrefs = [
      destinations.facebook,
      destinations.x,
      destinations.farcaster,
    ].map((href) => decodeURIComponent(href));
    assert(
      destinations.url === expectedUrl &&
        destinations.copyText === expectedUrl &&
        destinations.instagramCopyText === expectedUrl &&
        decodedHrefs.every((href) => href.includes(expectedUrl)) &&
        decodedHrefs.every((href) => !href.includes(sourceNeedle)),
      label,
    );
  }
  assertAllShareChoices(
    {
      title: "Former egg collectors now guard Malaysia's river terrapins",
      sharePath: "/story/curated-13",
      sourceUrl: "https://made.eco/post/u41awvde",
      origin: liveOrigin,
    },
    `${liveOrigin}/story/curated-13`,
    "made.eco",
    "Malaysia story Facebook, X, Farcaster, Instagram, and copy all use curated-13",
  );
  assertAllShareChoices(
    {
      title: "Hundreds release rescued animals back to the mangroves",
      sharePath: "/story/curated-1",
      sourceUrl: "https://example.org/mangrove-source",
      origin: liveOrigin,
    },
    `${liveOrigin}/story/curated-1`,
    "example.org/mangrove-source",
    "another curated story shares curated-1 on every choice, never its source",
  );
  assertAllShareChoices(
    {
      title: "Kabar baik dari pengunjung",
      sharePath: "/story/post-42",
      sourceUrl: "https://example.net/visitor-source",
      origin: liveOrigin,
    },
    `${liveOrigin}/story/post-42`,
    "example.net/visitor-source",
    "visitor post shares post-42 on every choice, never its source",
  );
  const reelShare = shareDestinations({
    title: "Reel pengunjung",
    sharePath: null,
    sourceUrl: "https://example.net/reel-source",
    origin: liveOrigin,
  });
  assert(
    reelShare.url === "https://example.net/reel-source" &&
      decodeURIComponent(reelShare.x).includes("https://example.net/reel-source"),
    "reel sharing remains on the original source address",
  );
  // New/Baru time ranges are one pure client module. Reference day:
  // 24 Dec 2026 in Asia/Jakarta, the day Muiz approved the filter.
  // The 22 curated stories must count 0 / 2 / 18 / 22 / 22 exactly as
  // he was told before ordering it.
  const rangeBundlePath = join(tmp, "new-range.mjs");
  await build({
    entryPoints: [join(root, "client/src/new-range.ts")],
    outfile: rangeBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const range = await import(pathToFileURL(rangeBundlePath).href);
  const storiesBundlePath = join(tmp, "stories.mjs");
  await build({
    entryPoints: [join(root, "client/src/stories.ts")],
    outfile: storiesBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { CURATED } = await import(pathToFileURL(storiesBundlePath).href);
  const refNow = Date.UTC(2026, 11, 24, 3, 0, 0); // 10:00 Asia/Jakarta
  const curatedDated = CURATED.map((story) => ({
    kind: "curated",
    sortMs: Date.UTC(
      Math.floor(story.d / 10000),
      (Math.floor(story.d / 100) % 100) - 1,
      story.d % 100,
    ),
  }));
  const refCounts = range.newRangeCounts(curatedDated, refNow);
  assert(
    refCounts.day === 0 &&
      refCounts.week === 6 &&
      refCounts.month === 2 &&
      refCounts.year === 0 &&
      refCounts.all === 22,
    `22 curated stories on 24 Dec 2026 count all/day/week/month/last-year 22/0/6/2/0 (got ${refCounts.all}/${refCounts.day}/${refCounts.week}/${refCounts.month}/${refCounts.year})`,
  );
  assert(
    range.jakartaDayNumber(Date.UTC(2026, 11, 23, 18, 30)) ===
      Date.UTC(2026, 11, 24) / 86_400_000,
    "curated day boundary follows Asia/Jakarta, not UTC",
  );
  const refDayMs = Date.UTC(2026, 11, 24);
  const curatedDaysAgo = (days) => ({
    kind: "curated",
    sortMs: refDayMs - days * 86_400_000,
  });
  assert(
    range.inNewRange(curatedDaysAgo(0), "day", refNow) &&
      range.inNewRange(curatedDaysAgo(1), "day", refNow) &&
      !range.inNewRange(curatedDaysAgo(2), "day", refNow),
    "curated 24-hour boundary: today and yesterday in, two days ago out (no invented publish hour)",
  );
  const postAgoMs = (ms) => ({ kind: "post", sortMs: refNow - ms });
  assert(
    range.inNewRange(postAgoMs(86_400_000), "day", refNow) &&
      !range.inNewRange(postAgoMs(86_400_001), "day", refNow),
    "visitor post boundary: exact rolling 24-hour window",
  );
  const curatedOn = (year, month, day) => ({
    kind: "curated",
    sortMs: Date.UTC(year, month - 1, day),
  });
  const postAtUtc = (...args) => ({ kind: "post", sortMs: Date.UTC(...args) });
  assert(
    range.previousJakartaYear(refNow) === 2025 &&
      range.previousJakartaYear(Date.UTC(2025, 11, 31, 16, 59, 59, 999)) ===
        2024 &&
      range.previousJakartaYear(Date.UTC(2025, 11, 31, 17, 0, 0, 0)) ===
        2025 &&
      !range.inNewRange(curatedOn(2024, 12, 31), "year", refNow) &&
      range.inNewRange(curatedOn(2025, 1, 1), "year", refNow) &&
      range.inNewRange(curatedOn(2025, 12, 31), "year", refNow) &&
      !range.inNewRange(curatedOn(2026, 1, 1), "year", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 24), "year", refNow) &&
      !range.inNewRange(
        postAtUtc(2024, 11, 31, 16, 59, 59, 999),
        "year",
        refNow,
      ) &&
      range.inNewRange(postAtUtc(2024, 11, 31, 17, 0, 0, 0), "year", refNow) &&
      range.inNewRange(
        postAtUtc(2025, 11, 31, 16, 59, 59, 999),
        "year",
        refNow,
      ) &&
      !range.inNewRange(postAtUtc(2025, 11, 31, 17, 0, 0, 0), "year", refNow),
    "Last year is previous calendar year 2025 only: curated 2024-12-31 out, 2025-01-01 and 2025-12-31 in, 2026-01-01 out; visitor posts follow Asia/Jakarta midnight",
  );
  const futureCurated = curatedDaysAgo(-1);
  const futurePost = postAgoMs(-1);
  assert(
    ["day", "week", "month", "year"].every(
      (key) =>
        !range.inNewRange(futureCurated, key, refNow) &&
        !range.inNewRange(futurePost, key, refNow),
    ) &&
      range.inNewRange(futureCurated, "all", refNow) &&
      range.inNewRange(futurePost, "all", refNow),
    "future-dated stories stay out of limited ranges but remain in All newest",
  );
  assert(
    range.inNewRange(curatedOn(2026, 12, 24), "day", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 24), "week", refNow) &&
      range.inNewRange(curatedOn(2026, 12, 20), "week", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 20), "month", refNow) &&
      range.inNewRange(curatedOn(2026, 11, 24), "month", refNow) &&
      !range.inNewRange(curatedOn(2026, 11, 24), "week", refNow) &&
      curatedDated.filter((story) =>
        ["day", "week", "month", "year"].some((key) =>
          range.inNewRange(story, key, refNow),
        ),
      ).length === 8,
    "Last week/month/year are separate finished periods; special choices hold 8 different stories, 14 more under All newest only",
  );
  const mon28Dec = Date.UTC(2026, 11, 28, 3, 0, 0);
  const mon4Jan2027 = Date.UTC(2027, 0, 4, 3, 0, 0);
  assert(
    !range.inNewRange(curatedOn(2026, 12, 13), "week", refNow) &&
      range.inNewRange(curatedOn(2026, 12, 14), "week", refNow) &&
      range.inNewRange(curatedOn(2026, 12, 20), "week", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 21), "week", refNow) &&
      !range.inNewRange(postAtUtc(2026, 11, 13, 16, 59, 59, 999), "week", refNow) &&
      range.inNewRange(postAtUtc(2026, 11, 13, 17, 0, 0, 0), "week", refNow) &&
      range.inNewRange(postAtUtc(2026, 11, 20, 16, 59, 59, 999), "week", refNow) &&
      !range.inNewRange(postAtUtc(2026, 11, 20, 17, 0, 0, 0), "week", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 20), "week", mon28Dec) &&
      range.inNewRange(curatedOn(2026, 12, 21), "week", mon28Dec) &&
      range.inNewRange(curatedOn(2026, 12, 27), "week", mon28Dec) &&
      !range.inNewRange(curatedOn(2026, 12, 28), "week", mon28Dec) &&
      !range.inNewRange(curatedOn(2026, 12, 27), "week", mon4Jan2027) &&
      range.inNewRange(curatedOn(2026, 12, 28), "week", mon4Jan2027) &&
      range.inNewRange(curatedOn(2027, 1, 3), "week", mon4Jan2027) &&
      !range.inNewRange(curatedOn(2027, 1, 4), "week", mon4Jan2027),
    "Last week is previous Monday-Sunday week 14-20 Dec 2026: 13 out, 14 and 20 in, 21 out; rolls weekly and across the year edge; visitor posts follow Asia/Jakarta day",
  );
  const jan2027 = Date.UTC(2027, 0, 15, 3, 0, 0); // 15 Jan 2027 Jakarta
  assert(
    range.previousJakartaYearMonth(refNow).year === 2026 &&
      range.previousJakartaYearMonth(refNow).month === 11 &&
      range.previousJakartaYearMonth(jan2027).year === 2026 &&
      range.previousJakartaYearMonth(jan2027).month === 12 &&
      !range.inNewRange(curatedOn(2026, 10, 31), "month", refNow) &&
      range.inNewRange(curatedOn(2026, 11, 1), "month", refNow) &&
      range.inNewRange(curatedOn(2026, 11, 30), "month", refNow) &&
      !range.inNewRange(curatedOn(2026, 12, 1), "month", refNow) &&
      range.inNewRange(curatedOn(2026, 12, 15), "month", jan2027) &&
      range.inNewRange(curatedOn(2026, 12, 31), "month", jan2027) &&
      !range.inNewRange(curatedOn(2026, 11, 30), "month", jan2027) &&
      !range.inNewRange(curatedOn(2027, 1, 1), "month", jan2027) &&
      !range.inNewRange(postAtUtc(2026, 9, 31, 16, 59, 59, 999), "month", refNow) &&
      range.inNewRange(postAtUtc(2026, 9, 31, 17, 0, 0, 0), "month", refNow) &&
      range.inNewRange(postAtUtc(2026, 10, 30, 16, 59, 59, 999), "month", refNow) &&
      !range.inNewRange(postAtUtc(2026, 10, 30, 17, 0, 0, 0), "month", refNow),
    "Last month is previous calendar month Nov 2026 only: 2026-10-31 out, 2026-11-01 and 2026-11-30 in, 2026-12-01 out; Jan 2027 means Dec 2026; visitor posts follow Asia/Jakarta midnight",
  );
  assert(
    range.inNewRange(curatedDaysAgo(0), "day", refNow) &&
      !range.inNewRange(curatedDaysAgo(0), "year", refNow) &&
      range.inNewRange(curatedOn(2025, 12, 31), "year", refNow) &&
      !range.inNewRange(curatedOn(2025, 12, 31), "month", refNow) &&
      !range.inNewRange(curatedOn(2025, 12, 31), "week", refNow) &&
      !range.inNewRange(curatedOn(2025, 12, 31), "day", refNow),
    "Last year is separate: current-year recent stories are not last year, and 2025 stories are not in recent ranges",
  );
  const unsorted = [
    { kind: "post", sortMs: refNow - 5_000, tag: "older" },
    { kind: "post", sortMs: refNow - 1_000, tag: "newest" },
    { kind: "post", sortMs: refNow - 5_000, tag: "older-tie" },
  ];
  assert(
    range.filterNewRange(unsorted, "day", refNow).map((s) => s.tag).join(",") ===
      "newest,older,older-tie",
    "range results are newest first and keep feed order on ties",
  );
  // Search narrows the base set first; counts and results must come
  // from that identical base so the numbers never mislead.
  const searchable = [
    { kind: "curated", sortMs: refDayMs - 4 * 86_400_000, title: "mangrove turtles" },
    { kind: "curated", sortMs: refDayMs - 40 * 86_400_000, title: "mangrove forest" },
    { kind: "post", sortMs: refNow - 3_600_000, title: "river turtles" },
    { kind: "post", sortMs: refNow - 10 * 86_400_000, title: "school garden" },
    { kind: "curated", sortMs: Date.UTC(2025, 5, 15), title: "mangrove archive" },
  ];
  const searchBase = searchable.filter((s) => s.title.includes("mangrove"));
  const searchCounts = range.newRangeCounts(searchBase, refNow);
  assert(
    ["all", "day", "week", "month", "year"].every(
      (key) =>
        searchCounts[key] ===
        range.filterNewRange(searchBase, key, refNow).length,
    ) &&
      searchCounts.day === 0 &&
      searchCounts.week === 1 &&
      searchCounts.month === 1 &&
      searchCounts.year === 1 &&
      searchCounts.all === 3,
    "search plus range: every count matches the cards that choice shows",
  );
  assert(
    range.NEW_RANGE_OPTIONS.map((o) => range.NEW_RANGE_LABELS.en[o.key]).join("|") ===
      "All newest|Last 24 hours|Last week|Last month|Last year" &&
      range.NEW_RANGE_OPTIONS.map((o) => range.NEW_RANGE_LABELS.id[o.key]).join("|") ===
        "Semua cerita terbaru|24 jam terakhir|Minggu kemarin|Bulan kemarin|Tahun kemarin",
    "range labels are exact in English and Indonesian",
  );
  assert(
    range.newRangeEmptyTitle("id", "day", false) ===
      "Belum ada cerita dalam 24 jam terakhir" &&
      range.newRangeEmptyTitle("en", "day", false) ===
        "No stories in the last 24 hours yet" &&
      range.newRangeEmptyTitle("en", "week", false) ===
        "No stories from last week yet" &&
      range.newRangeEmptyTitle("id", "week", false) ===
        "Belum ada cerita dari minggu kemarin" &&
      range.newRangeEmptyTitle("en", "week", true) ===
        "No matching stories from last week" &&
      range.newRangeEmptyTitle("id", "week", true) ===
        "Tidak ada cerita yang cocok dari minggu kemarin" &&
      range.newRangeEmptyTitle("en", "month", false) ===
        "No stories from last month yet" &&
      range.newRangeEmptyTitle("id", "month", false) ===
        "Belum ada cerita dari bulan kemarin" &&
      range.newRangeEmptyTitle("en", "month", true) ===
        "No matching stories from last month" &&
      range.newRangeEmptyTitle("id", "month", true) ===
        "Tidak ada cerita yang cocok dari bulan kemarin" &&
      range.newRangeEmptyTitle("en", "year", false) ===
        "No stories from last year yet" &&
      range.newRangeEmptyTitle("id", "year", false) ===
        "Belum ada cerita dari tahun kemarin" &&
      range.newRangeEmptyTitle("en", "year", true) ===
        "No matching stories from last year" &&
      range.newRangeEmptyTitle("id", "year", true) ===
        "Tidak ada cerita yang cocok dari tahun kemarin" &&
      range.NEW_RANGE_SEE_ALL.id === "Lihat semua cerita terbaru" &&
      range.NEW_RANGE_SEE_ALL.en === "See all newest stories",
    "empty range wording and see-all button are exact in both languages",
  );
  assert(
    range.newRangeEmptyText("id", "week", true).includes("Kata pencarian") &&
      range.newRangeEmptyText("id", "week", true).includes("minggu kemarin") &&
      range.newRangeEmptyText("en", "week", true).includes("search word") &&
      range.newRangeEmptyText("en", "week", true).includes("last-week") &&
      range.newRangeEmptyText("en", "year", true).includes("last-year range") &&
      range.newRangeEmptyText("id", "year", true).includes("rentang tahun kemarin") &&
      range.newRangeEmptyText("en", "year", false).includes("other years") &&
      range.newRangeEmptyText("id", "year", false).includes("tahun lain"),
    "empty state with a search word names both limits, not the range alone",
  );
  // Pressing a range choice glides to the first resulting story (or
  // the empty message). The wiring is pinned here so a later edit
  // cannot quietly drop the glide or move it onto opening the New
  // tab, typing a search, or switching language; the glide itself is
  // proven by pressing every choice in a real browser before deploy.
  const appSource = await readFile(join(root, "client/src/App.tsx"), "utf8");
  assert(
    appSource.includes("chooseNewRange(option.key, event.currentTarget)") &&
      appSource.includes('onClick={() => chooseNewRange("all")}') &&
      !appSource.includes("setNewRange(option.key)") &&
      !appSource.includes('setNewRange("all")'),
    "every range choice and the see-all button go through chooseNewRange, never a bare setNewRange",
  );
  assert(
    /function chooseNewRange\(next: NewRange/.test(appSource) &&
      appSource.includes("setNewRange(next);") &&
      appSource.includes("scrollToFeedStart(92)"),
    "chooseNewRange swaps the range, then glides to the feed start with a safe top gap",
  );
  assert(
    appSource.includes('feed?.querySelector(".post, .empty-card")') &&
      appSource.includes('const behavior = reducedMotion() ? "auto" : "smooth";'),
    "glide targets the first card or the empty card and honours prefers-reduced-motion",
  );
  assert(
    appSource.includes("onClick={() => setFilterAndShow(key, false)}") &&
      appSource.includes("onChange={(event) => setQuery(event.target.value)}") &&
      !/setFilterAndShow\([^)]*\)\s*\{[^}]*scrollToFeedStart/.test(appSource),
    "opening the New tab and typing a search carry no feed-start glide",
  );
  // Muiz underlined “Bounty 1627” in the last FAQ answer on 24 Dec
  // 2026: the exact phrase “poidh Base Bounty 1627” must be the link
  // in both languages, with the full sentence left word for word.
  const faqBountyPhrase = "poidh Base Bounty 1627";
  const faqBountyHref = "https://poidh.xyz/base/bounty/1627";
  assert(
    appSource.includes(
      '["What is this for?", "This page was built for poidh Base Bounty 1627: “Build a social feed that only shows good things happening in the world.”"]',
    ) &&
      appSource.includes('question === "What is this for?"') &&
      appSource.includes(
        "Last year means the previous calendar year only — during 2026, it shows stories dated in 2025, not the last 365 days.",
      ),
    "English FAQ keeps its exact sentence, enables the bounty link, and explains Last year as previous calendar year",
  );
  assert(
    appSource.includes(
      '["Untuk apa halaman ini?", "Halaman ini dibuat untuk poidh Base Bounty 1627: “Bangun umpan sosial yang hanya menampilkan hal baik yang terjadi di dunia.”"]',
    ) &&
      appSource.includes('question === "Untuk apa halaman ini?"') &&
      appSource.includes(
        "Tahun kemarin berarti tahun kalender sebelumnya saja — selama tahun 2026, pilihan itu menampilkan cerita bertanggal tahun 2025, bukan 365 hari terakhir.",
      ),
    "Indonesian FAQ keeps its exact sentence, enables the bounty link, and explains Tahun kemarin as previous calendar year",
  );
  assert(
    (appSource.match(/className="faq-bounty-link"/g) ?? []).length === 1 &&
      appSource.includes(`const bountyPhrase = "${faqBountyPhrase}";`) &&
      appSource.includes(`href="${faqBountyHref}"`) &&
      appSource.includes('target="_blank"') &&
      appSource.includes('rel="noopener noreferrer"'),
    "FAQ bounty phrase renders once as a safe new-tab link to bounty 1627",
  );
  assert(
    appSource.includes("answer.slice(0, bountyPhraseAt)") &&
      appSource.includes(
        "answer.slice(bountyPhraseAt + bountyPhrase.length)",
      ) &&
      !appSource.includes('<a\n          className="faq-card"'),
    "only the named FAQ phrase is linked, never the whole answer card",
  );
  const themeSource = await readFile(
    join(root, "client/src/theme.css"),
    "utf8",
  );
  assert(
    themeSource.includes(".faq-bounty-link{") &&
      themeSource.includes("text-decoration-line:underline") &&
      themeSource.includes("text-decoration-thickness:2px") &&
      themeSource.includes(".faq-bounty-link:focus-visible{"),
    "FAQ bounty link has a clear underline and visible keyboard focus",
  );
  // Muiz's final statistics note on 24 Dec 2026: STATISTICS LIVE with
  // the pulsing dot right of LIVE at top left, the live permanent-feed
  // story count at top right, 100% source-linked at bottom left, and
  // zero accounts needed at bottom right, in both languages.
  assert(
    appSource.includes(
      'hm1: "verified stories", hm2: "statistics", hm3: "source-linked", hm4: "accounts needed"',
    ) &&
      appSource.includes(
        'hm1: "cerita terverifikasi", hm2: "statistik", hm3: "tertaut ke sumber", hm4: "akun dibutuhkan"',
      ),
    "statistics phrase and story labels are exact in English and Indonesian",
  );
  assert(
    appSource.includes("<b>{stories.length}</b>") &&
      appSource.includes("<span>{pageText.hm1}</span>") &&
      appSource.includes("<b>100%</b>") &&
      appSource.includes("<span>{pageText.hm3}</span>") &&
      appSource.includes("<b>0</b>") &&
      appSource.includes("<span>{pageText.hm4}</span>"),
    "live story count, 100 percent source-linked, and zero accounts remain in the statistics grid",
  );
  assert(
    appSource.includes(
      'className={`hero-live${statisticsLive ? "" : " is-paused"}`}',
    ) &&
      appSource.includes(
        '<i className="hero-live-dot" aria-hidden="true" />',
      ) &&
      appSource.includes('? "LIVE"') &&
      appSource.indexOf('? "LIVE"') <
        appSource.indexOf(
          '<i className="hero-live-dot" aria-hidden="true" />',
        ) &&
      appSource.includes('? "JEDA"') &&
      appSource.includes(': "PAUSED"') &&
      appSource.includes("<span>{pageText.hm2}</span>") &&
      appSource.indexOf("<span>{pageText.hm2}</span>") <
        appSource.indexOf('? "LIVE"') &&
      appSource.includes('"Statistik aktif"') &&
      appSource.includes('"Live statistics"') &&
      appSource.includes('"Statistik jeda"') &&
      appSource.includes('"Statistics paused"'),
    "top-left cell reads STATISTICS LIVE with the dot right of LIVE only while active and PAUSED/JEDA otherwise",
  );
  const feedQuerySource = appSource.slice(
    appSource.indexOf("const feed = useQuery({"),
    appSource.indexOf("const data = feed.data;"),
  );
  assert(
    feedQuerySource.includes("queryFn: () => api.listFeed({ token })") &&
      feedQuerySource.includes("refetchInterval: 30_000") &&
      appSource.includes("const visitor = (data?.posts ?? []).map(visitorStory)") &&
      appSource.includes("const curated = CURATED.map(curatedStory)") &&
      appSource.includes("return [...visitor, ...curated].sort(") &&
      appSource.includes("<b>{stories.length}</b>"),
    "statistics count is permanent visitor posts plus curated stories from the 30-second feed refresh",
  );
  assert(
    appSource.includes("const statisticsLive =") &&
      appSource.includes("feed.dataUpdatedAt > 0") &&
      appSource.includes("feed.failureCount === 0") &&
      appSource.includes("feed.errorUpdatedAt <= feed.dataUpdatedAt") &&
      appSource.includes('feed.fetchStatus !== "paused"'),
    "LIVE requires a successful feed load and turns paused when refresh fails",
  );
  const heroMetaSource = appSource.slice(
    appSource.indexOf('<div className="hero-meta">'),
    appSource.indexOf('<div className="mosaic-frame"'),
  );
  assert(
    heroMetaSource.length > 0 &&
      heroMetaSource.indexOf("hero-live") <
        heroMetaSource.indexOf("<b>{stories.length}</b>") &&
      heroMetaSource.indexOf("<b>{stories.length}</b>") <
        heroMetaSource.indexOf("<b>100%</b>") &&
      heroMetaSource.indexOf("<b>100%</b>") <
        heroMetaSource.indexOf("<b>0</b>") &&
      !appSource.includes('hm2: "from Indonesia"') &&
      !appSource.includes('hm2: "dari Indonesia"') &&
      !heroMetaSource.includes(
        'stories.filter((s) => s.region === "id").length',
      ) &&
      !heroMetaSource.includes("<b>10</b>"),
    "statistics order is LIVE top left, story count top right, 100 percent bottom left, zero bottom right, with no 10 From Indonesia cell",
  );
  assert(
    themeSource.includes(
      ".hero-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))",
    ) &&
      themeSource.includes(
        ".hero-meta .hero-live{display:flex;flex-wrap:wrap;align-items:center;align-content:flex-start;column-gap:8px;row-gap:3px;min-height:46px;font-size:19px;line-height:1.08;letter-spacing:.025em}",
      ) &&
      themeSource.includes(".hero-live-dot{") &&
      themeSource.includes("animation:hero-live-pulse 2s ease-in-out infinite") &&
      themeSource.includes(
        "@keyframes hero-live-pulse{0%,100%{transform:scale(.92);opacity:.72;",
      ) &&
      themeSource.includes(
        "50%{transform:scale(1.12);opacity:1;box-shadow:0 0 0 6px rgba(53,181,88,0)}",
      ) &&
      !themeSource.includes(".hero-live span{animation") &&
      themeSource.includes(
        ".hero-live.is-paused .hero-live-dot{background:#9a958c;box-shadow:none;animation:none;opacity:1;transform:none}",
      ),
    "only the green dot pulses smoothly for two seconds; LIVE text stays still and paused dot is grey",
  );
  assert(
    themeSource.includes(
      ".ticker-track,.orbit-rotor,.orbit .sat,.hero-live-dot{animation:none}",
    ),
    "LIVE dot is still when reduced motion is preferred",
  );
  assert(
    appSource.includes("function placeWithoutCountry(place: string, country: string)") &&
      appSource.includes("placeWithoutCountry(\n                  reelViewer.place,") &&
      !appSource.includes(
        "{reelViewer.place} · {reelCountryLabel(reelViewer)}",
      ),
    "reel caption does not repeat the country already named in the reel header",
  );
  assert(
    appSource.includes(
      'feedHand: "showing only good news", feedH2: "The good-news timeline. Only good things."',
    ) &&
      appSource.includes(
        'feedHand: "hanya menampilkan kabar baik", feedH2: "Linimasa kabar baiknya. Hanya hal baik."',
      ) &&
      !appSource.includes("the 22 Dec 2026 harvest") &&
      !appSource.includes("panen 22 Des 2026") &&
      !appSource.includes("The feed. Nothing but good.") &&
      !appSource.includes("Umpannya. Tidak ada selain yang baik.") &&
      !appSource.includes("the latest good news") &&
      !appSource.includes("kabar baik terbaru") &&
      !appSource.includes("The feed. Only good things.") &&
      !appSource.includes("Umpannya. Hanya hal baik."),
    "feed heading reads showing only good news / hanya menampilkan kabar baik with the good-news timeline title, no old heading left",
  );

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
  async function page(path) {
    const response = await worker.fetch(new Request(`${base}${path}`), env);
    return {
      status: response.status,
      headers: response.headers,
      text: await response.text(),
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

  // Share preview and site identity on the home shell.
  const homePage = await page("/");
  assert(homePage.status === 200, "home page answers 200");
  assert(
    homePage.text.includes('property="og:title"') &&
      homePage.text.includes('property="og:image" content="http://localhost/og-image.png"') &&
      homePage.text.includes('property="og:image:width" content="1200"') &&
      homePage.text.includes('name="twitter:card" content="summary_large_image"') &&
      homePage.text.includes('rel="canonical" href="http://localhost/"'),
    "home head carries Open Graph, Twitter Card, and canonical",
  );
  assert(
    homePage.text.includes('href="/favicon.svg"') &&
      homePage.text.includes('href="/apple-touch-icon.png"') &&
      !homePage.text.includes('href="data:,"'),
    "home head names real favicons, never the empty one",
  );

  // Unique curated story address with server-side preview head.
  const curatedPage = await page("/story/curated-1");
  assert(curatedPage.status === 200, "curated story address answers 200");
  assert(
    curatedPage.text.includes("Hundreds release rescued animals back to the mangroves") &&
      curatedPage.text.includes('property="og:image" content="http://localhost/assets/story-1.jpg"') &&
      curatedPage.text.includes('rel="canonical" href="http://localhost/story/curated-1"') &&
      curatedPage.text.includes('property="og:type" content="article"'),
    "curated story head names its own title, photo, and canonical address",
  );
  const curatedPageId = await page("/story/curated-1?lang=id");
  assert(
    curatedPageId.text.includes("Ratusan orang melepas hewan hasil penyelamatan ke mangrove") &&
      curatedPageId.text.includes('property="og:locale" content="id_ID"'),
    "curated story head follows ?lang=id",
  );
  const slashRedirect = await worker.fetch(
    new Request(`${base}/story/curated-1/`),
    env,
  );
  assert(
    slashRedirect.status === 301 &&
      slashRedirect.headers.get("location") === "http://localhost/story/curated-1",
    "story address with trailing slash redirects to the canonical shape",
  );

  // Honest 404s: unknown path, unknown curated id, malformed story.
  for (const path of ["/alamat-tidak-ada", "/story/curated-99", "/story/abc", "/story/post-999999"]) {
    const missing = await page(path);
    assert(
      missing.status === 404 &&
        missing.text.includes("This story is not here") &&
        missing.text.includes('href="/"'),
      `unknown address ${path} answers a real 404 page with a way home`,
    );
  }

  const robots = await page("/robots.txt");
  assert(
    robots.status === 200 &&
      robots.text.includes("Allow: /") &&
      robots.text.includes("Disallow: /api/") &&
      robots.text.includes("Disallow: /photos/") &&
      robots.text.includes("Sitemap: http://localhost/sitemap.xml"),
    "robots.txt allows public pages and keeps API and visitor photos out",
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

  // Unique visitor-post address with its own preview head and photo.
  const postPage = await page(`/story/post-${permanent.json.id}`);
  assert(postPage.status === 200, "visitor post address answers 200");
  assert(
    postPage.text.includes("Uji postingan permanen") &&
      postPage.text.includes('property="og:image" content="http://localhost/photos/') &&
      postPage.text.includes(
        `rel="canonical" href="http://localhost/story/post-${permanent.json.id}"`,
      ),
    "visitor post head names its title, photo, and canonical address",
  );

  // Visitor text is escaped and truncated in the preview head.
  const evilTitle = '"><script>alert(1)</script> Kabar baik';
  const evil = await api("createPost", {
    ...contentArgs(tokenA, evilTitle, `${sourceBase}/good-news`),
    body: `Isi & <b>tebal</b> "kutip" ${"panjang ".repeat(35)}`,
  });
  assert(evil.status === 200, "post with hostile-looking text is stored as text");
  const evilPage = await page(`/story/post-${evil.json.id}`);
  assert(
    !evilPage.text.includes("<script>alert(1)</script>") &&
      evilPage.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;") &&
      !evilPage.text.includes("<b>tebal</b>"),
    "visitor title and body are HTML-escaped in the preview head",
  );
  const evilDescription = evilPage.text.match(
    /property="og:description" content="([^"]*)"/,
  )?.[1];
  assert(
    Boolean(evilDescription) && evilDescription.length <= 221,
    "visitor description is truncated for the preview head",
  );

  // Sitemap lists home, all 22 curated stories, and live visitor posts.
  const sitemap = await page("/sitemap.xml");
  assert(sitemap.status === 200, "sitemap.xml answers 200");
  assert(
    (sitemap.text.match(/\/story\/curated-/g) ?? []).length === 22 &&
      sitemap.text.includes(`http://localhost/story/post-${permanent.json.id}`) &&
      sitemap.text.includes(`http://localhost/story/post-${evil.json.id}`),
    "sitemap lists home stories and live visitor posts",
  );

  // Creator deletion removes the story address and its sitemap entry,
  // with no old title or photo left in the preview.
  const evilDeleted = await api("deletePost", { token: tokenA, id: evil.json.id });
  assert(evilDeleted.status === 200, "creator deletes the hostile-text post");
  const evilGone = await page(`/story/post-${evil.json.id}`);
  assert(
    evilGone.status === 404 &&
      !evilGone.text.includes("alert(1)") &&
      !evilGone.text.includes("Kabar baik"),
    "deleted post address answers 404 without its old title",
  );
  const sitemapAfter = await page("/sitemap.xml");
  assert(
    !sitemapAfter.text.includes(`/story/post-${evil.json.id}`) &&
      sitemapAfter.text.includes(`/story/post-${permanent.json.id}`),
    "sitemap drops the deleted post and keeps the live one",
  );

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
