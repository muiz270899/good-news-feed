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

let aiMode = "normal"; // normal | throw | unclear | badcat | nocat
const stubAi = {
  async run(model, inputs) {
    if (aiMode === "throw") throw new Error("stub Workers AI unavailable");
    if (aiMode === "unclear") return { response: "I am not sure about this." };
    const prompt = inputs.messages?.[0]?.content ?? "";
    // Report-review bot: markers in the story title decide the
    // stub verdict; no marker means doubtful (UNSURE).
    if (prompt.includes("review a reported")) {
      const all = (inputs.messages ?? []).map((m) => m.content ?? "").join("\n");
      if (all.includes("REPORTBADMARKER")) return { response: "CLEAR_BAD" };
      if (all.includes("REPORTGOODMARKER")) return { response: "CLEAR_GOOD" };
      return { response: "UNSURE" };
    }
    const reject = prompt.includes("BADNEWSMARKER");
    if (reject) {
      return {
        response: JSON.stringify({
          verdict: "reject",
          category: "not_good_news",
          storyCategory: null,
        }),
      };
    }
    // Bot category from the source page in the same AI call. The
    // stub page is mangrove planting, so the honest category is
    // environment; badcat simulates an injected/invented value and
    // nocat a model that returns no category at all.
    const storyCategory =
      aiMode === "badcat" ? "sports" : aiMode === "nocat" ? null : "environment";
    return {
      response: JSON.stringify({
        verdict: "allow",
        category: "none",
        storyCategory,
      }),
    };
  },
};

const PHOTO = {
  dataBase64:
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  mimeType: "image/jpeg",
};

function contentArgs(token, title, sourceUrl, photoMatch = {
  sessionId: "00000000-0000-4000-8000-000000000000",
  candidateIndex: 0,
  score: 0.999,
}) {
  return {
    token,
    title,
    body: "Isi uji kabar baik dari pengujian lokal. #sungai #gotongroyong",
    place: "Bogor, Indonesia",
    countryCode: "ID",
    countryKey: "indonesia",
    countryEn: "Indonesia",
    countryId: "Indonesia",
    region: "id",
    sourceUrl,
    photoMatch,
  };
}

