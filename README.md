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

- **Permanent home feed** with 22 curated, source-linked good-news stories
  from Indonesia and around the world, in English and Indonesian, with
  source photographs, publisher names, and links to the original reporting.
- **Read story panel:** each curated story opens a panel with fuller context
  (two to three extra paragraphs in English and Indonesian, written from the
  story's own source). The text area scrolls up and down; the source,
  copy-link, and close buttons stay at the bottom of the panel.
- **Visitor posts:** the green plus button creates a permanent home-feed
  post. It appears as a feed card for every visitor, can be searched, liked,
  commented on, shared, and saved, and never expires.
- **Visitor reels:** the Create reel button is the only way to make a reel.
  A reel appears only in its origin country's reel list, is visible to every
  visitor without an account, shows its own remaining time inside the reel,
  and is deleted automatically — photo, likes, and comments included —
  exactly 24 hours after it was created. Reels never become feed cards, and
  feed posts never enter reels.
- **One shared database:** every visitor reads the same D1 database, so a
  post created by one visitor is visible to all, and when its creator
  deletes it (with a Cancel/Delete confirmation), it disappears for
  everyone. Only the creator can delete their own post or reel; the server
  rejects deletion by anyone else.
- **Unique story addresses:** every curated story lives at
  `/story/curated-<id>` and every permanent visitor post at
  `/story/post-<id>`. Opening the address directly opens that story's
  Read story panel, and the server answers with that story's own Open
  Graph and Twitter Card preview (title, summary, and photo) before any
  JavaScript runs. Facebook, X, Farcaster, Instagram copy text, and
  copy-link all use the story address; the open-source button still
  goes to the original reporting. Reels keep sharing their source link. A deleted
  post's address answers an honest 404 with none of its old title, body,
  or photo. The home page carries its own 1200 × 630 share image naming
  the bounty, real favicons, `robots.txt`, and a `sitemap.xml` listing
  the home page, all 22 curated stories, and live visitor posts.
- **Like counts for everyone:** feed cards show the numeric like count to
  the liker and to other visitors alike; the heart state itself is
  per-visitor.
- **Checker bot:** before a visitor post or reel is published, a bot opens
  only the submitted source link, extracts the readable text, and asks
  Workers AI whether that page itself is good news. The headline, body, and
  place written by the visitor are not examined. If the source cannot be
  read, is not good news, or the verdict is unclear or unavailable, the
  submission is rejected visibly in the form and nothing is stored — it is
  never let through unchecked.
- **Interface details:** a Dynamic Island-style header capsule that shrinks
  and disappears while scrolling down and returns while scrolling up, a
  green handwritten "built for poidh bounty 1627" link to the bounty page,
  varied pastel card colours, search, All/New/Indonesia/World tabs, a
  source-country panel, a ticker of full official country names, share to
  Facebook/X/Instagram/Farcaster or copy link, and separate Liked and Saved
  pages. The New tab offers exactly five choices: All newest, Last 24
  hours, Last week, Last month, and Last year. Last week means the
  previous full Monday-to-Sunday calendar week in Asia/Jakarta
  (during the week of 21 December 2026, stories dated 14-20 December
  2026). Last month means the previous calendar month in
  Asia/Jakarta (during December 2026, stories dated in November 2026),
  not the last 30 days. Last year means the previous calendar year in
  Asia/Jakarta (during 2026, stories dated in 2025), not the last 365 days.
  Visitor photos are compressed in the browser and stored as D1
  blobs under D1's row-size limit.

## Honest limits

- New curated stories are **not** discovered on an automatic schedule yet.
  Fresh content arrives through visitor posts and reels, each checked
  against its source link by the bot described above.
- The checker bot judges only the source page, by design. Visitor-written
  text that does not match its source can therefore pass if the source
  itself is genuinely good news.
- Free-tier limits apply: if a daily Cloudflare free allowance (requests,
  D1 rows, Workers AI neurons) is exhausted, the affected action pauses
  until the allowance resets instead of producing a bill. Reading the feed
  keeps working when the checker allowance is exhausted; creating posts is
  refused visibly until it resets.

## How it works

- **Static Assets** serves the built client in `dist/client/` (including the
  22 story photographs at stable `/assets/story-<id>.jpg` paths, the share
  image, and the favicons). The Worker runs first for every path
  (`run_worker_first` in `wrangler.jsonc`) so it can answer the API,
  visitor photos, unique story addresses with server-side previews,
  `robots.txt`, `sitemap.xml`, and honest 404 pages. Home and story HTML
  are `no-store` and name content-hashed JavaScript and CSS, so a phone
  cannot pair a fresh page with a stale fixed-name bundle after a deploy;
  stable `main.js` and `main.css` aliases contain the same current build
  with `no-cache` for pages opened before publication.
- **One shared D1 database** (`migrations/0001_initial.sql`) stores
  permanent feed posts, reels, likes, comments, and visitor photos.
  Visitor photos are compressed in the browser to roughly 1.4 MB or less
  and stored as D1 blobs; the Worker rejects photos above 1,500,000 bytes,
  safely under D1's 2,000,000-byte row limit.
- **Dynamic responses and visitor photos use `Cache-Control: no-store`**,
  so creations and deletions are visible to other visitors immediately.
  Static files use `public/_headers`.
- **Cron Trigger every minute** deletes reels past their 24 hours and
  expired legacy reel lists, together with their photos, likes, and
  comments, in one atomic D1 batch. The permanent feed is never touched.
  The same cleanup also runs on related reads, and expired reels are never
  sent to any visitor.
- **No visitor accounts.** Each visitor's browser keeps its own random
  token; the server stores only a fingerprint of it. That token is the
  creator proof for deleting your own post or reel.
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
npm test                 # build + local Worker tests + Wrangler local tests
```

Workers AI has no local simulation. Under `wrangler dev --local`, reading
the feed works, but creating a post or reel is refused visibly because the
bot cannot judge the source. That fail-closed behaviour is intended.

Verified locally: typecheck passes; `scripts/test-local.mjs` passes 71
checks (shared visibility between two visitors, creator-only deletion,
exact visitor-photo bytes from D1, like/comment visibility, 24-hour reel
expiry and Cron purge, checker rejections, `no-store` headers, unique
story addresses with server-side share previews, Facebook/X/Farcaster/
Instagram/copy destinations for curated and visitor stories, robots.txt,
sitemap.xml, and honest 404 pages); and `scripts/test-wrangler.mjs`
passes 48 checks
with real Wrangler local dev, local D1 migrations, Static Assets, the
share image and favicons, and the scheduled handler.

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
   value in `wrangler.jsonc`, replacing the `database_id` committed there
   (it identifies the live deployment's database and grants no access by
   itself; your copy needs your own database).
3. Decide the legacy Indonesia/Bhutan reel lists on a brand-new database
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
   one test reel and confirm it appears only in its country's reel list.

## Free-tier notes

- D1 Free: one database up to 5 GB total storage; visitor photos use that
  space, guarded by the browser compressor and the Worker size cap.
- Workers AI Free has a daily neuron allowance; each post/reel attempt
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

Umpan beranda bersifat permanen dengan 22 cerita terkurasi bertautan sumber;
tombol Read story membuka konteks isi berita yang lebih lengkap dalam
bahasa Inggris dan bahasa Indonesia, dan teksnya dapat digulir ke bawah dan
ke atas. Tombol tambah hijau membuat postingan umpan permanen, sedangkan
tombol Buat reels membuat reels yang terhapus otomatis tepat 24 jam sesudah
dibuat. Semua pengunjung membaca satu basis data D1 yang sama, sehingga
postingan yang dihapus pembuatnya hilang juga untuk pengunjung lain, dan
hanya pembuat yang dapat menghapus postingannya sendiri. Jumlah suka tampil
untuk semua pengunjung. Bot pemeriksa hanya membaca tautan sumber dan
meminta Workers AI menilai apakah halaman sumber itu sendiri kabar baik;
kegagalan apa pun menolak postingan secara terlihat dan tidak pernah
meloloskan postingan tanpa pemeriksaan.

Setiap cerita terkurasi mempunyai alamat unik `/story/curated-<id>` dan
setiap postingan pengunjung permanen mempunyai alamat unik
`/story/post-<id>`, lengkap dengan pratinjau bagikan khusus cerita itu dari
sisi server. Tombol bagikan dan salin tautan memakai alamat cerita di Good
News Feed, sedangkan tombol membuka sumber tetap menuju sumber aslinya.
Alamat postingan yang sudah dihapus pembuatnya menjawab 404 tanpa judul,
isi, atau foto lamanya.

Tab Baru menyediakan tepat lima pilihan: Semua cerita terbaru, 24 jam
terakhir, Minggu kemarin, Bulan kemarin, dan Tahun kemarin. Minggu
kemarin berarti minggu kalender sebelumnya yang penuh, Senin sampai
Minggu menurut Asia/Jakarta; selama minggu 21 Desember 2026, pilihan itu
menampilkan cerita bertanggal 14 sampai 20 Desember 2026. Bulan kemarin berarti
bulan kalender sebelumnya menurut Asia/Jakarta saja; selama Desember 2026,
pilihan itu menampilkan cerita bertanggal November 2026, bukan 30 hari
terakhir. Tahun kemarin berarti
tahun kalender sebelumnya menurut Asia/Jakarta saja; selama tahun 2026,
pilihan itu menampilkan cerita bertanggal tahun 2025, bukan 365 hari terakhir.

Batas jujurnya: penemuan cerita terkurasi otomatis terjadwal belum berjalan.
Cara
menjalankan di komputer lokal dan menerbitkan salinan sendiri ada pada
bagian Run and test locally dan Deploy your own copy di atas; seluruhnya
memakai tingkat gratis Cloudflare tanpa kartu dan tanpa paket berbayar.
