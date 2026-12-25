# Good News Feed

A social feed that only shows good things happening in the world. Built for
[poidh Base Bounty 1627](https://poidh.xyz/base/bounty/1627).

**Live app:** https://good-news-feed.muizfingerstyle.workers.dev

The live app runs on Cloudflare Workers Free with Static Assets, one shared
D1 database, a Cron Trigger every minute, and Workers AI. No account is
needed to explore, post, like, comment, or share. There is no R2, no card,
and no paid plan.

Ringkasan bahasa Indonesia ada di bagian akhir berkas ini.

## What it does

- **Permanent home feed** with 36 curated, source-linked good-news stories
  from Indonesia and around the world, in English and Indonesian, with
  source photographs, publisher names, and links to the original reporting.
  A discovery bot also inserts fresh permanent posts labelled
  “Automatically discovered / Ditemukan otomatis” (see below).
- **Read story panel:** each curated story opens a panel with fuller context
  (two to three extra paragraphs in English and Indonesian, written from the
  story's own source). The text area scrolls up and down; the source,
  copy-link, and close buttons stay at the bottom of the panel.
- **Visitor posts:** the green plus button creates a permanent home-feed
  post. It appears as a feed card for every visitor, can be searched, liked,
  commented on, shared, and saved, and never expires.
- **24-hour visitor stories (camera first, effortless):** Create story
  opens Take a photo / Choose a photo / Write only directly, never an
  empty form. A photo is optional: Write only shows the words on a
  chosen background colour (green, blue, yellow, pink, purple, or
  cream, from a server allowlist, never visitor CSS), and a story
  without a photo needs at least a title, a description, an emoji, or
  one chip. With a source link and no photo, the bot checks the source
  page itself, there is no photo match and no photo credit, and the
  story is labelled Source checked only when that page passes. The
  full-photo preview shows an optional Title, an optional Description
  (320 characters, emoji can be inserted into whichever field is
  focused), one-tap good-intent chips — six shown directly (A good
  moment today, Helping others, Beautiful nature, Family and friends,
  Animals and plants, A small win) and eight more behind a More button
  (Health and energy, Learning something new, Food and harvest, Places
  and journeys, Creativity and making, Sport and movement, Community
  and teamwork, Grateful today), one chip at most, always optional, a small country chip guessed from the browser time zone
  or language or remembered from the visitor's last choice on their own
  device (one tap to change, no precise-location permission), a folded
  optional source link, and one big Share for 24 hours button. The
  fastest path is photo, then Share. After sharing, a friendly
  confirmation names the exact disappearance time (upload + 24 hours)
  and the story appears first in its origin country's visitor-story
  list without reloading; country circles follow the newest story.
  A visitor story is a photo and text, not a video. It is visible to
  every visitor without an account, shows its remaining time, and is
  deleted automatically — photo, reactions, and comments included —
  exactly 24 hours after it was created. Only its creator can delete it
  early. Visitor stories never become feed cards and never enter the
  permanent feed counts. The story viewer's bottom row is Good News
  Feed's own design, layout B "Satu Nampan Kaca" (one glass tray)
  chosen by Muiz from eight layout examples: three solid emoticon
  bubbles at the left (🤗 Warm hug, ❤️ Love, 🫂 Hug support), the
  blue labelled **Comment** pill with its live comment count in the
  middle, and the green labelled **Share** pill with the site's
  sprout mark and its live share count at the right, all 44px tall
  inside one translucent cream glass tray with even 8px gaps on both
  sides of **Comment**; on desktop the tray is capped at 448px and
  centred inside the 540px viewer so the pills never overstretch. Counts of zero are never written:
  the pills read simply **Comment** and **Share** until the first
  comment or share, then **Comment 1**, **Share 5**, and so on. The
  share count is recorded on the server once per visitor per story,
  only when a share choice is actually started (Facebook, X,
  Instagram, Farcaster) or a link copy succeeds; opening and closing
  the sheet records nothing, and the number means a share was
  started from this site, not proof a post was finished in that app.
  There is no Saved button on a 24-hour story. Each visitor
  holds one active reaction per story; tapping another moves it,
  tapping the same one cancels it, and likes from before reactions
  existed read back as Love. While a story is open, comment, reaction, and share
  counts are rechecked every 10 seconds while the page is
  visible, so five comments from other visitors turn the pill into
  "Comment 5" without a reload, with a one-shot gentle pulse and a
  small "New" marker until the list is opened; a failed recheck keeps
  the last correct numbers. Tapping the Comment pill opens other
  visitors' public comments in a light translucent paper card above
  the bottom row before any typing, oldest at the top and newest at
  the bottom, with the story background still visible. The
  **Comment…** writing column lives only at the foot of that card,
  with a small emoji button inside it and a green paper-plane send
  button when there is text; a sent comment appears at the bottom of
  the list immediately, and a failed send keeps the words in the
  column with a clear message.
- **One shared database:** every visitor reads the same D1 database, so a
  post created by one visitor is visible to all, and when its creator
  deletes it (with a Cancel/Delete confirmation), it disappears for
  everyone. Only the creator can delete their own post or visitor story; the server
  rejects deletion by anyone else.
- **Unique story addresses:** every curated story lives at
  `/story/curated-<id>` and every permanent visitor or automatically
  discovered post at `/story/post-<id>`. Opening the address directly opens that story's
  Read story panel, and the server answers with that story's own Open
  Graph and Twitter Card preview (title, summary, and photo) before any
  JavaScript runs. Facebook, X, Farcaster, Instagram copy text, and
  copy-link all use the story address; the open-source button still
  goes to the original reporting. Visitor stories keep sharing their source link. A deleted
  post's address answers an honest 404 with none of its old title, body,
  or photo. Every curated story's share preview is a static
  1200 × 630 JPEG at `/assets/preview-story-<id>.jpg` (a derivative crop
  of the story photo; story 25 uses the branded image because its card
  photo is only 180 × 135). Only the home page share image carries the
  “built for poidh bounty 1627” badge; curated, visitor, and automatically
  discovered story previews use that story's own photo with its title and
  summary in the metadata, without a bounty badge. The site also has real
  favicons, `robots.txt`, and a `sitemap.xml` listing the home page, all
  36 curated stories, and live permanent posts.
- **Like counts for everyone:** feed cards show the numeric like count to
  the liker and to other visitors alike; the heart state itself is
  per-visitor.
- **Live statistics:** the hero count, the five About statistics boxes
  (stories, countries, visitor posts, automatically discovered, curated),
  the filter counts, and the closing cards all read the same live feed
  data. An open page re-checks every 20 seconds and when the tab becomes
  visible again, so a new automatic or visitor post raises the numbers
  without a reload; the marker always reads STATISTICS LIVE with a
  pulsing green dot, and if one check fails the last correct numbers stay
  while the next check retries.
- **Checker bot — permanent feed strict, 24-hour story light:** a
  permanent visitor feed post still requires a source link: the bot
  opens it, extracts the readable text, and asks Workers AI whether
  that page itself is good news; the photo must match that page (next
  bullet) and the bot writes the credit and category. If the source
  cannot be read, is not good news, or the verdict is unclear or
  unavailable, the post is rejected visibly and nothing is stored.
  A 24-hour visitor story may leave the source link empty. With a link,
  the same source and photo check applies and the story is labelled
  "Source checked" with the bot's credit and category; a filled link
  that fails is rejected visibly with a one-tap choice to clear the
  link and share as the visitor's own story instead — it never
  silently becomes a no-link story. Without a link it is the visitor's
  own story, labelled "Visitor story · no source link", category from
  the intent chip (or "From you"), credit "Visitor photo", region from
  the chosen country, and it is never called verified. Before any
  24-hour story goes live, a light check reads its title, description,
  and intent chip (and the source page when a link is given): only
  something clearly not a good thing — violence, death or tragedy as
  the main content, hate, sexual content, scams, gambling, advertising
  or spam — is rejected before going live, with every field intact to
  edit. Doubtful, short, empty, emoji-only, and chip-only stories pass
  without extra forms. Honest limit: the bot judges those words and
  the source page when given; it does not reliably judge the camera
  photo itself, and there is no report button or owner review queue
  yet.
- **Photo-source bot (permanent feed, and 24-hour stories with a
  link):** the visitor photo must be taken directly from the
  entered good-news source link. A no-link 24-hour story instead
  stores the visitor's own compressed photo after the server verifies
  its size limit and image magic bytes; it is credited "Visitor
  photo", never as a source photo. The form states this on the photo box,
  with an exclamation button opening the full rule. The bot collects the
  article images of the source page (any one of them may be used; logos,
  icons, and related-story thumbnails do not count), the browser
  fingerprints the attached photo against them, and a photo from anywhere
  else is rejected visibly with the rule repeated. On a match the server
  fetches and stores that source image itself — visitor photo bytes are
  never stored — and writes the photo credit automatically from the
  source page: the photographer or organisation when the page states it,
  otherwise the publisher or site name, otherwise the source domain. A
  credit is never invented, and matching proves where the photo came
  from, not a licence to republish it.
- **Automatic discovery bot with a ready queue:** finding and
  inserting are separate jobs. A background fill every 30 minutes
  (04:30–23:30 WIB) reads a narrow list of trusted RSS feeds
  (dedicated good-news outlets plus ANTARA, Mongabay, UN News, The
  Guardian, and BBC News), opens the original source page, and stores
  candidates that pass every gate below in a ready queue of at most
  eight, with their bilingual title and summaries, proved place and
  country, category, story date, source photo address and hash, and
  traceable photo credit. Filling never inserts a feed post. The
  spaced insertion slot (target ten unique posts per Asia/Jakarta
  calendar day, normally one post at a time with a gap of roughly
  80–105 minutes, a normal day running 05:50–20:50 WIB; only a
  late-evening catch-up attempt may insert two, recorded in the run
  audit) takes the best ready candidate, re-checks it immediately
  before inserting — freshness, duplicates against everything now in
  the feed, the daily cap, and the exact photo bytes, hash, and
  credit prepared earlier — and inserts it labelled “Automatically
  discovered” in English and “Ditemukan otomatis” in Indonesian on
  the card and in Read story. A ready candidate that fails the
  re-check is marked with its reason and the next ready candidate is
  tried, still at most one post per normal slot. Only when the queue
  cannot fill the slot does the bot fall back to searching directly
  at the insertion minute, as it did before the queue existed.
  Queued candidates that pass the seven-day freshness bound or become
  duplicates are pruned with a recorded reason, never inserted, and
  their history rows stay. Ten is a target with the quality filter
  intact, never a reason to insert a duplicate or a weak story: if
  fewer candidates genuinely pass, fewer enter. Every candidate needs
  a fresh date (preferred within 72 hours, at most seven days, shown
  honestly), a proved place and country, a concrete good result,
  bilingual title and two-sentence summaries bound to the source
  page, and an article photo taken directly from that page with
  traceable credit; the photo/credit gate runs before the AI call so
  candidates that would die on their photo do not spend it. An
  Indonesian glossary guard fixes certain terms deterministically
  (otter = berang-berang, never beruang air, which is the tardigrade;
  waterfront = tepi perairan; wildlife = satwa liar) and rejects
  uncertain species translations instead of guessing. Duplicates are
  rejected in layers — normalised source address, the same event
  from another publisher, a similar title, the same photo hash, seen
  and queued candidates recorded with their status and reason, and
  unique database indexes plus a conditional insert so concurrent
  attempts cannot make two cards. A feed answering 403 or 429 is
  stopped for that attempt and never bypassed.
  `AUTO_DISCOVERY_ENABLED=false`, or
  `app_meta.discovery_enabled='false'` in D1, stops the bot without
  deleting posts it already inserted; visitors cannot delete
  automatic posts. Each fill and each insertion slot leaves its own
  audit row (feeds checked, candidates found/examined/rejected,
  duplicates rejected, queued or accepted and from queue or direct
  search, ready count before/after, next fill and next slot).
- **Interface details:** a Dynamic Island-style header capsule that shrinks
  and disappears while scrolling down and returns while scrolling up, a
  green handwritten "built for poidh bounty 1627" link to the bounty page,
  varied pastel card colours, search, a ticker of full official country
  names, share to Facebook/X/Instagram/Farcaster or copy link, and
  separate Liked and Saved pages. The feed filter rows are All, one
  green ♥ My interests button, and Indonesia, All countries across
  the full filter width, Today,
  7 days, and 30 days in one row, then Pick a date across the full
  filter width, with search below. The seven filter buttons use
  varied pastel colours — light green, soft coral, sky blue, mint,
  butter yellow, lavender, and soft pink — and a selected button
  uses the deeper shade of its own colour with a firmer black
  border and a small check badge. All shows every permanent story,
  Indonesia shows Indonesian stories, and All countries opens the
  list of countries that have stories with their counts. Today is
  the current Asia/Jakarta date, 7 days is today plus the six
  previous dates, 30 days is today plus the twenty-nine previous
  dates, and Pick a date uses the browser or phone date picker for
  one chosen date. Every date choice follows the Asia/Jakarta date
  a post was first created in this feed, including curated, visitor,
  and automatically discovered posts. Each card separates that
  Posted date from the original News date; visitor stories do not
  enter the permanent-feed date filter. Date-button counts come
  from the active country and search without the active date choice,
  so they match the cards each choice shows. Country, date, and
  search narrow the same feed together. All clears the country and
  date choices while keeping the active search; tapping the active
  date button again, or the cross on its marker, clears only the
  date. There is no stacked calendar panel and no second All button
  in the date row. The one interest button opens favourite
  categories and countries saved only on the visitor's device, with
  no account and nothing sent to the server; a permanent-feed story
  matches when its category or its country is chosen, the button
  number counts matching stories live from the same feed index as
  the cards (zero is never written, and a fresh matching story
  pulses the button once with a small New marker while the interest
  view is off), country, date, and search narrow the interest result
  further, and All returns to the whole feed without erasing the
  saved choices. Interests never filter or count 24-hour visitor
  stories and do not change the discovery bot or the statistics.
  A mini light-blue single circular-arrow refresh button at the
  top right of the feed hides while scrolling down to read and
  appears again when scrolling up; tapping it fetches the
  latest permanent feed and 24-hour stories already on the server
  at once without reloading or losing filter, interest, search, or
  scroll place, a pink badge counts new stories that entered the
  active view while reading deep in the feed, and it never orders
  the discovery bot to search for news.
  The displayed visitor photo is the matched source image, stored as a
  D1 blob under D1's row-size limit, with its bot-written credit in the
  white box that follows the credit text length.

## Honest limits

- Automatic discovery targets ten unique posts a day but does not
  guarantee ten: a source can block the bot (Good News Network's feed
  answered 403 on 25 December 2026 and is now checked only occasionally
  in the rotation), a day can have fewer stories that pass every check,
  and the bot then inserts only those and records why. Summaries and
  translations are written by Workers AI from the source page and are
  validated for length, proved country and place, grounded digit
  numbers, category, photo, credit, and duplicates, but a translation
  can still be awkward or miss a nuance; the original source link is
  always on the card. Photo matching proves the photo came from the
  source page, not a republication licence, unless the credit itself
  states one.
- The ready queue makes the ten-a-day target more reachable — the
  bot no longer starts searching from zero at the insertion minute,
  which left four slots empty on 25 December 2026 — but it does not
  guarantee ten either: the queue can only hold candidates that
  genuinely passed every gate, and a full queue never bursts posts.
  Honest history: on 25 December 2026 the scheduled bot inserted six
  posts itself (post-12, post-14 to post-18), one more entered on an
  extra attempt triggered by the site's maker (post-13), and three
  maker-assisted posts entered on 26 December (post-19 to post-21);
  the bot did not reach ten on its own that day.
- The checker bot judges only the source page, by design. Visitor-written
  text that does not match its source can therefore pass if the source
  itself is genuinely good news. The photo is the exception: it must
  match an article image on the source page. A heavily cropped photo
  (about 80% or less of the original kept) is not recognised and is
  rejected; the visitor attaches the image as it appears on the source
  page instead. A source page that blocks the bot or shows no readable
  article image cannot be used until it can be read.
- The photo-source bot and the automatic discovery bot run on the live
  site. The first automatic post entered on 25 December 2026 at
  09:44 WIB; its first stored photo credit was a generic site tagline,
  which was corrected the same morning from the source page's banner
  credit, and the bot now rejects generic tagline credits.
- Free-tier limits apply: if a daily Cloudflare free allowance (requests,
  D1 rows, Workers AI neurons) is exhausted, the affected action pauses
  until the allowance resets instead of producing a bill. Reading the feed
  keeps working when the checker allowance is exhausted; creating posts is
  refused visibly until it resets.

## How it works

- **Static Assets** serves the built client in `dist/client/` (including the
  22 story photographs at stable `/assets/story-<id>.jpg` paths, the
  36 static share previews at `/assets/preview-*.jpg`, the share
  image, and the favicons). The Worker runs first for every path
  (`run_worker_first` in `wrangler.jsonc`) so it can answer the API,
  visitor photos, unique story addresses with server-side previews,
  `robots.txt`, `sitemap.xml`, and honest 404 pages. Home and story HTML
  are `no-store` and name content-hashed JavaScript and CSS, so a phone
  cannot pair a fresh page with a stale fixed-name bundle after a deploy;
  stable `main.js` and `main.css` aliases contain the same current build
  with `no-cache` for pages opened before publication.
- **One shared D1 database** (migrations `0001`–`0007`) stores permanent
  feed posts (visitor and automatically discovered, with bilingual
  fields, publisher, story date, normalised source address, event
  fingerprint, and photo hash for auto posts), discovery candidates and
  run audits, 24-hour visitor stories, reactions, comments, visitor photos,
  their bot-written photo credits, and short-lived photo-match sessions. The
  matched source image is stored as a D1 blob; the Worker only stores a
  variant of at most 1,500,000 bytes, safely under D1's 2,000,000-byte
  row limit.
- **Dynamic responses and visitor photos use `Cache-Control: no-store`**,
  so creations and deletions are visible to other visitors immediately.
  Static files use `public/_headers`.
- **Cron Trigger every minute** deletes visitor stories past their
  24 hours and expired legacy visitor-story lists, together with their
  photos, reactions, and comments, in one atomic D1 batch, and runs automatic
  discovery when its next spaced insertion slot is due, otherwise a
  background ready-queue fill when that schedule is due (a cheap no-op
  check on other minutes, one shared lock row so fill and insertion
  never overlap). The permanent feed is never
  touched by the cleanup. The same cleanup also runs on related reads,
  and expired visitor stories are never sent to any visitor.
- **No visitor accounts.** Each visitor's browser keeps its own random
  token; the server stores only a fingerprint of it. That token is the
  creator proof for deleting your own post or visitor story.
- **Feed owner:** an optional `OWNER_TOKEN` secret lets the owner moderate
  comments and post as the owner. It is set with
  `npx wrangler secret put OWNER_TOKEN` and is never committed.

## Run and test locally

Requires Node.js 22.5 or newer.

```bash
npm install
npm run build            # build dist/client/ for Static Assets
npm run db:migrate:local # apply migrations to local D1
npm run dev              # wrangler dev --local
npm run typecheck        # typecheck client and Worker
npm test                 # build + local + discovery + Wrangler tests
```

Workers AI has no local simulation. Under `wrangler dev --local`, reading
the feed works, but creating a post or visitor story is refused visibly because the
bot cannot judge the source. That fail-closed behaviour is intended.

Verified locally on 26 December 2026: typecheck passes;
`scripts/test-local.mjs` passes 447 checks, `scripts/test-discovery.mjs`
passes 70 checks (normalised-address, same-event, similar-title, and
same-photo duplicates, concurrent insertion creating one card, the
ten-a-day cap, the spaced one-at-a-time schedule with late catch-up of
at most two, prefilter rejections, a 403 feed not stopping an attempt,
summary-format repair, carry-forward re-judging of format-failed
candidates, banner photo credit, localised place, the Indonesian
glossary guard, background queue fill inserting nothing, a full queue
stopping the fill, expired and duplicate ready candidates pruned with
reasons, a failed photo re-check falling through to the next ready
candidate with still one post, concurrent queue slots creating one
card, and the daily cap keeping a ready candidate queued), and
`scripts/test-wrangler.mjs` passes 158 checks with real Wrangler local
dev, local D1 migrations, Static Assets, the share image and favicons,
and the scheduled handler.

## Deploy your own copy

Everything runs on a free Cloudflare account; no card, domain purchase, or
paid plan is required.

```bash
npm install
npx wrangler login
npx wrangler d1 create good-news-feed
```

1. `npx wrangler login` opens a browser; sign in with your Cloudflare
   account. On first deploy Cloudflare also asks for a `workers.dev`
   subdomain name; your public address becomes
   `https://good-news-feed.<that-name>.workers.dev`.
2. `npx wrangler d1 create good-news-feed` prints a `database_id`. Put that
   value in `wrangler.jsonc`, replacing the placeholder `database_id`
   committed there, and set the Worker `name` in the same file to the name
   you want for your copy (the committed name is a local-proof name). Your
   copy needs its own database; no live database identifier or secret is
   committed in this repository.
3. Decide the legacy Indonesia/Bhutan visitor-story lists on a brand-new database
   before visitors use it: keep `SEED_LEGACY_REELS` as `"true"` to seed
   them once with a 24-hour countdown from first use, set it to `"false"`
   if they should never appear, or set `LEGACY_REELS_EXPIRES_AT` to an
   exact ISO end time. They are seeded once and never return after expiry.
4. Apply migrations to the real D1 database:

   ```bash
   npm run db:migrate:remote
   ```

5. Optionally set the owner secret (a long random token of 32–128
   characters, kept only in your own secret store and browser):

   ```bash
   npx wrangler secret put OWNER_TOKEN
   npx wrangler secret put OWNER_NAME   # optional owner display name
   ```

6. Deploy:

   ```bash
   npm run deploy
   ```

7. Check the public address without signing in: open
   `https://good-news-feed.<your-subdomain>.workers.dev`, confirm
   `/api/health` reports database `d1` and the checker configured, create
   one test post with a real good-news source link, open the same address
   in another browser to confirm the post is visible there, delete it as
   its creator, and confirm the other browser no longer sees it. Create
   one test visitor story and confirm it appears only in its country's
   visitor-story list.

## Free-tier notes

- D1 Free: one database up to 5 GB total storage; visitor photos use that
  space, guarded by the browser compressor and the Worker size cap.
- Workers AI Free has a daily neuron allowance; each post/story attempt
  spends some of it judging the source link. When it runs out, creation is
  refused visibly until the next allowance while reading keeps working.
- Free limits can change; check Cloudflare's official pricing pages on the
  day you deploy.

## License

MIT — see [LICENSE](LICENSE).

## Ringkasan bahasa Indonesia

Good News Feed adalah umpan sosial yang hanya menampilkan hal baik yang
terjadi di dunia, dibuat untuk
[poidh Base Bounty 1627](https://poidh.xyz/base/bounty/1627) dan hidup di
https://good-news-feed.muizfingerstyle.workers.dev tanpa perlu masuk akun.

Umpan beranda bersifat permanen dengan 36 cerita terkurasi bertautan sumber,
ditambah postingan permanen yang ditemukan bot sendiri dari umpan RSS
sumber tepercaya dan diberi label “Ditemukan otomatis” pada kartu dan
Baca cerita. Bot penemuan otomatis mempunyai antrean calon siap:
pengisian latar belakang setiap 30 menit (04.30–23.30 WIB) memeriksa
calon melalui gerbang yang sama dan menyimpan yang lolos, paling banyak
delapan calon siap, tanpa memasukkan feed apa pun. Jadwal penyisipan
berjeda mengambil calon siap terbaik, memeriksanya ulang tepat sebelum
masuk (kesegaran, kegandaan, batas harian, foto dan kredit yang sama),
lalu memasukkan paling banyak satu postingan; bila antrean tidak dapat
mengisi jadwal itu, bot mencari langsung seperti sebelumnya. Calon siap
yang melewati batas kesegaran tujuh hari atau menjadi ganda dikeluarkan
dengan alasan tercatat dan tidak dimasukkan. Sasarannya sepuluh
postingan unik per hari Asia/Jakarta, biasanya satu postingan pada satu
waktu dengan jeda sekitar 80 sampai 105 menit, bukan sepuluh sekaligus;
hanya percobaan susulan menjelang akhir hari yang boleh memasukkan
paling banyak dua, dan itu dicatat. Sepuluh adalah sasaran dengan
saringan mutu tetap, bukan janji: peristiwa yang sama dari penerbit
lain, judul mirip, foto sama, dan tautan sumber sama ditolak sebagai
postingan ganda, dan bila cerita yang benar-benar lolos kurang dari
sepuluh, yang masuk hanya yang lolos itu. Setiap postingan otomatis
wajib mempunyai tanggal segar yang ditampilkan jujur, tempat dan negara
yang terbukti, hasil baik yang nyata, judul dan ringkasan dua bahasa
yang terikat halaman sumber, serta foto artikel langsung dari halaman
sumber dengan kredit yang dapat ditunjuk. Kamus istilah Indonesia
memperbaiki padanan yang pasti (otter = berang-berang, bukan beruang
air; waterfront = tepi perairan; wildlife = satwa liar) dan menolak
terjemahan nama spesies yang tidak pasti. Sumber yang menjawab 403 atau
429 dihentikan pada percobaan itu dan tidak diakali. Catatan jujur:
pada 25 Desember 2026 bot jadwal memasukkan enam postingan sendiri
(post-12 dan post-14 sampai post-18), satu masuk pada percobaan
tambahan yang dipicu pembuat situs (post-13), dan tiga postingan
bantuan pembuat situs masuk pada 26 Desember (post-19 sampai post-21);
bot tidak mencapai sepuluh sendiri pada hari itu.
tombol Read story membuka konteks isi berita yang lebih lengkap dalam
bahasa Inggris dan bahasa Indonesia, dan teksnya dapat digulir ke bawah dan
ke atas. Tombol tambah hijau membuat postingan umpan permanen, sedangkan
tombol Buat cerita langsung membuka Ambil foto/Pilih foto/Tulis saja:
foto boleh kosong, Tulis saja menampilkan tulisan di atas warna latar
pilihan (hijau, biru, kuning, merah muda, ungu, krem dari daftar izin
server, bukan CSS pengunjung) dan cerita tanpa foto memerlukan paling
sedikit judul, deskripsi, emoji, atau satu keping; dengan tautan tanpa
foto bot memeriksa halaman sumbernya, tanpa pencocokan foto dan tanpa
kredit foto. Pratinjau foto penuh dengan Judul dan Deskripsi yang boleh kosong (emoji dapat disisipkan
ke kolom yang sedang fokus), keping maksud baik satu ketuk, keping negara
yang tertebak dari zona waktu/bahasa peramban atau teringat dari pilihan
terakhir di perangkat pengunjung, tautan sumber terlipat yang boleh
kosong, dan satu tombol besar Bagikan 24 jam. Jalur tercepatnya cukup
foto lalu Bagikan; konfirmasi menyebut jam hilang tepat unggah+24 jam dan
cerita langsung urutan paling atas negara asalnya. Cerita pengunjung
(foto dan tulisan, bukan video) terhapus otomatis tepat 24 jam sesudah
dibuat dan tidak masuk hitungan umpan permanen. Semua pengunjung membaca satu basis data D1 yang sama, sehingga
postingan yang dihapus pembuatnya hilang juga untuk pengunjung lain, dan
hanya pembuat yang dapat menghapus postingannya sendiri. Jumlah suka tampil
untuk semua pengunjung. Umpan permanen tetap ketat: tautan sumber wajib,
bot membuka halaman itu, meminta Workers AI menilai apakah halaman
tersebut kabar baik, mencocokkan foto dengan halaman sumber, lalu menulis
kredit dan kategori; kegagalan menolak secara terlihat. Cerita 24 jam
boleh tanpa tautan: dengan tautan pemeriksaan sumber+foto yang sama
berlaku dan berlabel Sumber diperiksa; tanpa tautan itu kisah pengunjung
sendiri berlabel Cerita pengunjung · tanpa tautan sumber dan tidak
disebut terverifikasi. Sebelum tayang, pemeriksaan ringan membaca
judul+deskripsi+keping maksud (dan halaman sumber bila tautan diisi);
hanya yang jelas bukan hal baik yang ditolak dengan isian utuh, yang
kosong/ragu/emoji saja/keping saja lolos. Batas jujurnya: bot menilai
kata-kata itu dan halaman sumber bila ada, bukan isi foto kamera secara
andal, dan belum ada tombol laporan atau antrean peninjauan pemilik.

Setiap cerita terkurasi mempunyai alamat unik `/story/curated-<id>` dan
setiap postingan permanen pengunjung atau ditemukan otomatis mempunyai
alamat unik `/story/post-<id>`, lengkap dengan pratinjau bagikan khusus
cerita itu dari sisi server. Hanya gambar pratinjau halaman utama yang
memakai lencana “built for poidh bounty 1627”; pratinjau cerita
terkurasi, postingan pengunjung, dan postingan otomatis memakai foto
cerita itu sendiri dengan judul dan keterangan cerita, tanpa lencana
bounty. Tombol bagikan dan salin tautan memakai alamat cerita di Good
News Feed, sedangkan tombol membuka sumber tetap menuju sumber aslinya.
Alamat postingan yang sudah dihapus pembuatnya menjawab 404 tanpa judul,
isi, atau foto lamanya.

Baris saringan umpan adalah Semua, satu tombol hijau ♥ Minat saya,
dan Indonesia, Semua negara
selebar daerah saringan, Hari ini, 7 hari, dan 30 hari dalam satu
baris, lalu Pilih tanggal selebar daerah saringan, dengan pencarian
di bawahnya. Ketujuh tombol saringan memakai warna pastel
bervariasi — hijau muda, koral lembut, biru langit, mint, kuning
mentega, lavender, dan merah muda lembut — dan tombol terpilih
memakai warna lebih pekat dari keluarga warnanya sendiri dengan
garis tepi hitam lebih tegas dan tanda centang kecil. Semua
menampilkan semua cerita permanen, Indonesia
menampilkan cerita Indonesia, dan Semua negara membuka daftar negara
yang mempunyai cerita beserta jumlahnya. Hari ini adalah tanggal
berjalan menurut Asia/Jakarta, 7 hari adalah hari berjalan dan enam
tanggal sebelumnya, 30 hari adalah hari berjalan dan dua puluh
sembilan tanggal sebelumnya, dan Pilih tanggal memakai pemilih
tanggal bawaan peramban atau telepon untuk satu tanggal pilihan.
Setiap pilihan tanggal mengikuti tanggal postingan pertama dibuat
di umpan ini menurut Asia/Jakarta, termasuk cerita terkurasi,
postingan pengunjung, dan postingan yang ditemukan otomatis.
Setiap kartu memisahkan tanggal Diposting itu dari tanggal Berita
aslinya; cerita pengunjung tidak masuk saringan tanggal umpan
permanen. Jumlah tombol tanggal
berasal dari negara dan pencarian yang aktif tanpa pilihan tanggal
yang aktif, sehingga cocok dengan kartu yang ditampilkan setiap
pilihan. Negara, tanggal, dan pencarian mempersempit umpan yang sama
bersama-sama. Semua menghapus pilihan negara dan tanggal sambil
mempertahankan pencarian yang aktif; mengetuk tombol tanggal aktif
lagi, atau tanda silang pada penandanya, hanya menghapus tanggal.
Tidak ada panel kalender bertumpuk dan tidak ada tombol Semua kedua
pada baris tanggal. Satu tombol minat itu membuka kategori dan negara
kesukaan yang tersimpan hanya di perangkat pengunjung, tanpa akun dan
tidak ada yang dikirim ke server; cerita umpan permanen cocok bila
kategorinya atau negaranya dipilih, angka pada tombol menghitung cerita
yang cocok secara hidup dari indeks umpan yang sama dengan kartu (angka
nol tidak pernah ditulis, dan cerita cocok yang baru datang membuat
tombol berdenyut halus satu kali dengan penanda Baru kecil selama
tampilan minat mati), negara, tanggal, dan pencarian mempersempit hasil
minat lebih lanjut, dan Semua kembali ke seluruh umpan tanpa menghapus
pilihan tersimpan. Minat tidak pernah menyaring atau menghitung cerita
pengunjung 24 jam dan tidak mengubah bot penemuan atau statistik.
Tombol segarkan satu panah melingkar biru muda mini di kanan atas
umpan hilang saat menggulir ke bawah membaca dan muncul lagi saat
menggulir ke atas; mengetuknya mengambil umpan permanen
dan cerita 24 jam terbaru yang sudah ada di server seketika tanpa
memuat ulang dan tanpa menghilangkan saringan, minat, pencarian,
atau posisi gulir, lencana merah muda menghitung cerita baru yang
masuk tampilan aktif selagi membaca jauh di dalam umpan, dan tombol
itu tidak pernah memerintahkan bot penemuan mencari berita.

Statistiknya hidup: angka hero, lima kotak statistik Tentang (cerita,
negara, postingan pengunjung, ditemukan otomatis, terkurasi), jumlah
pada tombol saringan, dan kartu penutup membaca data umpan langsung yang
sama. Halaman yang terbuka memeriksa ulang setiap 20 detik dan saat tab
terlihat lagi, sehingga postingan otomatis atau postingan pengunjung
baru menaikkan angkanya tanpa memuat ulang; penandanya selalu bertuliskan
STATISTIK LIVE dengan titik hijau berdenyut.

Batas jujurnya: sasaran sepuluh postingan otomatis sehari tidak
dijanjikan selalu tercapai bila cerita layak kurang atau sumber
memblokir bot. Ringkasan dan terjemahan ditulis Workers AI dari halaman
sumber dan diperiksa panjangnya, negara dan tempatnya, angka digitnya,
kategori, foto, kredit, dan duplikatnya, tetapi terjemahan masih dapat
kaku atau meleset nuansanya; tautan sumber asli selalu ada pada kartu.
Pencocokan foto membuktikan foto berasal dari halaman sumber, bukan
izin pakai ulang, kecuali kreditnya sendiri menyatakan lisensi.
Cara
menjalankan di komputer lokal dan menerbitkan salinan sendiri ada pada
bagian Run and test locally dan Deploy your own copy di atas; seluruhnya
memakai tingkat gratis Cloudflare tanpa kartu dan tanpa paket berbayar.