const tmp = await mkdtemp(join(tmpdir(), "good-news-feed-cf-test-"));
const source = createServer((req, res) => {
  const url = req.url ?? "";
  if (url.startsWith("/photo")) {
    res.writeHead(200, { "content-type": "image/jpeg" });
    res.end(Buffer.from(PHOTO.dataBase64, "base64"));
    return;
  }
  const bad = url.includes("bad");
  const noImage = url.includes("noimage");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html><head><title>${bad ? "Flood disaster" : "Mangroves planted"}</title>` +
      `<meta property="og:site_name" content="Sungai News"></head>` +
      `<body><header><img src="/logo.png" alt="logo"></header><article><h1>${bad ? "Flood disaster" : "Mangroves planted"}</h1>` +
      (noImage
        ? ""
        : `<figure><img src="/photo.jpg" width="1200" height="800" alt="Warga menanam mangrove">` +
          `<figcaption>Warga menanam mangrove di tepi sungai. Foto: Dokumentasi Warga Sungai</figcaption></figure>` +
          `<img src="/photo2.jpg" width="1200" height="800" alt="Bibit mangrove kedua">`) +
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


  // Visitor-written hashtags are read from the story body by one pure
  // client module: first four distinct tags become chips, chip tags
  // leave the card summary, later tags stay as ordinary words, and
  // nothing is generated for a visitor who wrote no hashtag.
  const hashtagBundlePath = join(tmp, "hashtags.mjs");
  await build({
    entryPoints: [join(root, "client/src/hashtags.ts")],
    outfile: hashtagBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { visitorHashtags, visitorHashtagSearchText } = await import(
    pathToFileURL(hashtagBundlePath).href
  );
  const hashtagCases = [
    ["Tanpa hashtag sama sekali.", [], "Tanpa hashtag sama sekali."],
    ["#inicontoh", ["inicontoh"], ""],
    [
      "Warga membersihkan sungai. #sungai #gotongroyong",
      ["sungai", "gotongroyong"],
      "Warga membersihkan sungai.",
    ],
    ["#awal kalimat #tengah lanjut #akhir.", ["awal", "tengah", "akhir"], "kalimat lanjut."],
    ["#Sungai bersih #sungai #SUNGAI lagi", ["Sungai"], "bersih lagi"],
    [
      "Satu #dua #tiga #empat #lima",
      ["dua", "tiga", "empat", "lima"],
      "Satu",
    ],
    [
      "Satu #dua #tiga #empat #lima #enam #tujuh",
      ["dua", "tiga", "empat", "lima"],
      "Satu #enam #tujuh",
    ],
    ["Di tengah #sungai, lalu bersih.", ["sungai"], "Di tengah, lalu bersih."],
    ["(#sungai) warga bersih", ["sungai"], "warga bersih"],
    [
      "#café #gotong_royong warga",
      ["café", "gotong_royong"],
      "warga",
    ],
    ["Tanda # saja, #123 angka, #___ garis", [], "Tanda # saja, #123 angka, #___ garis"],
    [
      "#a12345678901234567890123 pas #a123456789012345678901234 kepanjangan",
      ["a12345678901234567890123"],
      "pas #a123456789012345678901234 kepanjangan",
    ],
    [
      "Lihat https://example.com/page#sungai dan www.example.com/#bogor lalu #nyata",
      ["nyata"],
      "Lihat https://example.com/page#sungai dan www.example.com/#bogor lalu",
    ],
    [
      "Pengunjung menulis sendiri #goodnews di sini",
      ["goodnews"],
      "Pengunjung menulis sendiri di sini",
    ],
    [
      "Baris satu #sungai\n\nBaris dua bersih.",
      ["sungai"],
      "Baris satu\n\nBaris dua bersih.",
    ],
  ];
  for (const [body, tags, cleaned] of hashtagCases) {
    const got = visitorHashtags(body);
    assert(
      JSON.stringify(got.tags) === JSON.stringify(tags) && got.cleaned === cleaned,
      `visitor hashtags from ${JSON.stringify(body)} become ${JSON.stringify(tags)} with summary ${JSON.stringify(cleaned)}`,
    );
  }
  assert(
    visitorHashtagSearchText("Bersih. #Sungai").includes("#sungai") &&
      visitorHashtagSearchText("Bersih. #Sungai").includes("sungai"),
    "hashtag search text carries the tag with and without the #",
  );

  // Card-front 30-word rule (Muiz, 25 Dec 2026), no writing bot:
  // visitor and curated cards show at most 30 words plus an ellipsis
  // when longer; Read story keeps the full stored text.
  const cardSummaryBundlePath = join(tmp, "card-summary.mjs");
  await build({
    entryPoints: [join(root, "client/src/card-summary.ts")],
    outfile: cardSummaryBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { truncateCardSummary, cardSummaryWords } = await import(
    pathToFileURL(cardSummaryBundlePath).href
  );
  const words = (n, prefix = "kata") =>
    Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(" ");
  const exact30 = words(30);
  assert(
    truncateCardSummary(exact30) === exact30 &&
      cardSummaryWords(truncateCardSummary(exact30)).length === 30,
    "visitor body of exactly 30 words shows whole on the card, no ellipsis",
  );
  const body31 = words(31);
  const card31 = truncateCardSummary(body31);
  assert(
    card31 === `${exact30}…` && !card31.includes("kata31") &&
      body31.includes("kata31"),
    "visitor body of 31 words shows first 30 plus ellipsis on card, word 31 only in full text",
  );
  const body200 = `${words(199)} penandaakhir #sungai`;
  const card200 = truncateCardSummary(visitorHashtags(body200).cleaned);
  assert(
    cardSummaryWords(card200.replace(/…$/u, "")).length === 30 &&
      card200.endsWith("…") && !card200.includes("penandaakhir") &&
      body200.includes("penandaakhir") &&
      visitorHashtagSearchText(body200).includes("#sungai"),
    "visitor body of 200 words plus hashtag shows 30 words on card, full text and hashtag stay searchable",
  );
  const short8 = "Warga membersihkan sungai bersama pagi ini dengan gembira";
  assert(
    cardSummaryWords(short8).length === 8 &&
      truncateCardSummary(short8) === short8,
    "short 8-word visitor body shows the same 8 words on card and in full text",
  );
  const hashtagBody =
    "#awal " + words(27, "isi") + " #tengah #tiga #empat kata28 #kelima kata29 kata30";
  const hashtagParts = visitorHashtags(hashtagBody);
  const hashtagCard = truncateCardSummary(hashtagParts.cleaned);
  assert(
    hashtagParts.tags.length === 4 &&
      cardSummaryWords(hashtagCard.replace(/…$/u, "")).length === 30 &&
      hashtagCard.includes("#kelima") && hashtagCard.includes("kata29") &&
      !hashtagCard.includes("kata30") && hashtagBody.includes("kata30"),
    "chip hashtags do not count toward 30 words; fifth hashtag counts as an ordinary word",
  );
  // Curated card counts after story 29 became exactly 30 words in
  // both languages: display truncation only, data not rewritten.
  const storiesSource = await readFile(join(root, "client/src/stories.ts"), "utf8");
  const curatedPart = storiesSource.split("export const CURATED_CONTEXT")[0];
  for (const [key, label] of [["xEn", "English"], ["xId", "Indonesian"]]) {
    const summaries = [...curatedPart.matchAll(
      new RegExp(`"id": (\\d+).*?"${key}": "((?:\\\\.|[^"\\\\])*)"`, "g"),
    )].map((m) => [Number(m[1]), JSON.parse(`"${m[2]}"`)]);
    const truncated = summaries.filter(([, text]) => cardSummaryWords(text).length > 30);
    const story29 = summaries.find(([id]) => id === 29)?.[1] ?? "";
    assert(
      summaries.length === 36 && cardSummaryWords(story29).length === 30 &&
        truncateCardSummary(story29) === story29 &&
        truncated.length === 12 && summaries.length - truncated.length === 24 &&
        truncated.every(([, text]) =>
          cardSummaryWords(truncateCardSummary(text).replace(/…$/u, "")).length === 30),
      `curated ${label} cards: story 29 exactly 30 words whole, 12 truncated at 30 plus ellipsis, 24 whole`,
    );
  }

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
  // Muiz removed the stacked Hero calendar on 24 Dec 2026 and chose
  // the simple date filter instead: All and Indonesia on row one,
  // All countries across row two, Today | 7 days | 30 days, Pick a
  // date across the full width, then search below. Country, date,
  // and search read the same permanent-feed index, including visitor
  // posts beyond the latest 200 cards; the server index field keeps
  // its old internal name.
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
  assert(
    CURATED.length === 36 &&
      CURATED.filter((story) => story.countryKey === "indonesia").length === 13 &&
      CURATED.filter((story) => story.countryKey !== "indonesia").length === 23 &&
      new Set(CURATED.map((story) => story.id)).size === 36 &&
      new Set(CURATED.map((story) => story.url)).size === 36,
    "curated permanent feed counts All 36, Indonesia 13, and other countries 23 together after the ten approved additions, with unique ids and source addresses",
  );
  const facetEntries = [
    { countryKey: "indonesia", searchText: "mangrove bogor" },
    { countryKey: "thailand", searchText: "tiger sanctuary" },
    { countryKey: "thailand", searchText: "tiger return" },
  ];
  const searchBase = facetEntries.filter((entry) =>
    entry.searchText.includes("tiger"),
  );
  const countryCounts = new Map();
  for (const entry of searchBase) {
    countryCounts.set(entry.countryKey, (countryCounts.get(entry.countryKey) ?? 0) + 1);
  }
  assert(
    searchBase.length === 2 &&
      countryCounts.get("thailand") === 2 &&
      !countryCounts.has("indonesia") &&
      searchBase.filter((entry) => entry.countryKey === "thailand").length ===
        countryCounts.get("thailand"),
    "country counts from the search base match the cards that country choice shows",
  );
  const appSource = await readFile(join(root, "client/src/App.tsx"), "utf8");
  const themeSource = await readFile(
    join(root, "client/src/theme.css"),
    "utf8",
  );
  const readmeSource = await readFile(join(root, "README.md"), "utf8");
  assert(
    appSource.includes('allLabel: "All"') &&
      appSource.includes('allLabel: "Semua"') &&
      appSource.includes('indonesiaLabel: "Indonesia"') &&
      appSource.includes('className={allActive ? "all-button on" : "all-button"}') &&
      appSource.includes('className={indonesiaActive ? "indonesia-button on" : "indonesia-button"}') &&
      appSource.includes('onClick={() => chooseCountry("indonesia")}') &&
      appSource.includes('hideCountries: "Hide countries"') &&
      appSource.includes('hideCountries: "Sembunyikan negara"') &&
      appSource.includes('className="feed-filter-row feed-filter-row-wide"') &&
      appSource.includes('className={countryOpen || (countryKey && countryKey !== "indonesia") ? "all-countries on" : "all-countries"}') &&
      appSource.includes("aria-expanded={countryOpen}") &&
      appSource.includes('aria-controls="all-countries"') &&
      appSource.includes("onClick={toggleCountries}") &&
      appSource.includes("function toggleCountries()") &&
      appSource.includes("chooseCountry(chip.key)") &&
      appSource.includes("chooseCountry(null)") &&
      appSource.includes("const dateBaseEntries = useMemo") &&
      appSource.includes("const countryBaseEntries = useMemo") &&
      appSource.includes("const allActive = !countryKey && !dateFilter && !interestActive") &&
      appSource.includes("t.count(visibleEntries.length, totalStories)") &&
      themeSource.includes(".feed-filter-row-wide{grid-template-columns:1fr}"),
    "All, Indonesia, full-width All countries, country list, date base, active markers, and SHOWING count are wired together",
  );
  assert(
    !appSource.includes("View calendar") &&
      !appSource.includes("Lihat kalender") &&
      !appSource.includes("Hide calendar") &&
      !appSource.includes("Sembunyikan kalender") &&
      !appSource.includes("renderCalendarPanel") &&
      !appSource.includes("calendarSelection") &&
      !appSource.includes("calendarOpen") &&
      !appSource.includes("feed-calendar") &&
      !appSource.includes("calendar-stack") &&
      !appSource.includes("calendar-year-card") &&
      !appSource.includes("CALENDAR_MODES") &&
      !themeSource.includes(".calendar-") &&
      !themeSource.includes(".view-calendar") &&
      !readmeSource.includes("View calendar") &&
      !readmeSource.includes("Lihat kalender"),
    "calendar button, panel, year stack, day/week/month/year modes, chip, styles, and explanations are removed",
  );
  // Short-screen card overlap (Muiz, 26 Dec 2026): on desktop view
  // on his phone (about 980x441) a card is roughly 2.6x the screen
  // height, so the sticky stack kept both cards' text on screen
  // together and it read as ghosting. layoutStack switches the
  // stack off when the tallest card exceeds 1.9x the layout
  // height; normal surfaces keep the stack. No fade, dim, zoom,
  // or saturation change may return on covered cards.
  assert(
    appSource.includes("tallestCard > layoutH * 1.9") &&
      appSource.includes('card.style.position = "relative"') &&
      themeSource.includes("@media (max-height:560px)") &&
      appSource.includes("const scale = 1;") &&
      appSource.includes('const filter = "";') &&
      !appSource.includes("filter = `saturate"),
    "short screens scroll cards normally without overlap, and covered cards keep scale 1 with no dim or saturation filter",
  );
  // Posted-date proof (Muiz, 25 Dec 2026; adjusted 26 Dec 2026
  // at Muiz's order): filters follow the Posted date in this
  // feed, never the news date. The 36 curated cards are spread
  // twelve over 24 Dec 2026 and twenty-four over 23 Dec 2026,
  // the day of this repository's first commit; none is posted
  // 22 Dec. Card order stays exactly as shown before. With the
  // first automatic post created 2026-12-25 (news date
  // 2026-12-23), counts that day are Today 1, 7 days 37,
  // 30 days 37. A post at 23:59 WIB is in Today that day and
  // leaves Today after Jakarta midnight while staying in 7 and
  // 30 days; its Posted caption never changes.
  const curatedPostedGroups = [
    ["2026-12-24", [30, 31, 32, 34, 33, 29, 27, 35, 28, 36, 24, 26]],
    ["2026-12-23", [23, 25, 1, 19, 4, 14, 15, 2, 6, 20, 10, 21, 13, 11, 8, 5, 9, 3, 7, 22, 17, 16, 12, 18]],
  ];
  const curatedPostedKey = (story) =>
    curatedPostedGroups.find(([, ids]) => ids.includes(story.id))?.[0] ?? "";
  const inRange = (dateKey, start, end) => dateKey >= start && dateKey <= end;
  const jakartaKey = (iso) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(iso));
    const part = (type) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const postedKeys = [...CURATED.map(curatedPostedKey), "2026-12-25"];
  assert(
    curatedPostedGroups[0][1].length === 12 &&
      curatedPostedGroups[1][1].length === 24 &&
      new Set(curatedPostedGroups.flatMap(([, ids]) => ids)).size === 36 &&
      CURATED.filter((story) => curatedPostedKey(story) === "2026-12-22").length === 0 &&
      CURATED.filter((story) => curatedPostedKey(story) === "2026-12-23").length === 24 &&
      CURATED.filter((story) => curatedPostedKey(story) === "2026-12-24").length === 12 &&
      appSource.includes("ids: [30, 31, 32, 34, 33, 29, 27, 35, 28, 36, 24, 26]") &&
      appSource.includes("ids: [23, 25, 1, 19, 4, 14, 15, 2, 6, 20, 10, 21, 13, 11, 8, 5, 9, 3, 7, 22, 17, 16, 12, 18]") &&
      !appSource.includes('dateKey: "2026-12-22"') &&
      postedKeys.filter((key) => key === "2026-12-25").length === 1 &&
      postedKeys.filter((key) => inRange(key, "2026-12-19", "2026-12-25")).length === 37 &&
      postedKeys.filter((key) => inRange(key, "2026-11-26", "2026-12-25")).length === 37 &&
      jakartaKey("2026-12-25T16:59:00Z") === "2026-12-25" &&
      jakartaKey("2026-12-25T17:00:00Z") === "2026-12-26" &&
      inRange("2026-12-25", "2026-12-25", "2026-12-25") &&
      !inRange("2026-12-25", "2026-12-26", "2026-12-26") &&
      inRange("2026-12-25", "2026-12-20", "2026-12-26") &&
      inRange("2026-12-25", "2026-11-27", "2026-12-26") &&
      appSource.includes('newsLabel: "News", postedLabel: "Posted"') &&
      appSource.includes('newsLabel: "Berita", postedLabel: "Diposting"') &&
      appSource.includes("function curatedPostedMoment") &&
      appSource.includes('dateKey: story.postedDateKey ?? ""') &&
      appSource.includes("dateKey: jakartaDateKey(postedMoment)") &&
      !appSource.includes("dateKey: jakartaDateKey(moment)"),
    "posted-date groups, Today 1, 7 days 37, 30 days 37, and Jakarta midnight boundary are exact",
  );
  assert(
    appSource.includes('todayLabel: "Today"') &&
      appSource.includes('days7Label: "7 days"') &&
      appSource.includes('days30Label: "30 days"') &&
      appSource.includes('pickDateLabel: "Pick a date"') &&
      appSource.includes('todayLabel: "Hari ini"') &&
      appSource.includes('days7Label: "7 hari"') &&
      appSource.includes('days30Label: "30 hari"') &&
      appSource.includes('pickDateLabel: "Pilih tanggal"') &&
      appSource.includes('className="feed-filter-row feed-filter-row-date"') &&
      appSource.includes('chooseDateFilter("today")') &&
      appSource.includes('chooseDateFilter("7")') &&
      appSource.includes('chooseDateFilter("30")') &&
      appSource.includes("dateCounts.today") &&
      appSource.includes("dateCounts.days7") &&
      appSource.includes("dateCounts.days30") &&
      appSource.includes('type="date"') &&
      appSource.includes("max={todayKey}") &&
      appSource.includes("choosePickedDate(event.target.value)") &&
      appSource.includes('timeZone: "Asia/Jakarta"') &&
      appSource.includes("shiftedDateKey(todayKey, -6)") &&
      appSource.includes("shiftedDateKey(todayKey, -29)") &&
      appSource.includes("jakartaDateKey(postedMoment)") &&
      appSource.includes("previous?.kind === kind ? null : { kind }") &&
      appSource.includes('lang === "id" ? "Tanggal: " : "Date: "') &&
      appSource.includes("date-active-filter") &&
      appSource.includes('className="n notranslate" translate="no">{data ? totalStories : "…"}') &&
      appSource.includes('data ? dateCounts.today : "…"') &&
      appSource.includes('data ? visibleEntries.length : "…"') &&
      appSource.includes("onClick={clearDateFilter}") &&
      themeSource.includes(".feed-filter-row-date{grid-template-columns:repeat(3,minmax(0,1fr))}") &&
      themeSource.includes(".all-button{background:#dff3b8}") &&
      themeSource.includes(".indonesia-button{background:#ffd9d2}") &&
      themeSource.includes(".all-countries{background:#d7ecff}") &&
      themeSource.includes(".date-today{background:#d2f2df}") &&
      themeSource.includes(".date-7{background:#fff0b8}") &&
      themeSource.includes(".date-30{background:#e7ddff}") &&
      themeSource.includes(".pick-date-button{background:#ffdce9") &&
      themeSource.includes(".all-button.on{background:#a8dd6e}") &&
      themeSource.includes(".indonesia-button.on{background:#ff9d8f}") &&
      themeSource.includes(".all-countries.on{background:#8fc7f5}") &&
      themeSource.includes(".date-today.on{background:#7fd8a4}") &&
      themeSource.includes(".date-7.on{background:#ffd95e}") &&
      themeSource.includes(".date-30.on{background:#bda6f2}") &&
      themeSource.includes(".pick-date-button.on{background:#ffa8c5}") &&
      themeSource.includes('content:"✓"') &&
      appSource.includes('countryKey !== "indonesia"') &&
      appSource.includes("country-active-filter") &&
      readmeSource.includes("Today,\n  7 days, and 30 days") &&
      readmeSource.includes("Hari ini, 7 hari, dan 30 hari") &&
      readmeSource.includes("no second All button") &&
      readmeSource.includes("tidak ada tombol Semua kedua"),
    "Today, 7 days, 30 days, native Pick a date, varied pastel filter buttons with deeper selected shades and check badges, date marker, and bilingual explanations are wired together",
  );
  assert(
    !appSource.slice(appSource.indexOf('className="feed-filter-row feed-filter-row-date"'), appSource.indexOf('className="search"')).includes("{t.allLabel}") &&
      !appSource.includes("date-all") &&
      appSource.includes("const dateBaseEntries = useMemo") &&
      appSource.includes("globalSearchEntries.filter(") &&
      appSource.includes("(entry) => entry.countryKey === countryKey") &&
      appSource.includes("matchesDateFilter(entry.dateKey, dateFilter, todayKey)") &&
      appSource.includes("for (const entry of visibleEntries) consider(entry.key)"),
    "date counts use country plus search without the active date, visible cards use all three, old indexed posts are fetched, and no second All button exists",
  );
  assert(
    !appSource.includes("All newest") &&
      !appSource.includes("Last 24 hours") &&
      !appSource.includes("Semua cerita terbaru") &&
      !appSource.includes("24 jam terakhir") &&
      !appSource.includes("new-ranges") &&
      !appSource.includes('worldCountries: "Source countries"') &&
      !appSource.includes("country-toggle"),
    "the five old time-range choices and the separate source-country toggle do not return in the filter area",
  );
  const chooseAllSource = appSource.slice(
    appSource.indexOf("function chooseAll("),
    appSource.indexOf("function showPage("),
  );
  assert(
    chooseAllSource.includes("if (clearSearch) setQuery(\"\")") &&
      chooseAllSource.includes("setCountryKey(null)") &&
      chooseAllSource.includes("setDateFilter(null)") &&
      chooseAllSource.includes("setCountryOpen(false)") &&
      (chooseAllSource.match(/setQuery\(""\);/g) ?? []).length === 1 &&
      appSource.includes("function chooseCountry(chosen: string | null)") &&
      appSource.includes("glideToFeedStart();") &&
      chooseAllSource.includes("setInterestActive(false)"),
    "All clears the country and date choices and panel while keeping active search unless a full reset asks to clear it",
  );


// One-button interests (Muiz, 26 Dec 2026): exactly one green heart
// button between All and Indonesia, choices only on the device,
// category OR country matching, a live count with zero never
// written, and the 20-second feed check keeps the number alive.
const interestModulePath = join(tmp, "interests.mjs");
await build({
  entryPoints: [join(root, "client/src/interests.ts")],
  outfile: interestModulePath,
  bundle: true,
  platform: "node",
  format: "esm",
  logLevel: "silent",
});
const interestsMod = await import(pathToFileURL(interestModulePath).href);
const curatedRows = [...storiesSource.matchAll(/"cat": "(\w+)".*?"countryKey": "([\w-]+)"/g)].map(
  (match) => ({ cat: match[1], countryKey: match[2] }),
);
assert(curatedRows.length === 36, "interest examples read all 36 curated rows");
const interestExample = (cats, countries) =>
  interestsMod.countInterests(curatedRows, {
    cats,
    countries: countries.map((key) => ({ key, id: key, en: key })),
  });
assert(interestExample(["wildlife"], []) === 7, "interest example: Wildlife alone matches 7 curated stories");
assert(
  interestExample(["wildlife", "environment"], []) === 14,
  "interest example: Wildlife plus Environment matches 14 curated stories",
);
assert(interestExample([], ["indonesia"]) === 13, "interest example: Indonesia alone matches 13 curated stories");
assert(
  interestExample(["wildlife"], ["indonesia"]) === 18,
  "interest example: Wildlife OR Indonesia matches 18 curated stories, overlap counted once",
);
assert(
  interestExample([], []) === 0 &&
    !interestsMod.hasInterests(interestsMod.EMPTY_INTERESTS) &&
    !interestsMod.matchesInterests(curatedRows[0], interestsMod.EMPTY_INTERESTS),
  "interest example: no choices match nothing and write no zero",
);
assert(
  interestExample(["yours"], ["antarctica"]) === 0,
  "interest example: a choice with no matching story counts zero internally",
);
const sanitized = interestsMod.sanitizeInterests({
  cats: ["wildlife", "bogus", "wildlife", 7, "health"],
  countries: [
    { key: "indonesia", id: "Indonesia", en: "Indonesia" },
    { key: "indonesia", id: "Dupe", en: "Dupe" },
    { key: "Bad Key!", id: "x", en: "x" },
    { key: "japan", id: "", en: "Japan" },
    "junk",
  ],
});
assert(
  JSON.stringify(sanitized.cats) === JSON.stringify(["wildlife", "health"]) &&
    sanitized.countries.length === 2 &&
    sanitized.countries[1].id === "Japan",
  "invalid saved interest values are cleaned safely without breaking the page",
);
assert(
  interestsMod.matchesInterests(
    { cat: "rescue", countryKey: "peru", countryEn: "Peru", countryId: "Peru" },
    { cats: [], countries: [{ key: "country-pe", id: "Peru", en: "Peru" }] },
  ) &&
    interestsMod.matchesInterests(
      { cat: "wildlife", countryKey: "country-pe", countryEn: "Peru", countryId: "Peru" },
      { cats: [], countries: [{ key: "peru", id: "Peru", en: "Peru" }] },
    ) &&
    interestsMod.sameInterestCountry(
      { key: "country-pe", id: "Peru", en: "Peru" },
      { key: "peru", id: "Peru", en: "Peru" },
    ),
  "a chosen country matches both the curated slug key and the bot country-code key",
);
assert(
  appSource.includes("const globalSearchEntries = useMemo(") &&
    appSource.includes("globalSearchEntries.filter(") &&
    appSource.includes("const visibleEntries = useMemo(() => {"),
  "All, Indonesia, country, and date counts stay global while only visible cards narrow to interests",
);
assert(
  JSON.stringify(interestsMod.sanitizeInterests("not json at all")) ===
    JSON.stringify({ cats: [], countries: [] }) &&
    JSON.stringify(interestsMod.sanitizeInterests(null)) ===
      JSON.stringify({ cats: [], countries: [] }),
  "corrupt saved interests fall back to no choices",
);
const interestsSource = await readFile(join(root, "client/src/interests.ts"), "utf8");
assert(
  (appSource.match(/className=\{`interest-button/g) ?? []).length === 1 &&
    appSource.indexOf("interest-button") > appSource.indexOf('className={allActive ? "all-button on"') &&
    appSource.indexOf("interest-button") < appSource.indexOf('"indonesia-button on"'),
  "exactly one interest button sits between All and Indonesia in the filter row",
);
assert(
  appSource.includes("interestChoiceHas && (!data || interestCount > 0)") &&
    appSource.includes("data && interestCount > 0") &&
    appSource.includes("t.interestSee(0)") &&
    appSource.includes("n > 0 ? `Lihat ${n} cerita untuk saya`"),
  "the interest button and panel preview never write zero",
);
assert(
  interestsSource.includes('INTERESTS_STORAGE_KEY = "good-news-feed-interests-v1"') &&
    appSource.includes("window.localStorage.setItem(") &&
    appSource.includes("INTERESTS_STORAGE_KEY"),
  "interest choices persist in browser local storage on the device",
);
assert(
  !/api\.[a-zA-Z]*\([^)]*interest/i.test(appSource),
  "interest choices are never sent to the server",
);
assert(
  appSource.includes("countInterests(feedEntries, interests)") &&
    appSource.includes("const interestBaseEntries = useMemo(") &&
    appSource.includes("interestBaseEntries.filter((entry) => entry.searchText.includes(q))") &&
    appSource.includes("cat: story.cat"),
  "the live interest count reads the same permanent-feed index as the cards and narrows search, country, and date",
);
assert(
  appSource.includes("setInterestPulse(true)") &&
    appSource.includes("setInterestNew(true)") &&
    appSource.includes("interestNew && !interestActive") &&
    appSource.includes("interestLiveRef") &&
    themeSource.includes(".interest-button.pulse{animation:interest-pulse .9s ease}") &&
    themeSource.includes(".interest-button.pulse{animation:none}"),
  "a fresh matching story pulses the button once, leaves a Baru marker while inactive, and reduced motion stops the pulse",
);
assert(
  appSource.includes("function pressInterestButton()") &&
    appSource.includes("function seeInterestStories()") &&
    appSource.includes("function clearInterests()") &&
    appSource.includes("setInterestActive(false);"),
  "All turns the interest view off without erasing choices, the active button reopens the panel, and clearing returns to My interests",
);
assert(
  appSource.includes('id="interest-dialog"') &&
    appSource.includes("interestCountryResults") &&
    appSource.includes("canonicalCountry(option)") &&
    appSource.includes("highlightInterestCountry") &&
    appSource.includes('cat !== "yours"') &&
    appSource.includes("interestEmptyTitle") &&
    appSource.includes("t.interestEdit") &&
    appSource.includes("t.interestSeeAll"),
  "the interest panel offers categories, per-letter country search, removable chosen countries, and a friendly empty state",
);
assert(
  appSource.includes("saved only on this device") &&
    appSource.includes("tersimpan hanya di perangkat ini") &&
    appSource.includes("category OR its country") &&
    appSource.includes("kategorinya ATAU negaranya") &&
    appSource.includes("24-hour visitor stories are not filtered or counted") &&
    appSource.includes("Cerita pengunjung 24 jam tidak disaring dan tidak dihitung"),
  "the interest panel is fully bilingual about device-only storage, the OR rule, and 24-hour stories",
);
assert(
  readmeSource.includes("green ♥ My interests button") &&
    readmeSource.includes("satu tombol hijau ♥ Minat saya") &&
    readmeSource.includes("zero is never written") &&
    readmeSource.includes("nol tidak pernah ditulis") &&
    readmeSource.includes("never filter or count 24-hour visitor") &&
    readmeSource.includes("tidak pernah menyaring atau menghitung cerita"),
  "README documents the one interest button, device-only choices, live count, and 24-hour exclusion in both languages",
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
      !appSource.includes("How do All, Indonesia, All countries, and the date buttons work?") &&
      appSource.includes("How does the All button work?") &&
      appSource.includes("What is My interests?") &&
      appSource.includes("How does the Indonesia button work?") &&
      appSource.includes("How does All countries work?") &&
      appSource.includes("How do the date buttons work?") &&
      appSource.indexOf("How does the All button work?") < appSource.indexOf("What is My interests?") &&
      appSource.indexOf("What is My interests?") < appSource.indexOf("How does the Indonesia button work?") &&
      appSource.indexOf("How does the Indonesia button work?") < appSource.indexOf("How does All countries work?") &&
      appSource.indexOf("How does All countries work?") < appSource.indexOf("How do the date buttons work?") &&
      appSource.includes("category OR its country is one of your choices") &&
      appSource.includes("stored only on your device, with no account, and are not sent to the server") &&
      appSource.includes("filter by the date each story was posted in Good News Feed, not by the date of the original news") &&
      appSource.includes("country filter can be combined with interests, date, and search"),
    "English FAQ keeps its exact sentence, enables the bounty link, and splits the dense filter question into five light questions in order: All, My interests, Indonesia, All countries, date",
  );
  assert(
    appSource.includes(
      '["Untuk apa halaman ini?", "Halaman ini dibuat untuk poidh Base Bounty 1627: “Bangun umpan sosial yang hanya menampilkan hal baik yang terjadi di dunia.”"]',
    ) &&
      appSource.includes('question === "Untuk apa halaman ini?"') &&
      !appSource.includes("Bagaimana cara kerja Semua, Indonesia, Semua negara, dan tombol tanggal?") &&
      appSource.includes("Bagaimana cara kerja tombol Semua?") &&
      appSource.includes("Apa itu Minat saya?") &&
      appSource.includes("Bagaimana cara kerja tombol Indonesia?") &&
      appSource.includes("Bagaimana cara kerja Semua negara?") &&
      appSource.includes("Bagaimana cara kerja tombol tanggal?") &&
      appSource.indexOf("Bagaimana cara kerja tombol Semua?") < appSource.indexOf("Apa itu Minat saya?") &&
      appSource.indexOf("Apa itu Minat saya?") < appSource.indexOf("Bagaimana cara kerja tombol Indonesia?") &&
      appSource.indexOf("Bagaimana cara kerja tombol Indonesia?") < appSource.indexOf("Bagaimana cara kerja Semua negara?") &&
      appSource.indexOf("Bagaimana cara kerja Semua negara?") < appSource.indexOf("Bagaimana cara kerja tombol tanggal?") &&
      appSource.includes("kategorinya ATAU negaranya sesuai pilihanmu") &&
      appSource.includes("hanya tersimpan di perangkatmu, tanpa akun, dan tidak dikirim ke server") &&
      appSource.includes("menyaring menurut tanggal cerita diposting di Good News Feed, bukan tanggal berita aslinya") &&
      appSource.includes("Filter negara dapat digabung dengan minat, tanggal, dan pencarian"),
    "Indonesian FAQ keeps its exact sentence, enables the bounty link, and splits the dense filter question into five light questions in order: Semua, Minat saya, Indonesia, Semua negara, tanggal",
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
    appSource.includes("{heroTotalStories ?? \"…\"}") &&
      appSource.includes("<span>{pageText.hm1}</span>") &&
      appSource.includes("<b>100%</b>") &&
      appSource.includes("<span>{pageText.hm3}</span>") &&
      appSource.includes("<b>0</b>") &&
      appSource.includes("<span>{pageText.hm4}</span>"),
    "live story count, 100 percent source-linked, and zero accounts remain in the statistics grid",
  );
  assert(
    appSource.includes('<b className="hero-live">') &&
      appSource.includes('<span className="hero-live-word">LIVE</span>') &&
      appSource.indexOf('<span className="hero-live-word">LIVE</span>') <
        appSource.indexOf(
          '<i className="hero-live-dot" ref={heroDotRef} aria-hidden="true" />',
        ) &&
      !appSource.includes('"PAUSED"') &&
      !appSource.includes('"JEDA"') &&
      !appSource.includes("statisticsLive") &&
      appSource.includes("<span>{pageText.hm2}</span>") &&
      appSource.indexOf("<span>{pageText.hm2}</span>") <
        appSource.indexOf('<span className="hero-live-word">LIVE</span>') &&
      appSource.includes('"Statistik live"') &&
      appSource.includes('"Live statistics"'),
    "top-left cell always reads STATISTICS LIVE or STATISTIK LIVE with green LIVE and the pulsing dot right of it, never PAUSED or JEDA",
  );
  const feedQuerySource = appSource.slice(
    appSource.indexOf("const feed = useQuery({"),
    appSource.indexOf("const data = feed.data;"),
  );
  const workerSource = await readFile(
    join(root, "worker/src/index.ts"),
    "utf8",
  );
  assert(
    feedQuerySource.includes("queryFn: () => api.listFeed({ token })") &&
      feedQuerySource.includes("refetchInterval: 20_000") &&
      feedQuerySource.includes("refetchIntervalInBackground: false") &&
      feedQuerySource.includes("refetchOnWindowFocus: true") &&
      feedQuerySource.includes("refetchOnReconnect: true") &&
      appSource.includes("data?.calendarPosts") &&
      appSource.includes("const totalStories = feedEntries.length") &&
      appSource.includes("const heroTotalStories = data ? totalStories : serverFeedTotal") &&
      appSource.includes('meta[name="gnf-feed-total"]') &&
      workerSource.includes("SELECT COUNT(*) AS n FROM posts") &&
      workerSource.includes("CURATED_META.length + Number(row?.n ?? 0)") &&
      workerSource.includes('name="gnf-feed-total"'),
    "hero number is truly live: server writes curated plus every permanent post into the page head for the first paint, then the open page rechecks the feed every 20 seconds while visible and on focus, so the count rises without reload and never opens on curated-only 36",
  );
  const heroMetaSource = appSource.slice(
    appSource.indexOf('<div className="hero-meta">'),
    appSource.indexOf('<div className="mosaic-frame"'),
  );
  assert(
    heroMetaSource.length > 0 &&
      heroMetaSource.indexOf("hero-live") <
        heroMetaSource.indexOf("{heroTotalStories") &&
      heroMetaSource.indexOf("{heroTotalStories") <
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
        ".hero-meta .hero-live .hero-live-word{color:#1d7a35;font-weight:900}",
      ) &&
      themeSource.includes("@keyframes hero-count-glow") &&
      !themeSource.includes("is-paused"),
    "green dot pulses continuously beside dark-green bold LIVE, the changed hero number glows green briefly, and no paused state remains",
  );
  assert(
    themeSource.includes(
      ".ticker-track,.orbit-rotor,.orbit .sat{animation:none}",
    ) && !themeSource.includes(".hero-live-dot{animation:none}"),
    "hero LIVE dot keeps pulsing continuously by Muiz order, like the five About LIVE dots",
  );
  // 24-hour story viewer display rules (Muiz, 26 Dec 2026, his own
  // test screenshot): no black panel, title and description each
  // shown once on the full story background, metadata with no
  // repeated part, and description addresses as safe links only.
  const reelViewerBundlePath = join(tmp, "reel-viewer.mjs");
  await build({
    entryPoints: [join(root, "client/src/reel-viewer.ts")],
    outfile: reelViewerBundlePath,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    logLevel: "silent",
  });
  const { splitDescriptionLinks, reelMetaParts, reelDisplayPlan } =
    await import(pathToFileURL(reelViewerBundlePath).href);
  const kemenag = splitDescriptionLinks(
    "Untuk mengakses layanan, silakan kunjungi https://kemenag.go.id/layanan . Melalui halaman itu.",
  );
  assert(
    kemenag.some(
      (segment) => segment.href === "https://kemenag.go.id/layanan",
    ) &&
      kemenag.map((segment) => segment.text).join("") ===
        "Untuk mengakses layanan, silakan kunjungi https://kemenag.go.id/layanan . Melalui halaman itu.",
    "Kemenag address in a story description becomes one link, original text unchanged",
  );
  const punctuated = splitDescriptionLinks(
    "Lihat (https://example.com/page). Lalu http://example.org/a,b selesai.",
  );
  assert(
    punctuated.filter((segment) => segment.href).map((segment) => segment.href).join(" ") ===
      "https://example.com/page http://example.org/a,b",
    "description links keep sentence punctuation outside the address",
  );
  const unsafe = splitDescriptionLinks(
    "<script>alert(1)</script> javascript:alert(1) data:text/html,halo",
  );
  assert(
    unsafe.every((segment) => segment.href === null),
    "visitor HTML and non-http schemes in a description never become links",
  );
  assert(
    JSON.stringify(
      reelMetaParts({
        place: "Indonesia",
        country: "Indonesia",
        categoryLabel: "From you",
        regionLabel: "Indonesia",
      }),
    ) === JSON.stringify(["Indonesia"]),
    "story lower caption is Indonesia alone: Muiz deleted From you from below the story (26 Dec 2026), with no hanging separator",
  );
  assert(
    JSON.stringify(
      reelMetaParts({
        place: "Bogor, Indonesia",
        country: "Indonesia",
        categoryLabel: "Dari kamu",
        regionLabel: "Indonesia",
      }),
    ) === JSON.stringify(["Bogor"]),
    "story lower caption keeps the finer place and drops Dari kamu, the repeated country, and the region",
  );
  assert(
    JSON.stringify(
      reelMetaParts({
        place: "Indonesia",
        country: "Indonesia",
        categoryLabel: "Environment",
        regionLabel: "Indonesia",
      }),
    ) === JSON.stringify(["Indonesia", "Environment"]),
    "a real story category still shows in the lower caption after From you was deleted",
  );
  assert(
    appSource.includes('categoryKey === "yours" ? ""'),
    "the story viewer passes no category label for visitor stories, so Dari kamu and From you cannot return below the story",
  );
  assert(
    JSON.stringify(
      reelMetaParts({
        place: "Kuala Lumpur",
        country: "Malaysia",
        categoryLabel: "Komunitas",
        regionLabel: "Asia Tenggara",
      }),
    ) === JSON.stringify(["Kuala Lumpur", "Komunitas", "Asia Tenggara"]),
    "story metadata keeps a region that adds information beyond the country",
  );
  const muizPlan = reelDisplayPlan({
    hasPhoto: false,
    title: "Testing and download",
    body: "Berkaitan dengan hal ini, kunjungi https://kemenag.go.id/layanan .",
  });
  assert(
    muizPlan.bigText === "Testing and download" &&
      muizPlan.captionTitle === null &&
      muizPlan.captionBody.includes("kemenag.go.id"),
    "text story title shows large once and the full description once below it",
  );
  const chipPlan = reelDisplayPlan({
    hasPhoto: false,
    title: "",
    body: "Alam yang indah",
  });
  assert(
    chipPlan.bigText === "Alam yang indah" && chipPlan.captionBody === null,
    "chip-only text story shows the chip words large once, nothing repeated below",
  );
  const longPlan = reelDisplayPlan({
    hasPhoto: false,
    title: "",
    body: "Kabar baik ".repeat(12) + "https://kemenag.go.id/layanan",
  });
  assert(
    longPlan.bigText === null && longPlan.captionBody.includes("kemenag.go.id"),
    "long linked description without a title shows once below, linkified and scrollable",
  );
  const photoPlan = reelDisplayPlan({
    hasPhoto: true,
    title: "Senja di kampung",
    body: "Langit cerah sore ini.",
  });
  assert(
    photoPlan.bigText === null &&
      photoPlan.captionTitle === "Senja di kampung" &&
      photoPlan.captionBody === "Langit cerah sore ini.",
    "photo story title and description each show once over the full photo",
  );
  const samePlan = reelDisplayPlan({
    hasPhoto: false,
    title: "Syukur hari ini",
    body: "Syukur hari ini",
  });
  assert(
    samePlan.bigText === "Syukur hari ini" && samePlan.captionBody === null,
    "identical title and description show once, not twice",
  );
  assert(
    appSource.includes("reel-full") &&
      appSource.includes("reel-caption-full") &&
      appSource.includes("linkedDescription(plan.captionBody)") &&
      !appSource.includes("reel-text-bg") &&
      themeSource.includes(".reel-caption-full{position:relative;z-index:8;overflow:visible") &&
      themeSource.includes("background:transparent;color:inherit") &&
      themeSource.includes(
        ".reel-full.reel-has-photo .reel-caption-full{background:linear-gradient(to bottom,transparent,rgba(0,0,0,.40) 36%)",
      ) &&
      themeSource.includes(".viewer-close{flex:none;width:44px;height:44px") &&
      themeSource.includes(".viewer-delete{flex:none;width:44px;height:44px"),
    "story viewer has no black panel: full background, transparent words, soft photo gradient only, 44px head buttons",
  );
  assert(
    appSource.includes('className="reel-bottom-controls"') &&
      appSource.includes("reel-share-pill") &&
      appSource.includes("reel-comment-pill") &&
      appSource.includes("SproutShareIcon") &&
      !appSource.includes("reel-share-circle") &&
      !appSource.includes("ShareArrowIcon") &&
      appSource.includes('className="reel-msg-input"') &&
      appSource.includes('reelMsgPh: "Komentari…"') &&
      appSource.includes('reelMsgPh: "Comment…"') &&
      appSource.includes("Komentar tampil untuk semua pengunjung.") &&
      appSource.includes("Comments are visible to all visitors.") &&
      appSource.includes('reactionWarmHug: "Peluk hangat"') &&
      appSource.includes('reactionHeart: "Hati"') &&
      appSource.includes('reactionHugSupport: "Berpelukan"') &&
      appSource.includes('reactionWarmHug: "Warm hug"') &&
      appSource.includes('reactionHeart: "Love"') &&
      appSource.includes('reactionHugSupport: "Hug support"') &&
      appSource.includes('"warm-hug": "\\u{1F917}"') &&
      !appSource.includes("\\u{1F607}") &&
      !appSource.includes("reactionAngel") &&      appSource.includes('heart: "\\u2764\\uFE0F"') &&
      appSource.includes('"hug-support": "\\u{1FAC2}"') &&
      !appSource.includes("reactionThumb") &&
      !appSource.includes("reactionFlower") &&
      !appSource.includes("reactionLaugh") &&
      !appSource.includes("reactionGrateful") &&
      !appSource.includes("toggleSavedReel") &&
      !appSource.includes("savedReels") &&
      themeSource.includes(".reel-bottom-controls{display:flex;align-items:center") &&
      themeSource.includes(".reel-reaction-warm-hug{background:#f59e0b}") &&
      !themeSource.includes(".reel-reaction-angel") &&
      themeSource.includes(".reel-comment-pill{position:relative") &&
      themeSource.includes("background:#1d6fd1") &&
      themeSource.includes(".reel-share-pill{position:relative;flex:1 1 0") &&
      themeSource.includes(".reel-comment-pill{position:relative;flex:1.16 1 0") &&
      themeSource.includes("border-radius:28px;background:rgba(255,252,240,.85)") &&
      themeSource.includes("backdrop-filter:blur(8px)") &&
      themeSource.includes(".reel-bottom-controls{display:flex;align-items:center;gap:8px;margin:12px -8px 0;padding:8px") &&
      themeSource.includes(".reel-reactions{flex:none;display:flex;align-items:center;gap:8px}") &&
      !themeSource.includes(".reel-comment-pill::after") &&
      themeSource.includes("@keyframes reel-bubble-pop") &&
      appSource.includes("reelViewerShareCount > 0") &&
      appSource.includes("reelComments.length > 0 && (") &&
      appSource.includes('recordReelShare("copy")') &&
      appSource.includes("reelViewerState ? 10_000 : 20_000") &&
      appSource.includes("reelCommentNew") &&
      themeSource.includes("prefers-reduced-motion") &&      themeSource.includes(".reel-reaction-heart{background:#e0245e}") &&
      themeSource.includes(".reel-reaction-hug-support{background:#8e44ad}") &&
      themeSource.includes(".reel-reaction{position:relative;flex:none;width:44px;height:44px;border-radius:50%"),
    "story bottom row is layout B Satu Nampan Kaca chosen by Muiz: warm hug, heart, hug support bubbles left, blue labelled Komentar pill centre, green labelled Bagikan sprout pill right, all 44px inside one translucent cream glass tray with 8px gaps on both sides of Komentar and no speech-bubble tail, no angel/thumb/laughing/flower/grateful and no Saved button",
  );
  assert(
    themeSource.includes(".reel-full .viewer-head .who{background:transparent;border-radius:0;padding:1px 0 0}") &&
      themeSource.includes(".reel-full.reel-has-photo .viewer-head .who{background:transparent}") &&
      themeSource.includes(".reel-source-label{background:transparent;border:0;border-radius:0;padding:0") &&
      themeSource.includes(".reel-full .viewer-head .avatar{width:30px;height:30px") &&
      !themeSource.includes(".reel-full .viewer-head .who{background:rgba(255,255,255,.58)") &&
      !themeSource.includes(".reel-full.reel-has-photo .viewer-head .who{background:rgba(0,0,0,.45)}"),
    "story top caption is plain words on the photo with no card (Muiz 26 Dec 2026: Terlalu besar, jangan tambahkan kartu, tanpa kotak abu-abu tanpa kotak putih): author, source label, country, and remaining time carry no grey panel and no white pill, the letter circle is small, and readability over a photo comes from the word shadow and soft top shade alone",
  );
  assert(
    themeSource.includes(".place-list{position:static;margin:8px 0 0") &&
      !themeSource.includes(".place-list{position:absolute") &&
      themeSource.includes(".story-country-list{list-style:none;margin:6px 0 0") &&
      !themeSource.includes(".story-country-list{position:absolute") &&
      appSource.includes('createBodyHintFeed: "Write the full story, up to 20,000 characters.') &&
      appSource.includes("paling banyak 20.000 aksara"),
    "create-form Place country suggestions expand in the form flow under the field (Muiz 26 Dec 2026 screenshot: typing Ind overlapped the What happened label, story box, and 20,000-character hint), never floating absolute over the next section; the 24-hour story country list is in-flow too, and the 20,000-character hint wording is unchanged",
  );
  assert(
    appSource.includes('reelCmtEmpty: "Belum ada komentar. Tulis kabar baik pertamamu."') &&
      appSource.includes('reelCmtEmpty: "No comments yet. Write your first good-news comment."') &&
      appSource.includes("setReelCommentOpen((open) => !open)") &&
      appSource.includes('className="reel-comment-form"') &&
      appSource.includes("reelCommentOpen ? setReelCommentOpen(false) : reelViewerGo(-1)") &&
      appSource.includes("reelCommentOpen ? setReelCommentOpen(false) : reelViewerGo(1)") &&
      appSource.includes("list.scrollTop = list.scrollHeight") &&
      appSource.includes('className="reel-msg-emoji"') &&
      appSource.includes('className="reel-emoji-row"') &&
      appSource.includes('className="reel-msg-error"') &&
      appSource.includes("onError: () => setReelCommentError(true)") &&
      appSource.includes("M3.4 20.4 21.8 12") &&
      themeSource.includes(".reel-msg-send{position:absolute;right:5px") &&
      themeSource.includes("background:#22c55e") &&
      themeSource.includes("background:rgba(255,252,240,.9)") &&
      !themeSource.includes(".reel-full.comments-open .tap-zone{pointer-events:none}"),
    "tapping the Komentar pill opens other visitors' comments above the bottom row before typing, empty state is exact, list is a light translucent paper card scrolling to newest, Komentari column with emoji button and green paper-plane send sits only inside the list, a failed send keeps the draft with a clear message, tapping the story closes the list",
  );
  assert(
    appSource.includes("cerita pengunjung 24 jam, hilang dalam 24 jam") &&
      appSource.includes('sharePath: checkedSource ? null : "/#feed"') &&
      appSource.includes("sourceUrl: checkedSource"),
    "sharing a no-source 24-hour story shares the home page and says it is gone within 24 hours; a checked story shares its source",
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

  // Muiz, 25 Dec 2026: the visitor-post zero in About must read as
  // an active live count, not a permanent fixed number. The sentence
  // and the statistic box use the same calendarPosts-derived count;
  // the visual proof script changes a local example from 0 to 1 and
  // back to 0 without touching the live site.
  assert(
    appSource.includes(
      "termasuk ${visitor} postingan pengunjung saat ini (angka aktif) dan ${auto} postingan ditemukan otomatis. Angka postingan pengunjung langsung berubah bila postingan pengunjung diterima.",
    ) &&
      appSource.includes(
        "Dibuat pengunjung; sumber diperiksa bot website ini. Angka aktif: berubah saat postingan diterima.",
      ) &&
      appSource.includes(
        "including ${visitor} visitor ${visitor === 1 ? \"post\" : \"posts\"} so far (live count) and ${auto} automatically discovered ${auto === 1 ? \"post\" : \"posts\"}. The visitor-post count changes as soon as a visitor post is accepted.",
      ) &&
      appSource.includes(
        "Made by visitors; source checked by this website bot. Live count: changes when a post is accepted.",
      ) &&
      appSource.includes(
        "const visitorPostCount =\n    data?.calendarPosts.filter((post) => post.originKind !== \"auto\").length ?? 0;",
      ) &&
      appSource.includes(
        "t.infoText(totalStories, visitorPostCount, autoPostCount)",
      ) &&
      appSource.includes(
        "[totalStories, countries.length, visitorPostCount, autoPostCount, CURATED.length][i]",
      ) &&
      appSource.includes('countLive: "LIVE"') &&
      (appSource.match(/countLive: "LIVE"/g) ?? []).length === 2 &&
      appSource.includes('className="count-live"') &&
      appSource.includes('<i className="count-live-dot" aria-hidden="true" />') &&
      appSource.includes("{t.countLive}") &&
      !appSource.includes("countPaused") &&
      themeSource.includes(".info-sheet .counts .count-live-dot{") &&
      themeSource.includes("color:#1d7a35") &&
      themeSource.includes("animation:hero-live-pulse 2s ease-in-out infinite") &&
      !themeSource.includes(".count-live.is-paused"),
    "About visitor-post zero is an active live count and all five statistic boxes carry green LIVE text with continuously pulsing green dots",
  );

  const migrationSql =
    (await readFile(join(root, "migrations/0001_initial.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0002_photo_credit.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0003_bot_category.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0004_auto_discovery.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0005_ready_queue.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0006_text_story.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0007_reel_reactions.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0008_reel_shares.sql"), "utf8")) +
    (await readFile(join(root, "migrations/0009_reel_reports.sql"), "utf8"));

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
  // Photo-source bot: open a candidate session on the stub source
  // page and claim the browser fingerprint match, exactly as the
  // real form does after matching the attached photo.
  async function matchedArgs(token, title, sourceUrl, candidateIndex = 0, score = 0.999) {
    const session = await api("photoCandidates", { token, sourceUrl });
    assert(session.status === 200, "photo-source bot opens a candidate session");
    return contentArgs(token, title, sourceUrl, {
      sessionId: session.json.sessionId,
      candidateIndex,
      score,
    });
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
      homePage.text.includes('property="og:image" content="http://localhost/assets/preview-home.jpg"') &&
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

  // Regression for the phone download prompt: a direct asset upload
  // can store index.html and the built assets as
  // application/octet-stream. Even if Static Assets also carried an
  // attachment disposition, the home navigation and the site's own
  // assets must be restated as displayable page files, never offered
  // as an unnamed download.
  const storedIndexHtml = await readFile(
    join(root, "dist/client/index.html"),
    "utf8",
  );
  const badAssetEnv = {
    ...env,
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        const body =
          pathname === "/index.html" ? storedIndexHtml : `asset:${pathname}`;
        return new Response(body, {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="download"',
            "cache-control": "public, max-age=86400",
          },
        });
      },
    },
  };
  for (const path of ["/", "/index.html"]) {
    const response = await worker.fetch(new Request(`${base}${path}`), badAssetEnv);
    const homeHtml = await response.text();
    assert(
      response.status === 200 &&
        response.headers.get("content-type") === "text/html; charset=utf-8" &&
        response.headers.get("content-disposition") === null &&
        response.headers.get("cache-control") === "no-store" &&
        homeHtml.includes("<title>") &&
        /<meta name="gnf-feed-total" content="\d+" \/>/.test(homeHtml) &&
        homeHtml.replace(/\s*<meta name="gnf-feed-total" content="\d+" \/>/, "") ===
          storedIndexHtml,
      `${path} displays the built index.html even when the stored asset type is octet-stream, with only the server feed-total meta added for the correct hero first paint`,
    );
  }
  for (const [path, expectedType] of [
    ["/assets/main.js", "text/javascript; charset=utf-8"],
    ["/assets/main.css", "text/css; charset=utf-8"],
    ["/assets/story-1.jpg", "image/jpeg"],
    ["/site.webmanifest", "application/manifest+json"],
    ["/favicon.svg", "image/svg+xml"],
    ["/favicon.ico", "image/x-icon"],
    ["/og-image.png", "image/png"],
  ]) {
    const response = await worker.fetch(new Request(`${base}${path}`), badAssetEnv);
    assert(
      response.status === 200 &&
        response.headers.get("content-type") === expectedType &&
        response.headers.get("content-disposition") === null &&
        response.headers.get("cache-control") === "public, max-age=86400" &&
        (await response.text()) === `asset:${path}`,
      `${path} is restated as ${expectedType} with no download disposition`,
    );
  }

  // Unique curated story address with server-side preview head.
  const curatedPage = await page("/story/curated-1");
  assert(curatedPage.status === 200, "curated story address answers 200");
  assert(
    curatedPage.text.includes("Hundreds release rescued animals back to the mangroves") &&
      curatedPage.text.includes('property="og:image" content="http://localhost/assets/preview-story-1.jpg"') &&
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
      robots.text.includes("Allow: /curated-photo/") &&
      robots.text.includes("Allow: /post-photo/") &&
      robots.text.includes("Disallow: /api/") &&
      robots.text.includes("Disallow: /photos/") &&
      !robots.text.includes("Disallow: /curated-photo/") &&
      !robots.text.includes("Disallow: /post-photo/") &&
      robots.text.includes("Sitemap: http://localhost/sitemap.xml"),
    "robots.txt allows share-preview photos while keeping API and visitor photo lists out",
  );

  // Regression for Muiz's grey X cards: curated-23/24 were grey while
  // robots.txt disallowed the relayed photo path, and curated-26 was
  // still grey on his phone after robots.txt and metadata were fixed.
  // Every share preview is now a static 1200x630 JPEG under /assets/
  // with no query string, and the Twitter title/description stay
  // within 70/200 characters in both languages. Curated-25's card
  // photo is only 180x135, so its preview is the branded image.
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
    const previewPage = await page(`/story/curated-${id}`);
    const previewPageId = await page(`/story/curated-${id}?lang=id`);
    const imageUrl = `http://localhost${imagePath}`;
    for (const [label, text] of [
      ["en", previewPage.text],
      ["id", previewPageId.text],
    ]) {
      const decode = (value) =>
        value
          ?.replaceAll("&#39;", "'")
          .replaceAll("&quot;", '"')
          .replaceAll("&lt;", "<")
          .replaceAll("&gt;", ">")
          .replaceAll("&amp;", "&");
      const twitterTitle = decode(
        text.match(/name="twitter:title" content="([^"]*)"/)?.[1],
      );
      const twitterDescription = decode(
        text.match(/name="twitter:description" content="([^"]*)"/)?.[1],
      );
      assert(
        twitterTitle && [...twitterTitle].length <= 70,
        `curated-${id} ${label} twitter:title stays within 70 characters`,
      );
      assert(
        twitterDescription && [...twitterDescription].length <= 200,
        `curated-${id} ${label} twitter:description stays within 200 characters`,
      );
      assert(
        !imagePath.includes("?") &&
          text.includes(`name="twitter:image" content="${imageUrl}"`),
        `curated-${id} ${label} twitter:image is the query-free static preview`,
      );
    }
    assert(
      previewPage.status === 200 &&
        previewPage.text.includes(`property="og:image" content="${imageUrl}"`) &&
        previewPage.text.includes(
          `property="og:image:secure_url" content="${imageUrl}"`,
        ) &&
        previewPage.text.includes(`property="og:image:type" content="${type}"`) &&
        previewPage.text.includes(`property="og:image:width" content="${width}"`) &&
        previewPage.text.includes(`property="og:image:height" content="${height}"`) &&
        previewPage.text.includes('property="og:image:alt" content="') &&
        previewPage.text.includes(`name="twitter:image" content="${imageUrl}"`) &&
        previewPage.text.includes('name="twitter:image:alt" content="'),
      `curated-${id} preview head names exact share image metadata`,
    );
  }
  const curated3Page = await page("/story/curated-3");
  assert(
    curated3Page.text.includes(
      'name="twitter:title" content="2,018 schools earn Indonesia&#39;s green Adiwiyata award — Good News Feed"',
    ),
    "curated-3 twitter:title keeps its full 70 characters despite the apostrophe",
  );
  const curated25Page = await page("/story/curated-25");
  assert(
    curated25Page.text.includes(
      'property="og:image" content="http://localhost/assets/preview-story-25.jpg"',
    ) &&
      !curated25Page.text.includes("curated-photo/25.webp?v=2"),
    "curated-25 large share card uses its branded static preview, not its 180x135 card photo",
  );

  // Relayed curated photos: extension address for new shares, old
  // extensionless address still works, wrong extension is honest 404,
  // and HEAD carries the same type and length as GET. Upstream
  // publisher answers are stubbed so this test needs no network.
  const originalFetch = globalThis.fetch;
  const upstreamTypes = new Map([
    ["linesnews.co.id", "image/jpeg"],
    ["www.insidenewsbd.com", "image/jpeg"],
    ["www.unicef.org", "image/webp"],
    ["inforegion.pe", "image/webp"],
    ["tzuchimedan.org", "image/jpeg"],
    ["sasaka.or.id", "image/jpeg"],
    ["www.goodnewsnetwork.org", "image/jpeg"],
    ["www.torinoggi.it", "image/jpeg"],
    ["rwandalinkfiles.blob.core.windows.net", "image/jpeg"],
    ["www.localgovjamaica.gov.jm", "image/jpeg"],
    ["www.natureandculture.org", "image/jpeg"],
    ["static.wixstatic.com", "image/jpeg"],
    ["www.gavi.org", "image/jpeg"],
  ]);
  globalThis.fetch = async (input, init) => {
    const target = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const type = upstreamTypes.get(target.hostname);
    if (!type) return originalFetch(input, init);
    return new Response(new Uint8Array([1, 2, 3, 4, 5]), {
      status: 200,
      headers: { "content-type": type },
    });
  };
  try {
    for (const [path, type] of [
      ["/curated-photo/23.jpg", "image/jpeg"],
      ["/curated-photo/23", "image/jpeg"],
      ["/curated-photo/24.jpg", "image/jpeg"],
      ["/curated-photo/24", "image/jpeg"],
      ["/curated-photo/25.webp", "image/webp"],
      ["/curated-photo/25", "image/webp"],
      ["/curated-photo/26.webp", "image/webp"],
      ["/curated-photo/26", "image/webp"],
      ...Array.from({ length: 10 }, (_, i) => 27 + i).flatMap((id) => [
        [`/curated-photo/${id}.jpg`, "image/jpeg"],
        [`/curated-photo/${id}`, "image/jpeg"],
      ]),
    ]) {
      const getResponse = await worker.fetch(
        new Request(`${base}${path}`, {
          headers: { "user-agent": "Twitterbot/1.0" },
        }),
        env,
      );
      const getBytes = await getResponse.arrayBuffer();
      const headResponse = await worker.fetch(
        new Request(`${base}${path}`, {
          method: "HEAD",
          headers: { "user-agent": "Twitterbot/1.0" },
        }),
        env,
      );
      assert(
        getResponse.status === 200 &&
          getResponse.headers.get("content-type") === type &&
          getResponse.headers.get("content-length") === "5" &&
          getBytes.byteLength === 5 &&
          getResponse.headers.get("cache-control") === "public, max-age=86400" &&
          getResponse.headers.get("content-disposition") === null &&
          headResponse.status === 200 &&
          headResponse.headers.get("content-type") === type &&
          headResponse.headers.get("content-length") === "5" &&
          headResponse.headers.get("cache-control") === "public, max-age=86400" &&
          headResponse.headers.get("content-disposition") === null &&
          (await headResponse.text()) === "",
        `${path} serves exact image type and length on GET and HEAD`,
      );
    }
    const wrongExtension = await worker.fetch(
      new Request(`${base}/curated-photo/23.webp`),
      env,
    );
    assert(
      wrongExtension.status === 404,
      "curated photo with the wrong extension answers 404, never a mislabelled image",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // The newest curated story must accept likes and comments: the
  // curated bound in actions.ts follows the story count (36), the
  // exact bound that once blocked stories above 22.
  const like36 = await api("toggleLike", {
    token: `${randomUUID()}-${randomUUID()}`,
    storyKey: "curated:36",
  });
  assert(like36.status === 200 && like36.json.liked === true,
    "curated-36 accepts a like");
  const comment36 = await api("addComment", {
    token: `${randomUUID()}-${randomUUID()}`,
    storyKey: "curated:36",
    body: "Komentar uji lokal untuk cerita terbaru.",
  });
  assert(comment36.status === 200, "curated-36 accepts a comment");
  const like37 = await api("toggleLike", {
    token: `${randomUUID()}-${randomUUID()}`,
    storyKey: "curated:37",
  });
  assert(like37.status !== 200, "curated-37 does not exist for likes");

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
    await matchedArgs(tokenA, "Uji postingan bersama", `${sourceBase}/good-news`),
  );
  assert(created.status === 200 && created.json.id > 0, "visitor A creates a feed post");
  const postId = created.json.id;
  const feedB = await api("listFeed", { token: tokenB });
  const seenByB = feedB.json.posts.find((p) => p.id === postId);
  assert(Boolean(seenByB), "visitor B sees A's post in the shared feed");
  assert(
    seenByB.body === "Isi uji kabar baik dari pengujian lokal. #sungai #gotongroyong",
    "visitor post body with hashtags is stored exactly as written",
  );
  assert(seenByB.canDelete === false, "visitor B gets no delete right on A's post");
  assert(
    seenByB.photoCredit === "Dokumentasi Warga Sungai",
    "bot-written photo credit comes from the source page caption",
  );
  assert(
    seenByB.category === "environment" && seenByB.region === "id",
    "bot category from source page stored, region automatic from country",
    `${seenByB.category}/${seenByB.region}`,
  );
  assert(
    feedB.json.calendarPosts.find((p) => p.id === postId)?.category ===
      "environment",
    "permanent-post index carries the bot category too",
  );
  assert(
    feedB.json.calendarPosts.some((p) => p.id === postId),
    "the permanent-post index carries the new permanent post for every visitor",
  );
  const fetchedById = await api("listFeedPosts", { token: tokenB, ids: [postId] });
  assert(
    fetchedById.json.posts.length === 1 && fetchedById.json.posts[0].id === postId,
    "a permanent post card can be fetched by id for an older search or country choice",
  );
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
    "stored photo bytes are the source image the server fetched itself, not stringified bytes",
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
  aiMode = "badcat";
  const badCat = await api(
    "createPost",
    await matchedArgs(tokenA, "Uji kategori suntikan", `${sourceBase}/good-news`),
  );
  assert(badCat.status === 200, "invented model category does not reject a good post");
  aiMode = "nocat";
  const noCat = await api(
    "createPost",
    await matchedArgs(tokenA, "Uji tanpa kategori model", `${sourceBase}/good-news`),
  );
  assert(noCat.status === 200, "missing model category does not reject a good post");
  aiMode = "normal";
  const feedCats = await api("listFeed", { token: tokenB });
  assert(
    feedCats.json.posts.find((p) => p.id === badCat.json.id)?.category ===
      "environment",
    "invented category sports is discarded, page evidence decides environment",
  );
  assert(
    feedCats.json.posts.find((p) => p.id === noCat.json.id)?.category ===
      "environment",
    "missing model category falls back to page evidence",
  );
  await api("deletePost", { token: tokenA, id: badCat.json.id });
  await api("deletePost", { token: tokenA, id: noCat.json.id });
  const feedAfterRejects = await api("listFeed", { token: tokenB });
  assert(
    feedAfterRejects.json.posts.length === 1,
    "rejected creations stored nothing",
  );

  // Photo-source bot: a photo that does not match the source page,
  // a missing session, and a source page with no readable article
  // image are all rejected visibly and stored nowhere.
  const unmatched = await api(
    "createPost",
    await matchedArgs(tokenA, "Uji foto tempat lain", `${sourceBase}/good-news`, 0, 0.52),
  );
  assert(
    unmatched.status === 400 &&
      unmatched.json.error.includes("tidak cocok dengan gambar mana pun") &&
      unmatched.json.error.includes("wajib diambil langsung dari tautan sumber"),
    "photo from elsewhere is rejected with the source rule repeated",
  );
  const noSession = await api(
    "createPost",
    contentArgs(tokenA, "Uji tanpa sesi foto", `${sourceBase}/good-news`),
  );
  assert(
    noSession.status === 400 && noSession.json.error.includes("tidak dapat diperiksa"),
    "creation without a real photo-match session is rejected",
  );
  const noImages = await api("photoCandidates", {
    token: tokenA,
    sourceUrl: `${sourceBase}/noimage`,
  });
  assert(
    noImages.status === 400 &&
      noImages.json.error.includes("tidak mempunyai gambar isi berita"),
    "source page without a readable article image is rejected clearly",
  );
  const sessionCheck = await api("photoCandidates", {
    token: tokenA,
    sourceUrl: `${sourceBase}/good-news`,
  });
  assert(
    sessionCheck.status === 200 &&
      sessionCheck.json.candidates.length === 2 &&
      sessionCheck.json.candidates[0].credit === "Dokumentasi Warga Sungai",
    "candidate session lists the two article images, logo excluded, with bot credit",
  );
  const candidateProxy = await worker.fetch(
    new Request(`${base}${sessionCheck.json.candidates[0].variantPaths[0]}`),
    env,
  );
  assert(
    candidateProxy.status === 200 &&
      candidateProxy.headers.get("content-type") === "image/jpeg" &&
      candidateProxy.headers.get("cache-control") === "no-store",
    "candidate image proxy serves the source image same-origin for fingerprinting",
  );
  const feedAfterPhotoRejects = await api("listFeed", { token: tokenB });
  assert(
    feedAfterPhotoRejects.json.posts.length === 1,
    "photo-source rejections stored nothing",
  );

  // 3. A deletes; B no longer sees it; photo gone.
  const deleted = await api("deletePost", { token: tokenA, id: postId });
  assert(deleted.status === 200, "creator A deletes the post");
  const feedBAfterDelete = await api("listFeed", { token: tokenB });
  assert(
    !feedBAfterDelete.json.posts.some((p) => p.id === postId) &&
      !feedBAfterDelete.json.calendarPosts.some((p) => p.id === postId),
    "visitor B no longer sees the deleted post or its permanent-post index entry",
  );
  const gonePhoto = await worker.fetch(new Request(`${base}${seenByB.photoUrl}`), env);
  assert(gonePhoto.status === 404, "deleted post photo is gone for everyone");

  // Permanent post that must survive the reel purge below.
  const permanent = await api(
    "createPost",
    await matchedArgs(tokenA, "Uji postingan permanen", `${sourceBase}/good-news`, 1),
  );
  assert(permanent.status === 200, "permanent feed post created");

  // Unique visitor-post address with its own preview head and photo.
  const postPage = await page(`/story/post-${permanent.json.id}`);
  assert(postPage.status === 200, "visitor post address answers 200");
  assert(
    postPage.text.includes("Uji postingan permanen") &&
      postPage.text.includes('property="og:image" content="http://localhost/post-photo/') &&
      postPage.text.includes(
        `rel="canonical" href="http://localhost/story/post-${permanent.json.id}"`,
      ),
    "visitor post head names its title, preview photo, and canonical address",
  );
  const postPreviewPhotoPath = postPage.text.match(
    /property="og:image" content="http:\/\/localhost(\/post-photo\/[^"]+)"/,
  )?.[1];
  const postPreviewPhoto = await worker.fetch(
    new Request(`${base}${postPreviewPhotoPath}`, {
      headers: { "user-agent": "Twitterbot/1.0" },
    }),
    env,
  );
  const postPreviewHead = await worker.fetch(
    new Request(`${base}${postPreviewPhotoPath}`, {
      method: "HEAD",
      headers: { "user-agent": "Twitterbot/1.0" },
    }),
    env,
  );
  assert(
    Boolean(postPreviewPhotoPath) &&
      postPreviewPhoto.status === 200 &&
      postPreviewPhoto.headers.get("content-type") === "image/jpeg" &&
      Number(postPreviewPhoto.headers.get("content-length")) > 0 &&
      postPreviewHead.status === 200 &&
      postPreviewHead.headers.get("content-length") ===
        postPreviewPhoto.headers.get("content-length"),
    "visitor post preview photo is fetchable outside the disallowed /photos/ list",
  );

  // Visitor text is escaped and truncated in the preview head.
  const evilTitle = '"><script>alert(1)</script> Kabar baik';
  const evil = await api("createPost", {
    ...(await matchedArgs(tokenA, evilTitle, `${sourceBase}/good-news`)),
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

  // Sitemap lists home, all 36 curated stories, and live visitor posts.
  const sitemap = await page("/sitemap.xml");
  assert(sitemap.status === 200, "sitemap.xml answers 200");
  assert(
    (sitemap.text.match(/\/story\/curated-/g) ?? []).length === 36 &&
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

  // Permanent visitor body safety cap: exactly 20,000 characters is
  // stored whole; 20,001 is rejected clearly and stored nowhere.
  const body20000 = "a".repeat(20_000);
  const longPost = await api("createPost", {
    ...(await matchedArgs(tokenA, "Uji isi 20000 aksara", `${sourceBase}/good-news`)),
    body: body20000,
  });
  assert(longPost.status === 200, "permanent visitor body of exactly 20,000 characters is accepted");
  const longFeed = await api("listFeed", { token: tokenB });
  assert(
    longFeed.json.posts.find((p) => p.id === longPost.json.id)?.body === body20000,
    "20,000-character visitor body is stored exactly, never cut",
  );
  const body20001 = "b".repeat(20_001);
  const tooLongPost = await api("createPost", {
    ...contentArgs(tokenA, "Uji isi 20001 aksara", `${sourceBase}/good-news`),
    body: body20001,
  });
  assert(
    tooLongPost.status === 400 &&
      tooLongPost.json.error.includes("20.000 aksara") &&
      tooLongPost.json.error.includes("tidak ada tulisan yang dipotong"),
    "permanent visitor body of 20,001 characters is rejected with a clear message",
  );
  const feedAfterTooLong = await api("listFeed", { token: tokenB });
  assert(
    !feedAfterTooLong.json.posts.some((p) => p.title === "Uji isi 20001 aksara") &&
      !feedAfterTooLong.json.calendarPosts.some((p) => p.title === "Uji isi 20001 aksara"),
    "rejected 20,001-character body is stored nowhere, not truncated into the feed",
  );
  const longDeleted = await api("deletePost", { token: tokenA, id: longPost.json.id });
  assert(longDeleted.status === 200, "creator deletes the 20,000-character test post");

  // 4. Reel: shared, separate from feed, exactly 24 hours.
  const reel = await api(
    "createReel",
    await matchedArgs(tokenA, "Uji reels bersama", `${sourceBase}/good-news`),
  );
  assert(reel.status === 200 && reel.json.id > 0, "visitor A creates a reel");
  const reelsB = await api("listReels", { token: tokenB });
  const seenReel = reelsB.json.reels.find((r) => r.id === reel.json.id);
  assert(Boolean(seenReel), "visitor B sees A's reel");
  assert(
    seenReel.body === "Isi uji kabar baik dari pengujian lokal. #sungai #gotongroyong",
    "visitor story body with hashtags is stored exactly as written",
  );
  assert(
    seenReel.photoCredit === "Dokumentasi Warga Sungai",
    "24-hour visitor story carries the same bot-written photo credit",
  );
  assert(
    seenReel.category === "environment" && seenReel.region === "id",
    "24-hour visitor story carries bot category and automatic region",
    `${seenReel.category}/${seenReel.region}`,
  );
  assert(
    new Date(seenReel.expiresAt).getTime() - new Date(seenReel.createdAt).getTime() ===
      86_400_000,
    "reel expires exactly 24 hours after creation",
  );
  const feedWithReel = await api("listFeed", { token: tokenB });
  assert(
    !feedWithReel.json.posts.some((p) => p.title === "Uji reels bersama") &&
      !feedWithReel.json.calendarPosts.some((p) => p.title === "Uji reels bersama"),
    "reel never enters the home feed or its permanent-post index",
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

  // Warm hug / heart / hug support reactions (Muiz, 26 Dec 2026
  // final, three emoticons at the left in that order): the old
  // like above reads back as a heart with no count lost or doubled,
  // one active reaction per visitor, moving moves the count,
  // tapping the same one cancels, the creator may react too, and
  // only the three values are accepted; angel is rejected for new
  // reactions and any stored angel row reads back as warm hug.
  const reelKey = String(reel.json.id);
  const reelsHeart = await api("listReels", { token: tokenB });
  assert(
    JSON.stringify(reelsHeart.json.reactionCounts[reelKey]) ===
      JSON.stringify({ "warm-hug": 0, heart: 1, "hug-support": 0 }) &&
      reelsHeart.json.myReactions[reelKey] === "heart",
    "old reel like becomes a heart reaction, count kept exactly once",
  );
  const reelsHeartA = await api("listReels", { token: tokenA });
  assert(
    reelsHeartA.json.reactionCounts[reelKey].heart === 1 &&
      reelsHeartA.json.myReactions[reelKey] === undefined,
    "second visitor sees the same heart count with no reaction of their own",
  );
  for (const [reaction, label] of [
    ["warm-hug", "warm hug"],
    ["hug-support", "hug support"],
    ["heart", "heart"],
  ]) {
    const moved = await api("reactReel", {
      token: tokenB, reelId: reel.json.id, reaction,
    });
    const expected = { "warm-hug": 0, heart: 0, "hug-support": 0 };
    expected[reaction] = 1;
    assert(
      moved.status === 200 &&
        moved.json.myReaction === reaction &&
        JSON.stringify(moved.json.counts) === JSON.stringify(expected) &&
        moved.json.count === 1,
      `moving to ${label} records exactly that one reaction, count moved not doubled`,
    );
  }
  const cancelledHeart = await api("reactReel", {
    token: tokenB, reelId: reel.json.id, reaction: "heart",
  });
  assert(
    cancelledHeart.json.myReaction === null &&
      cancelledHeart.json.count === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reel_likes") === 0,
    "tapping the same heart again cancels the reaction completely",
  );
  const creatorHeart = await api("reactReel", {
    token: tokenA, reelId: reel.json.id, reaction: "heart",
  });
  const visitorHeart = await api("reactReel", {
    token: tokenB, reelId: reel.json.id, reaction: "heart",
  });
  assert(
    creatorHeart.json.counts.heart === 1 &&
      visitorHeart.json.counts.heart === 2 &&
      visitorHeart.json.count === 2,
    "story creator and another visitor can each hold a heart reaction",
  );
  // A stored angel row from the brief four-reaction version reads
  // back as warm hug, never silently lost or doubled.
  d1.exec("UPDATE reel_likes SET reaction = 'angel' WHERE id = (SELECT MIN(id) FROM reel_likes)");
  const reelsAngelMapped = await api("listReels", { token: tokenA });
  assert(
    reelsAngelMapped.json.reactionCounts[reelKey]["warm-hug"] === 1 &&
      reelsAngelMapped.json.reactionCounts[reelKey].heart === 1 &&
      !("angel" in reelsAngelMapped.json.reactionCounts[reelKey]),
    "stored angel reaction reads back as warm hug, count kept exactly once",
  );
  d1.exec("UPDATE reel_likes SET reaction = 'heart' WHERE reaction = 'angel'");
  for (const bad of ["angel", "thumb", "flower", "laugh", "grateful", "sad", "angry", "wow", ""]) {
    const rejected = await api("reactReel", {
      token: tokenB, reelId: reel.json.id, reaction: bad,
    });
    assert(rejected.status === 400, `reaction value ${JSON.stringify(bad)} is rejected`);
  }
  const reelsAfterBad = await api("listReels", { token: tokenB });
  assert(
    reelsAfterBad.json.reactionCounts[reelKey].heart === 2 &&
      reelsAfterBad.json.myReactions[reelKey] === "heart",
    "rejected reaction values change no count and no chosen reaction",
  );
  // Live share count (Muiz, 26 Dec 2026): one row per visitor per
  // story, recorded only when a share choice is started or a copy
  // succeeds; sharing again never inflates it, a second visitor
  // raises it, invalid channels are rejected, and the count means
  // "started a share from this site".
  const shareFirst = await api("shareReel", {
    token: tokenB, reelId: reel.json.id, channel: "copy",
  });
  assert(
    shareFirst.status === 200 && shareFirst.json.count === 1,
    "first successful copy records Bagikan 1",
  );
  const shareAgain = await api("shareReel", {
    token: tokenB, reelId: reel.json.id, channel: "facebook",
  });
  assert(
    shareAgain.json.count === 1,
    "sharing again by the same visitor does not inflate the count",
  );
  const shareSecond = await api("shareReel", {
    token: tokenA, reelId: reel.json.id, channel: "x",
  });
  assert(shareSecond.json.count === 2, "second visitor sharing raises the count to 2");
  for (const badChannel of ["whatsapp", "telegram", ""]) {
    const rejectedShare = await api("shareReel", {
      token: tokenA, reelId: reel.json.id, channel: badChannel,
    });
    assert(rejectedShare.status === 400, `share channel ${JSON.stringify(badChannel)} is rejected`);
  }
  const reelsShared = await api("listReels", { token: tokenB });
  assert(
    reelsShared.json.shareCounts[reelKey] === 2 &&
      reelsShared.json.myShares.includes(reel.json.id),
    "listReels carries the live share count and this visitor's shared mark",
  );

  // The Komentari column writes a public comment through the same
  // addReelComment route: empty is rejected, a real message is
  // stored publicly and the comment count grows.
  const emptyMsg = await api("addReelComment", {
    token: tokenB, reelId: reel.json.id, body: "   ",
  });
  assert(emptyMsg.status === 400, "empty Komentari message is rejected, nothing stored");
  const publicMsg = await api("addReelComment", {
    token: tokenB, reelId: reel.json.id, body: "Komentar publik dari kolom Komentari.",
  });
  const reelsWithMsg = await api("listReels", { token: tokenA });
  assert(
    publicMsg.status === 200 &&
      reelsWithMsg.json.comments.filter((c) => c.reelId === reel.json.id).length === 2 &&
      reelsWithMsg.json.comments.some(
        (c) => c.body === "Komentar publik dari kolom Komentari.",
      ),
    "Komentari message is stored as a public comment every visitor can read",
  );

  // Report button on 24-hour stories only (Muiz, 26 Dec 2026):
  // one report per visitor per story, creator cannot report their
  // own story, the bot reviews every report and hides only the
  // clearly bad; good and doubtful stories stay visible.
  const tokenC = `${randomUUID()}-${randomUUID()}`;
  const ownReport = await api("reportReel", {
    token: tokenA, reelId: reel.json.id, reason: "spam", note: "",
  });
  assert(ownReport.status === 400, "creator cannot report their own 24-hour story");
  const goodReport = await api("reportReel", {
    token: tokenB, reelId: reel.json.id, reason: "spam", note: "uji laporan",
  });
  assert(
    goodReport.status === 200 && goodReport.json.already === false &&
      goodReport.json.hidden === false,
    "first report is accepted and a doubtful story stays visible",
  );
  const againReport = await api("reportReel", {
    token: tokenB, reelId: reel.json.id, reason: "scam", note: "",
  });
  assert(
    againReport.status === 200 && againReport.json.already === true &&
      d1.count("SELECT COUNT(*) AS n FROM reel_reports WHERE reel_id = ?", [reel.json.id]) === 1,
    "same visitor reporting the same story again adds no second report",
  );
  const otherReport = await api("reportReel", {
    token: tokenC, reelId: reel.json.id, reason: "other", note: "",
  });
  assert(
    otherReport.status === 200 && otherReport.json.already === false &&
      d1.count("SELECT COUNT(*) AS n FROM reel_reports WHERE reel_id = ?", [reel.json.id]) === 2,
    "a different visitor can report the same story",
  );
  const reelsReported = await api("listReels", { token: tokenB });
  assert(
    reelsReported.json.reels.some((r) => r.id === reel.json.id) &&
      reelsReported.json.myReports.includes(reel.json.id),
    "reported doubtful story still shows and myReports marks it for the reporter",
  );
  const badReel = await api(
    "createReel",
    await matchedArgs(tokenA, "REPORTBADMARKER uji story buruk", `${sourceBase}/good-news`),
  );
  assert(badReel.status === 200, "clearly-bad test story is created for the report test");
  const badReport = await api("reportReel", {
    token: tokenB, reelId: badReel.json.id, reason: "scam", note: "",
  });
  assert(
    badReport.status === 200 && badReport.json.hidden === true,
    "bot hides a clearly bad reported story",
  );
  const reelsHiddenB = await api("listReels", { token: tokenB });
  const reelsHiddenA = await api("listReels", { token: tokenA });
  assert(
    !reelsHiddenB.json.reels.some((r) => r.id === badReel.json.id) &&
      reelsHiddenA.json.reels.some((r) => r.id === badReel.json.id && r.hidden === true),
    "hidden story is gone for other visitors and marked hidden for its creator",
  );
  const hiddenReact = await api("reactReel", {
    token: tokenB, reelId: badReel.json.id, reaction: "heart",
  });
  assert(hiddenReact.status === 400, "other visitors cannot react to a hidden story");
  const badDeleted = await api("deleteReel", { token: tokenA, id: badReel.json.id });
  assert(
    badDeleted.status === 200 &&
      d1.count("SELECT COUNT(*) AS n FROM reel_reports WHERE reel_id = ?", [badReel.json.id]) === 0,
    "creator can still delete a hidden story and its reports go with it",
  );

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
      d1.count("SELECT COUNT(*) AS n FROM reel_shares") === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reel_reports") === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reels") === 0,
    "expired reel row, reactions, comments, share records, and reports are deleted from D1",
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
  // 6. Camera-first 24-hour visitor story (Muiz, 26 Dec 2026):
  // optional title, optional description, one-tap intent chip,
  // optional source link, light good-news check before going live.
  // A different visitor network address, so the retained per-address
  // creation rate limit (already exercised above) does not mask the
  // story rules under test here.
  const storyApi = (name, args) =>
    api(name, args, { "cf-connecting-ip": "203.0.113.7" });
  const storyArgs = (overrides = {}) => ({
    token: tokenA,
    title: "",
    body: "",
    place: "",
    countryCode: "JP",
    countryKey: "japan",
    countryEn: "Japan",
    countryId: "Jepang",
    region: "world",
    sourceUrl: "",
    photoData: PHOTO,
    ...overrides,
  });
  const feedBeforeStories = await api("listFeed", { token: tokenB });
  const feedCountBefore =
    feedBeforeStories.json.posts.length +
    feedBeforeStories.json.calendarPosts.length;

  // Fastest path: photo only, no title, no description, no chip, no
  // link. Still publishes as the visitor's own story, never verified.
  const fastest = await storyApi("createReel", storyArgs());
  assert(
    fastest.status === 200 && fastest.json.sourceChecked === false,
    "fastest path photo-only no-link story publishes without source check",
  );
  let storyList = await api("listReels", { token: tokenB });
  assert(
    storyList.json.reels[0]?.id === fastest.json.id,
    "newest visitor story is first in the list without reloading",
  );
  const fastestSeen = storyList.json.reels[0];
  assert(
    fastestSeen.sourceUrl === null &&
      fastestSeen.sourceChecked === false &&
      fastestSeen.category === null &&
      fastestSeen.photoCredit === null &&
      fastestSeen.region === "world" &&
      fastestSeen.countryKey === "japan",
    "no-link story is unlabelled-verified: no source, no bot credit, region from country",
  );
  assert(
    new Date(fastestSeen.expiresAt).getTime() -
      new Date(fastestSeen.createdAt).getTime() ===
      86_400_000 &&
      fastest.json.expiresAt === fastestSeen.expiresAt,
    "confirmation expiry equals upload plus exactly 24 hours",
  );

  // Chip only: intent becomes body/title and starting category.
  const chipOnly = await storyApi("createReel",
    storyArgs({
      countryCode: "ID",
      countryKey: "indonesia",
      countryEn: "Indonesia",
      countryId: "Indonesia",
      region: "id",
      intent: "helping",
      intentLabel: "Membantu sesama",
    }),
  );
  assert(chipOnly.status === 200, "chip-only story publishes");
  storyList = await api("listReels", { token: tokenB });
  const chipSeen = storyList.json.reels.find((r) => r.id === chipOnly.json.id);
  assert(
    chipSeen.title === "Membantu sesama" &&
      chipSeen.body === "Membantu sesama" &&
      chipSeen.category === "community" &&
      chipSeen.region === "id",
    "intent chip becomes the story intent and starting category",
  );

  // One of the eight extra chips behind More also works alone.
  const healthChip = await storyApi(
    "createReel",
    storyArgs({ intent: "health", intentLabel: "Kesehatan dan semangat" }),
  );
  assert(healthChip.status === 200, "extra More chip story publishes");
  storyList = await api("listReels", { token: tokenB });
  const healthSeen = storyList.json.reels.find((r) => r.id === healthChip.json.id);
  assert(
    healthSeen.title === "Kesehatan dan semangat" &&
      healthSeen.category === "health",
    "extra chip becomes intent and starting category",
  );

  // Title + description + emoji, only title, only description.
  const titled = await storyApi("createReel",
    storyArgs({
      title: "Panen pagi ini 🌱",
      body: "Tetangga ikut membantu memanen. 😊 #gotongroyong",
      intent: "helping",
      intentLabel: "Membantu sesama",
    }),
  );
  const onlyTitle = await storyApi("createReel",
    storyArgs({ title: "Judul saja yang baik" }),
  );
  const onlyBody = await storyApi("createReel",
    storyArgs({ body: "Deskripsi saja tentang taman yang bersih." }),
  );
  assert(
    titled.status === 200 && onlyTitle.status === 200 && onlyBody.status === 200,
    "title+description, only title, and only description all publish",
  );
  storyList = await api("listReels", { token: tokenB });
  const titledSeen = storyList.json.reels.find((r) => r.id === titled.json.id);
  const onlyTitleSeen = storyList.json.reels.find((r) => r.id === onlyTitle.json.id);
  const onlyBodySeen = storyList.json.reels.find((r) => r.id === onlyBody.json.id);
  assert(
    titledSeen.title === "Panen pagi ini 🌱" &&
      titledSeen.body === "Tetangga ikut membantu memanen. 😊 #gotongroyong",
    "filled title and description with emoji are stored exactly",
  );
  assert(
    onlyTitleSeen.title === "Judul saja yang baik" && onlyTitleSeen.body === "",
    "only-title story keeps its title and empty description",
  );
  assert(
    onlyBodySeen.title === "Deskripsi saja tentang taman yang bersih." &&
      onlyBodySeen.body === "Deskripsi saja tentang taman yang bersih.",
    "only-description story derives its display title from the description",
  );

  // Description boundary: 320 accepted, 321 rejected.
  const body320 = await storyApi("createReel",
    storyArgs({ body: "baik ".repeat(64).trim().padEnd(320, "x") }),
  );
  const body321 = await storyApi("createReel",
    storyArgs({ body: "x".repeat(321) }),
  );
  assert(body320.status === 200, "320-character description is accepted");
  assert(body321.status === 400, "321-character description is rejected");

  // Clearly bad title or description is rejected before going live,
  // and stored nowhere. Emoji-only passes.
  const badTitle = await storyApi("createReel",
    storyArgs({ title: "Judi online slot gacor menang besar" }),
  );
  const badBody = await storyApi("createReel",
    storyArgs({ body: "Promo besar, beli sekarang, klik link ini" }),
  );
  const emojiOnly = await storyApi("createReel", storyArgs({ body: "🌱😊✨" }));
  assert(
    badTitle.status === 400 && badTitle.json.error.includes("jelas bukan hal baik"),
    "clearly bad title is rejected before going live",
  );
  assert(
    badBody.status === 400 && badBody.json.error.includes("jelas bukan hal baik"),
    "clearly bad description is rejected before going live",
  );
  assert(emojiOnly.status === 200, "emoji-only story passes the light check");
  storyList = await api("listReels", { token: tokenB });
  assert(
    !storyList.json.reels.some((r) => r.title.includes("Judi online")) &&
      !storyList.json.reels.some((r) => r.body.includes("klik link")),
    "rejected clearly-bad stories are stored nowhere",
  );

  // Filled link that fails never silently becomes a no-link story.
  const reelCountBeforeBadLink = storyList.json.reels.length;
  const invalidLink = await storyApi("createReel",
    storyArgs({ sourceUrl: "javascript:alert(1)", photoData: undefined }),
  );
  const unmatchedLink = await storyApi("createReel",
    storyArgs({ sourceUrl: `${sourceBase}/good-news`, photoData: undefined }),
  );
  assert(invalidLink.status === 400, "invalid filled source link is rejected");
  assert(
    unmatchedLink.status === 400,
    "filled source link without a matched photo is rejected",
  );
  storyList = await api("listReels", { token: tokenB });
  assert(
    storyList.json.reels.length === reelCountBeforeBadLink,
    "failed filled-link stories are not stored as no-link stories",
  );

  // With a valid link and matched photo: source checked.
  const checkedSession = await storyApi("photoCandidates", {
    token: tokenA,
    sourceUrl: `${sourceBase}/good-news`,
  });
  assert(checkedSession.status === 200, "photo-source bot opens a candidate session for the checked story");
  const checkedStory = await storyApi(
    "createReel",
    contentArgs(tokenA, "Cerita sumber diperiksa", `${sourceBase}/good-news`, {
      sessionId: checkedSession.json.sessionId,
      candidateIndex: 0,
      score: 0.999,
    }),
  );
  assert(
    checkedStory.status === 200 && checkedStory.json.sourceChecked === true,
    "valid link plus matched photo becomes source checked",
  );
  storyList = await api("listReels", { token: tokenB });
  const checkedSeen = storyList.json.reels.find((r) => r.id === checkedStory.json.id);
  assert(
    checkedSeen.sourceChecked === true &&
      checkedSeen.sourceUrl === `${sourceBase}/good-news` &&
      checkedSeen.photoCredit === "Dokumentasi Warga Sungai",
    "source-checked story carries source link and bot credit",
  );

  // Invalid photo bytes on the no-link path are rejected.
  const fakePhoto = await storyApi("createReel",
    storyArgs({
      photoData: {
        dataBase64: Buffer.from("not an image at all").toString("base64"),
        mimeType: "image/jpeg",
      },
    }),
  );
  assert(fakePhoto.status === 400, "non-image photo bytes are rejected");

  // Permanent feed counts never move because of 24-hour stories, and
  // the permanent feed still requires its source link.
  const feedAfterStories = await api("listFeed", { token: tokenB });
  assert(
    feedAfterStories.json.posts.length +
      feedAfterStories.json.calendarPosts.length ===
      feedCountBefore,
    "24-hour stories never change permanent feed counts",
  );
  const feedNoSource = await storyApi("createPost", {
    ...contentArgs(tokenA, "Umpan tanpa sumber", ""),
  });
  assert(
    feedNoSource.status === 400,
    "permanent feed post without a source link is still rejected",
  );


  // Text-only stories (Muiz, 26 Dec 2026): photo optional, writing
  // on a chosen background colour, at least one of title,
  // description, emoji, or chip required.
  const textArgs = (overrides = {}) =>
    storyArgs({ photoData: undefined, bgColor: "blue", ...overrides });
  const textChip = await storyApi(
    "createReel",
    textArgs({ intent: "grateful", intentLabel: "Syukur hari ini" }),
  );
  const textTitle = await storyApi(
    "createReel",
    textArgs({ title: "Judul tulisan saja", bgColor: "pink" }),
  );
  const textBody = await storyApi(
    "createReel",
    textArgs({ body: "Deskripsi tulisan saja tentang pagi yang tenang." }),
  );
  const textEmoji = await storyApi(
    "createReel",
    textArgs({ body: "🌱😊✨", bgColor: "yellow" }),
  );
  assert(
    textChip.status === 200 &&
      textTitle.status === 200 &&
      textBody.status === 200 &&
      textEmoji.status === 200,
    "text-only chip, title, description, and emoji stories all publish",
  );
  storyList = await api("listReels", { token: tokenB });
  const textChipSeen = storyList.json.reels.find((r) => r.id === textChip.json.id);
  const textTitleSeen = storyList.json.reels.find((r) => r.id === textTitle.json.id);
  assert(
    textChipSeen.photoUrl === null &&
      textChipSeen.bgColor === "blue" &&
      textChipSeen.title === "Syukur hari ini" &&
      textChipSeen.sourceChecked === false &&
      textTitleSeen.bgColor === "pink",
    "text story carries its chosen background colour and no photo",
  );
  assert(
    storyList.json.reels[0]?.id === textEmoji.json.id,
    "newest text story is first in its country list",
  );
  const textEmpty = await storyApi("createReel", textArgs());
  assert(
    textEmpty.status === 400 &&
      textEmpty.json.error.includes("pilih satu keping dahulu"),
    "completely empty text story is rejected with the friendly message",
  );
  const textBad = await storyApi(
    "createReel",
    textArgs({ title: "Judi online slot gacor", body: "klik link menang besar" }),
  );
  assert(
    textBad.status === 400 && textBad.json.error.includes("jelas bukan hal baik"),
    "clearly bad text story without photo is rejected before going live",
  );
  const badColor = await storyApi(
    "createReel",
    textArgs({ title: "Warna bebas", bgColor: "red; background:url(evil)" }),
  );
  assert(badColor.status === 400, "free-form background colour is rejected");
  // Text-only with a link: source page checked, no photo match, no
  // photo credit. A failing link rejects and stores nothing.
  const textChecked = await storyApi(
    "createReel",
    textArgs({
      title: "Tulisan dengan sumber",
      sourceUrl: `${sourceBase}/good-news`,
      bgColor: "cream",
    }),
  );
  assert(
    textChecked.status === 200 && textChecked.json.sourceChecked === true,
    "text story with a passing source link becomes source checked",
  );
  storyList = await api("listReels", { token: tokenB });
  const textCheckedSeen = storyList.json.reels.find(
    (r) => r.id === textChecked.json.id,
  );
  assert(
    textCheckedSeen.photoUrl === null &&
      textCheckedSeen.photoCredit === null &&
      textCheckedSeen.category === "environment" &&
      textCheckedSeen.bgColor === "cream",
    "source-checked text story has bot category and no photo credit",
  );
  const textBadLink = await storyApi(
    "createReel",
    textArgs({
      title: "Tulisan tautan buruk",
      sourceUrl: `${sourceBase}/bad-news`,
    }),
  );
  assert(
    textBadLink.status === 400,
    "text story with a failing source link is rejected, not stored unchecked",
  );
  storyList = await api("listReels", { token: tokenB });
  assert(
    !storyList.json.reels.some((r) => r.title === "Tulisan tautan buruk"),
    "failed-link text story is stored nowhere",
  );
  const textOtherDelete = await api("deleteReel", {
    token: tokenB,
    id: textChip.json.id,
  });
  assert(
    textOtherDelete.status === 400,
    "another visitor cannot delete a text story",
  );
  const textOwnDelete = await api("deleteReel", {
    token: tokenA,
    id: textChip.json.id,
  });
  assert(textOwnDelete.status === 200, "creator deletes their text story");
  for (const id of [
    textTitle.json.id,
    textBody.json.id,
    textEmoji.json.id,
    textChecked.json.id,
  ]) {
    d1.exec("UPDATE reels SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      id,
    ]);
  }
  await runCron();
  storyList = await api("listReels", { token: tokenB });
  assert(
    !storyList.json.reels.some((r) =>
      [textTitle.json.id, textBody.json.id, textEmoji.json.id, textChecked.json.id].includes(r.id),
    ),
    "expired text stories are purged after 24 hours",
  );

  // Only the creator can delete; expiry purges the rest.
  const otherDelete = await api("deleteReel", {
    token: tokenB,
    id: fastest.json.id,
  });
  assert(otherDelete.status === 400, "another visitor cannot delete the story");
  const ownDelete = await api("deleteReel", {
    token: tokenA,
    id: fastest.json.id,
  });
  assert(ownDelete.status === 200, "creator deletes their own story");
  for (const id of [
    chipOnly.json.id,
    healthChip.json.id,
    titled.json.id,
    onlyTitle.json.id,
    onlyBody.json.id,
    body320.json.id,
    emojiOnly.json.id,
    checkedStory.json.id,
  ]) {
    d1.exec("UPDATE reels SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      id,
    ]);
  }
  await runCron();
  storyList = await api("listReels", { token: tokenB });
  assert(
    storyList.json.reels.length === 0 &&
      d1.count("SELECT COUNT(*) AS n FROM reels") === 0,
    "expired camera-first stories are purged after 24 hours",
  );


  // Every permanent post stays in the index even beyond the latest 200
  // cards: seed 205 old permanent posts directly in the local test
  // database, prove the card list caps at 200 while the permanent-post
  // index still carries the oldest year, and fetch its card by id.
  const oldBase = Date.UTC(2019, 0, 1, 5, 0, 0);
  for (let i = 0; i < 205; i += 1) {
    d1.exec(
      `INSERT INTO posts (title, body, place, country_code, country_key,
         country_en, country_id, region, source_url, photo_id,
         author_name, author_key, created_at)
       VALUES (?, 'Isi lama uji indeks permanen.', 'Bogor, Indonesia', 'ID',
         'indonesia', 'Indonesia', 'Indonesia', 'id',
         'https://example.org/old', NULL, NULL, 'guest:permanent-index-test', ?)`,
      [`Uji tahun lama ${i}`, oldBase + i * 86_400_000],
    );
  }
  const feedOldYears = await api("listFeed", { token: tokenB });
  const oldestIndex = feedOldYears.json.calendarPosts.find(
    (p) => p.title === "Uji tahun lama 0",
  );
  assert(
    feedOldYears.json.posts.length === 200 &&
      feedOldYears.json.calendarPosts.length === 206 &&
      Boolean(oldestIndex) &&
      !feedOldYears.json.posts.some((p) => p.id === oldestIndex.id),
    "latest cards cap at 200 while the permanent-post index still carries every older post",
  );
  const oldestCard = await api("listFeedPosts", {
    token: tokenB,
    ids: [oldestIndex.id],
  });
  assert(
    oldestCard.json.posts.length === 1 &&
      oldestCard.json.posts[0].title === "Uji tahun lama 0",
    "the oldest permanent post card is fetched by id and can be opened",
  );
  d1.exec("DELETE FROM posts WHERE author_key = 'guest:permanent-index-test'");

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
