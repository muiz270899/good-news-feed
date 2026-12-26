// Good News Feed on Cloudflare: one Worker, one public address.
//
// - Static Assets serves the built client (the latest Good News Feed
//   look, 26 verified stories with their photos) plus the site
//   identity files (share image, favicons, manifest).
// - This Worker runs first for every path (run_worker_first in
//   wrangler.jsonc) so it can answer the dynamic API, visitor photos,
//   unique story addresses with server-side share previews,
//   robots.txt, sitemap.xml, and honest 404 pages, and delegate
//   everything else to Static Assets unchanged. Dynamic answers and
//   visitor photos always carry Cache-Control: no-store, so a
//   creation or a creator's deletion is what every other visitor
//   reads next.
// - Everything visitor-made lives in the one D1 database (DB binding):
//   permanent feed posts, 24-hour reels, likes, comments, and
//   compressed visitor photos as BLOB rows. No R2, no second copy.
// - The Cron Trigger fires every minute and deletes expired reels and
//   legacy reel lists completely (photo, likes, comments included).
// - The checker bot reads only the submitted source link and asks
//   Workers AI (AI binding); any failure rejects the post visibly.

import { actions, candidateImage, cleanupExpiredReels, type ActionName } from "./actions";
import { checkerConfigured, type AiRunner } from "./checker";
import { CURATED_META } from "./curated-meta";
import { d1Db, ensureSeeded } from "./db";
import { maybeRunDiscovery } from "./discovery";
import { loadConfig, type Env } from "./env";

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  // Host-only HSTS (no includeSubDomains, no preload): this
  // workers.dev host is always HTTPS, and the rule must not lock
  // any other subdomain of the owner's.
  "strict-transport-security": "max-age=31536000",
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self'",
    // Fonts are self-hosted under /fonts/ (27 Dec 2026), so no
    // Google Fonts origin is allowed or needed any more.
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      // Dynamic data is never cached: the shared D1 state is the truth.
      "cache-control": "no-store",
    },
  });
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  // A compressed photo is at most ~2M base64 characters; cap the whole
  // request a little above that.
  if (text.length > 3_000_000) throw new Error("Permintaan terlalu besar.");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("Isi permintaan tidak benar.");
  }
}

// Basic per-address brake on creation attempts, because each attempt
// asks Workers AI. Best-effort per isolate; the per-author limit in
// actions.ts (counted in D1) still applies on top of this.
const createAttempts = new Map<string, number[]>();
function createRateLimited(ip: string, limitPerHour: number): boolean {
  const now = Date.now();
  const hourAgo = now - 60 * 60 * 1000;
  const recent = (createAttempts.get(ip) ?? []).filter((t) => t > hourAgo);
  recent.push(now);
  createAttempts.set(ip, recent);
  if (createAttempts.size > 10_000) {
    for (const [key, times] of createAttempts) {
      if (times.every((t) => t <= hourAgo)) createAttempts.delete(key);
    }
  }
  return recent.length > limitPerHour;
}

async function servePhoto(
  request: Request,
  env: Env,
  photoId: string,
): Promise<Response> {
  const db = d1Db(env.DB);
  const [row] = await db.query<{
    mime_type: string;
    // D1 returns BLOB columns as a plain array of byte numbers, not as
    // an ArrayBuffer. Passing that array straight to Response would
    // stringify it ("255,216,255,..."), producing a corrupt image
    // that the card then replaces with the mosaic fallback.
    bytes: number[] | Uint8Array | ArrayBuffer;
  }>("SELECT mime_type, bytes FROM photos WHERE id = ?", [photoId]);
  if (!row) return jsonResponse(404, { error: "Foto tidak ditemukan." });
  const bytes =
    row.bytes instanceof Uint8Array
      ? row.bytes
      : new Uint8Array(row.bytes as ArrayBuffer | number[]);
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": row.mime_type,
    "content-length": String(bytes.byteLength),
    // Never cached: once the creator deletes the post or the reel
    // expires, the photo is gone for every visitor immediately.
    "cache-control": "no-store",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(bytes, { headers });
}

// Curated stories 23-36 keep their photo on the publisher's server.
// The page image policy allows only same-origin images, and at least
// one publisher refuses direct hotlinking, so the Worker relays those
// named card photos from their publisher addresses and the credit
// stays on the card. No other address can be relayed: the map below is
// the whole allowlist. (Separate static 1200x630 JPEG share previews
// live under /assets/preview-story-<id>.jpg; see curated-meta.ts.)
const CURATED_PHOTOS: Record<
  string,
  { url: string; referer: string; extension: string; contentType: string }
> = {
  "23": {
    url: "https://linesnews.co.id/wp-content/uploads/2026/12/WhatsApp-Image-2026-12-20-at-19.16.18.jpeg",
    referer:
      "https://linesnews.co.id/alhamdulillah-selamat-tim-sar-berhasil-temukan-dan-evakuasi-nelayan-pada-koordinat-20815s-1061448e/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "24": {
    url: "https://www.insidenewsbd.com/uploads/cache/thumb-666-1200-lead-1798026005.jpg?v=1798026005",
    referer: "https://www.insidenewsbd.com/news/666?p=article&id=666&lang=en",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "25": {
    url: "https://www.unicef.org/ukraine/sites/unicef.org.ukraine/files/styles/image_gallery_block_thumbnail/public/IMG_6115.webp?itok=QbdZ8-4_",
    referer:
      "https://www.unicef.org/ukraine/en/stories/saving-childrens-lives-zaporizhzhia-amid-power-cuts-and-war",
    extension: "webp",
    contentType: "image/webp",
  },
  "26": {
    url: "https://inforegion.pe/wp-content/uploads/2026/12/Liberan-a-seis-aves-marinas-afectadas-por-el-FEN.webp",
    referer:
      "https://inforegion.pe/liberan-a-seis-aves-marinas-afectadas-por-el-fenomeno-el-nino-tras-recuperarse-en-centro-especializado-de-lima/",
    extension: "webp",
    contentType: "image/webp",
  },
  "27": {
    url: "https://tzuchimedan.org/wp-content/uploads/2026/12/20-38-768x512.jpg",
    referer: "https://tzuchimedan.org/dari-kesembuhan-menjadi-kepedulian-di-balik-operasi-katarak-tzu-chi-medan/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "28": {
    url: "https://sasaka.or.id/web/wp-content/uploads/2025/01/DSC09104-scaled.jpg",
    referer: "https://sasaka.or.id/peresmian-jembatan-asa-bazma-dan-bps2003/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "29": {
    url: "https://www.goodnewsnetwork.org/wp-content/uploads/2026/12/Image-from-the-Department-of-National-Parks-Wildlife-and-Plant-Conservation-3.jpg",
    referer: "https://www.goodnewsnetwork.org/rangers-rescue-elephant-calf-from-elephant-calf-sized-crevice-reuniting-it-with-mom/?shem=aimgspe%2Ci3ppal%2C",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "30": {
    url: "https://www.torinoggi.it/fileadmin/archivio/torinoggi/2026/12/team_trapianti_molinette.jpeg",
    referer: "https://www.cittadellasalute.to.it/index.php?view=article&catid=539%3Acomunicati-stampa-2026&id=28461%3Aper-la-prima-volta-in-italia-fegato-di-donatore-a-cuore-fermo-diviso-in-due-parti-con-tecnica-split-salva-un-bambino-e-un-adulto-allospedale-molinette-di-torino&format=pdf&option=com_content&Itemid=71",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "31": {
    url: "https://rwandalinkfiles.blob.core.windows.net/images/1797535095266-IMG_2148_jpg.jpg",
    referer: "https://www.rwandalink.com/articles/kigali-marks-completion-of-wetlands-rehabilitation-project-as-gikondo-wetland-opens-to-the-public",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "32": {
    url: "https://www.localgovjamaica.gov.jm/wp-content/uploads/2026/12/IMG_8836-scaled.jpg",
    referer: "https://www.localgovjamaica.gov.jm/47-former-shelter-occupants-receive-housing-solutions/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "33": {
    url: "https://www.natureandculture.org/wp-content/uploads/2026/12/Cruising-the-river-in-Orellana-Nora-Sanchez-1024x768.jpg",
    referer: "https://www.natureandculture.org/directory_country/ecuador/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "34": {
    url: "https://static.wixstatic.com/media/6cad85_7a4bff0b34b8482a9b8f14479aabb9f2~mv2.jpg/v1/fill/w_980,h_653,al_c,q_85,usm_0.66_1.00_0.01/6cad85_7a4bff0b34b8482a9b8f14479aabb9f2~mv2.jpg",
    referer: "https://www.countingcoral.com/post/coral-restoration-fiji-2026-year-in-review",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "35": {
    url: "https://www.goodnewsnetwork.org/wp-content/uploads/2025/06/Strangers-save-dozens-of-whales-in-Iceland-SWNS-e1750943177660-1024x470.jpg",
    referer: "https://grapevine.is/news/2025/06/23/pilot-whales-stranded-in-olafsfjordur-successfully-returned-to-sea/",
    extension: "jpg",
    contentType: "image/jpeg",
  },
  "36": {
    url: "https://www.gavi.org/sites/default/files/vaccineswork/2021/Thumb/RS35127_PHOTO_-Zipline-drone-delivery_h2.jpg",
    referer: "https://www.gavi.org/vaccineswork/drone-delivered-covid-19-vaccines-take-air",
    extension: "jpg",
    contentType: "image/jpeg",
  },
};

async function serveCuratedPhoto(
  request: Request,
  rawId: string,
): Promise<Response> {
  // The share-preview address carries the real extension
  // (/curated-photo/23.jpg) so preview crawlers and caches see a new,
  // unambiguous image URL. The extensionless address published first
  // keeps working for pages already open. A wrong extension is a 404,
  // never a mislabelled image.
  const match = /^(2[3-9]|3[0-6])(?:\.([a-z]+))?$/.exec(rawId);
  const photo = match ? CURATED_PHOTOS[match[1] ?? ""] : undefined;
  if (!photo || (match?.[2] && match[2] !== photo.extension)) {
    return jsonResponse(404, { error: "Foto tidak ditemukan." });
  }
  let upstream: Response;
  try {
    upstream = await fetch(photo.url, {
      headers: {
        accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
        referer: photo.referer,
        "user-agent":
          "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
      },
      redirect: "follow",
    });
  } catch {
    return jsonResponse(502, { error: "Foto sumber tidak dapat dimuat." });
  }
  const upstreamType = (upstream.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (!upstream.ok || upstreamType !== photo.contentType) {
    return jsonResponse(502, { error: "Foto sumber tidak dapat dimuat." });
  }
  // Buffer these four fixed photos (largest about 311 KB) so GET and
  // HEAD both carry the exact Content-Length preview crawlers expect.
  const bytes = await upstream.arrayBuffer();
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": photo.contentType,
    "content-length": String(bytes.byteLength),
    // The publisher photo for a fixed curated story does not change;
    // a day of caching keeps repeat visits light without keeping a
    // replaced publisher photo forever.
    "cache-control": "public, max-age=86400",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(bytes, { headers });
}

// --- Share previews, story addresses, robots, sitemap, 404 ----------

const SITE_NAME = "Good News Feed";
const HOME_TITLE = "Good News Feed — only the good stuff happening in the world";
const HOME_DESCRIPTION =
  "A social feed that only shows good things happening in the world, from Indonesia and across the world, every story linked to its named source. Built for poidh bounty 1627.";
const IDENTITY_FILES = new Set([
  "/og-image.png",
  "/favicon.svg",
  "/favicon-32.png",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/site.webmanifest",
]);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanMetaText(value: string, maxLength: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

// Escaping can expand text (& becomes &amp;), so the final attribute
// value is capped again after escaping, without cutting an entity in
// half. This keeps hostile visitor text both safe and short.
function escapedMetaText(value: string, maxLength: number): string {
  const escaped = escapeHtml(cleanMetaText(value, maxLength));
  if (escaped.length <= maxLength) return escaped;
  const cut = escaped
    .slice(0, maxLength - 1)
    .replace(/&[#a-zA-Z0-9]*$/, "")
    .trimEnd();
  return `${cut}…`;
}

interface PageMeta {
  title: string;
  description: string;
  canonicalPath: string;
  imagePath: string;
  imageAlt: string;
  imageType?: string;
  imageWidth?: number;
  imageHeight?: number;
  twitterTitle?: string;
  locale: "en_US" | "id_ID";
  type: "website" | "article";
  jsonLd?: Record<string, unknown>;
}

function metaHead(origin: string, meta: PageMeta): string {
  const title = escapedMetaText(meta.title, 140);
  const description = escapedMetaText(meta.description, 220);
  const canonical = escapeHtml(`${origin}${meta.canonicalPath}`);
  // Curated stories 23-36 keep their photo on the publisher's server,
  // so an already-absolute image address must not gain this origin.
  const image = escapeHtml(
    meta.imagePath.startsWith("https://") || meta.imagePath.startsWith("http://")
      ? meta.imagePath
      : `${origin}${meta.imagePath}`,
  );
  const imageAlt = escapedMetaText(meta.imageAlt, 180);
  const isStaticPreview = meta.imagePath.startsWith("/assets/preview-");
  const imageType =
    meta.imageType ??
    (isStaticPreview
      ? "image/jpeg"
      : meta.imagePath.startsWith("/og-image.png")
        ? "image/png"
        : undefined);
  const imageWidth =
    meta.imageWidth ??
    (isStaticPreview || meta.imagePath.startsWith("/og-image.png") ? 1200 : undefined);
  const imageHeight =
    meta.imageHeight ??
    (isStaticPreview || meta.imagePath.startsWith("/og-image.png") ? 630 : undefined);
  // X truncates long card text unpredictably, so the Twitter fields get
  // their own short forms: at most 70 characters of title (dropping the
  // site-name suffix first when that is what makes it long) and at most
  // 200 characters of description, cut on a word boundary. The Open
  // Graph title and description above stay complete.
  const twitterTitleSource =
    meta.twitterTitle ??
    (meta.title.length > 70 && meta.title.endsWith(` — ${SITE_NAME}`)
      ? meta.title.slice(0, -` — ${SITE_NAME}`.length)
      : meta.title);
  // Cap the decoded text, then escape: capping after escaping would
  // count &#39; as five characters and cut a 70-character title that
  // contains an apostrophe down to a dangling "— Good News…".
  const twitterTitle = escapeHtml(cleanMetaText(twitterTitleSource, 70));
  const twitterDescription = escapeHtml(cleanMetaText(meta.description, 200));
  const imageSize = [
    `\n    <meta property="og:image:secure_url" content="${image}" />`,
    imageType
      ? `\n    <meta property="og:image:type" content="${escapeHtml(imageType)}" />`
      : "",
    imageWidth
      ? `\n    <meta property="og:image:width" content="${imageWidth}" />`
      : "",
    imageHeight
      ? `\n    <meta property="og:image:height" content="${imageHeight}" />`
      : "",
  ].join("");
  return `<title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${canonical}" />
    <meta property="og:type" content="${meta.type}" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:image" content="${image}" />${imageSize}
    <meta property="og:image:alt" content="${imageAlt}" />
    <meta property="og:locale" content="${meta.locale}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${twitterTitle}" />
    <meta name="twitter:description" content="${twitterDescription}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${imageAlt}" />${
      meta.jsonLd
        ? `\n    <script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c")}</script>`
        : ""
    }`;
}

// NewsArticle structured data for one permanent story page. Only
// facts already shown on the card are named: headline, summary,
// photo, posted date, category, place, and the original source as
// citation/isBasedOn. No author is invented.
function storyJsonLd(input: {
  origin: string;
  canonicalPath: string;
  headline: string;
  description: string;
  imagePath: string;
  postedDate: string;
  newsDate?: string | null;
  category?: string | null;
  place?: string | null;
  sourceUrl?: string | null;
  sourcePublisher?: string | null;
  language: string;
}): Record<string, unknown> {
  const image = input.imagePath.startsWith("http")
    ? input.imagePath
    : `${input.origin}${input.imagePath}`;
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: cleanMetaText(input.headline, 200),
    description: cleanMetaText(input.description, 300),
    image: [image],
    datePublished: input.postedDate,
    dateModified: input.postedDate,
    inLanguage: input.language,
    mainEntityOfPage: `${input.origin}${input.canonicalPath}`,
    publisher: {
      "@type": "Organization",
      name: SITE_NAME,
      url: `${input.origin}/`,
      logo: {
        "@type": "ImageObject",
        url: `${input.origin}/icon-512.png`,
      },
    },
  };
  if (input.category) jsonLd.articleSection = input.category;
  if (input.place) {
    jsonLd.contentLocation = { "@type": "Place", name: input.place };
  }
  if (input.sourceUrl) {
    jsonLd.citation = input.sourceUrl;
    jsonLd.isBasedOn = {
      "@type": "CreativeWork",
      url: input.sourceUrl,
      ...(input.sourcePublisher
        ? {
            publisher: {
              "@type": "Organization",
              name: input.sourcePublisher,
            },
          }
        : {}),
      ...(input.newsDate ? { datePublished: input.newsDate } : {}),
    };
  }
  return jsonLd;
}

// Minimal shell used only when Static Assets is unavailable (local
// Worker tests). In production the real built index.html is fetched
// from Static Assets and its head is swapped for the story head, so
// the app markup, scripts, and styles stay exactly the built ones.
function fallbackShell(origin: string, meta: PageMeta): string {
  return `<!doctype html>
<html lang="${meta.locale === "id_ID" ? "id" : "en"}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light" />
    <meta name="theme-color" content="#8fc900" />
    ${metaHead(origin, meta)}
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
    <link rel="manifest" href="/site.webmanifest" />
    <link rel="stylesheet" href="/assets/main.css" />
  </head>
  <body>
    <div id="root"></div>
    <noscript>Good News Feed needs JavaScript to show the feed. / Good News Feed memerlukan JavaScript untuk menampilkan umpannya.</noscript>
    <script src="/assets/main.js" type="module"></script>
  </body>
</html>`;
}

function withStoryHead(indexHtml: string, origin: string, meta: PageMeta): string {
  // Replace the whole home head block between the theme-color meta and
  // the favicon links with this story's head. The built index.html
  // keeps that exact shape; if it ever changes, fall back to swapping
  // only the title so the page still loads the app.
  const headPattern =
    /<title>[\s\S]*?<meta\s+name="twitter:image:alt"[^>]*\/>/;
  if (headPattern.test(indexHtml)) {
    return indexHtml.replace(headPattern, metaHead(origin, meta));
  }
  return indexHtml.replace(
    /<title>[\s\S]*?<\/title>/,
    `<title>${escapedMetaText(meta.title, 140)}</title>`,
  );
}

function htmlResponse(
  request: Request,
  status: number,
  html: string,
  cacheControl = "no-store",
): Response {
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "cache-control": cacheControl,
  };
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(html, { status, headers });
}

// Static Assets records the Content-Type supplied for each uploaded
// file part. A direct API upload can therefore leave a built file
// stored as application/octet-stream even though its path ends in
// .html, .js, or .css; copying that header to the home navigation
// makes Chrome Android offer the 3,277-byte index.html as a file
// named "download" instead of displaying the page. The Worker runs
// first for every path, so it restates the type from the known built
// file extension and never forwards a download disposition for the
// site's own page assets. Cache and security headers from _headers
// are preserved.
const ASSET_CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

async function serveAsset(request: Request, env: Env): Promise<Response> {
  const assetResponse = await env.ASSETS.fetch(request);
  const pathname = new URL(request.url).pathname;
  const extension = pathname.slice(pathname.lastIndexOf(".")).toLowerCase();
  const contentType = ASSET_CONTENT_TYPES[extension];
  if (!contentType && !assetResponse.headers.has("content-disposition")) {
    return assetResponse;
  }
  const headers = new Headers(assetResponse.headers);
  headers.delete("content-disposition");
  if (contentType) headers.set("content-type", contentType);
  return new Response(
    request.method === "HEAD" ? null : assetResponse.body,
    { status: assetResponse.status, headers },
  );
}

function notFoundPage(request: Request): Response {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light" />
    <meta name="theme-color" content="#8fc900" />
    <meta name="robots" content="noindex" />
    <title>Story not found — Good News Feed</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8f6ef; color: #181816; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; padding: 24px; box-sizing: border-box; }
      main { max-width: 520px; text-align: center; }
      .dot { width: 18px; height: 18px; border-radius: 50%; background: #8fc900; margin: 0 auto 18px; }
      h1 { font-size: clamp(30px, 7vw, 44px); line-height: 1.08; margin: 0 0 12px; letter-spacing: -0.02em; }
      p { font-size: 17px; line-height: 1.55; color: #4c4a44; margin: 0 0 10px; }
      a.home { display: inline-block; margin-top: 18px; background: #181816; color: #fff; text-decoration: none; font-weight: 700; padding: 13px 22px; border-radius: 999px; }
      .cards { display: flex; gap: 10px; justify-content: center; margin: 26px 0 4px; }
      .cards span { width: 74px; height: 44px; border-radius: 12px; display: block; }
    </style>
  </head>
  <body>
    <main>
      <div class="dot" aria-hidden="true"></div>
      <h1>This story is not here.</h1>
      <p>The address may be wrong, or the story may have been deleted by its creator. Nothing from the old story is shown here.</p>
      <p lang="id">Alamatnya mungkin salah, atau ceritanya sudah dihapus oleh pembuatnya. Tidak ada isi cerita lama yang ditampilkan di sini.</p>
      <div class="cards" aria-hidden="true">
        <span style="background:#facdbd"></span><span style="background:#bce6fa"></span><span style="background:#fae496"></span><span style="background:#bee8c8"></span>
      </div>
      <a class="home" href="/">Back to Good News Feed / Kembali ke beranda</a>
    </main>
  </body>
</html>`;
  return htmlResponse(request, 404, html);
}

// Correct first paint for the hero statistics: the Worker counts
// every permanent post in the shared database (automatically
// discovered and visitor posts alike; 24-hour visitor stories live
// in their own table and never enter this count) and writes
// curated + posts into the page head. The client shows that number
// until its first live feed check lands, so the hero never opens on
// the curated-only count while data is still travelling.
async function serverFeedTotal(env: Env): Promise<number | null> {
  try {
    const db = d1Db(env.DB);
    const [row] = await db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM posts",
    );
    return CURATED_META.length + Number(row?.n ?? 0);
  } catch {
    return null;
  }
}

function withFeedTotal(html: string, total: number | null): string {
  if (total === null) return html;
  const meta = `<meta name="gnf-feed-total" content="${total}" />`;
  if (/<meta\s+name="gnf-feed-total"[^>]*\/>/.test(html)) {
    return html.replace(/<meta\s+name="gnf-feed-total"[^>]*\/>/, meta);
  }
  return html.replace("</head>", `    ${meta}\n  </head>`);
}

async function appShell(
  request: Request,
  env: Env,
  origin: string,
  meta: PageMeta,
): Promise<Response> {
  if (env.ASSETS) {
    const indexResponse = await env.ASSETS.fetch(
      new Request(new URL("/index.html", origin), { method: "GET" }),
    );
    if (indexResponse.ok) {
      const indexHtml = await indexResponse.text();
      return htmlResponse(
        request,
        200,
        withFeedTotal(withStoryHead(indexHtml, origin, meta), await serverFeedTotal(env)),
      );
    }
  }
  return htmlResponse(
    request,
    200,
    withFeedTotal(fallbackShell(origin, meta), await serverFeedTotal(env)),
  );
}

const STORY_PATH = /^\/story\/(curated|post)-([0-9]{1,10})$/;

async function storyPage(
  request: Request,
  env: Env,
  url: URL,
  kind: string,
  rawId: string,
): Promise<Response> {
  const id = Number(rawId);
  const indonesian = url.searchParams.get("lang") === "id";
  const canonicalPath = `/story/${kind}-${id}`;
  if (kind === "curated") {
    const story = CURATED_META.find((entry) => entry.id === id);
    if (!story) return notFoundPage(request);
    const title = indonesian ? story.titleId : story.titleEn;
    return appShell(request, env, url.origin, {
      title: `${title} — ${SITE_NAME}`,
      description: indonesian ? story.summaryId : story.summaryEn,
      canonicalPath,
      imagePath: story.previewPath ?? story.photoPath,
      imageAlt: title,
      imageType: story.previewType,
      imageWidth: story.previewWidth,
      imageHeight: story.previewHeight,
      twitterTitle: indonesian ? story.twitterTitleId : story.twitterTitleEn,
      locale: indonesian ? "id_ID" : "en_US",
      type: "article",
      jsonLd: storyJsonLd({
        origin: url.origin,
        canonicalPath,
        headline: title,
        description: indonesian ? story.summaryId : story.summaryEn,
        imagePath: story.previewPath ?? story.photoPath,
        postedDate: story.postedDate,
        newsDate: story.newsDate,
        category: story.category,
        place: indonesian ? story.countryEn : story.countryEn,
        sourceUrl: story.sourceUrl,
        sourcePublisher: story.publisher,
        language: indonesian ? "id" : "en",
      }),
    });
  }
  const db = d1Db(env.DB);
  const [post] = await db.query<{
    title: string;
    body: string;
    title_en: string | null;
    title_id: string | null;
    body_en: string | null;
    body_id: string | null;
    photo_id: string | null;
    source_url: string | null;
    publisher: string | null;
    story_date: number | null;
    created_at: number;
    bot_category: string | null;
    place: string;
    place_en: string | null;
    place_id: string | null;
    country_en: string;
    country_id: string;
  }>(
    `SELECT title, body, title_en, title_id, body_en, body_id, photo_id,
            source_url, publisher, story_date, created_at, bot_category,
            place, place_en, place_id, country_en, country_id
       FROM posts WHERE id = ?`,
    [id],
  );
  // A deleted or never-existing post answers with the plain 404 page:
  // no old title, body, or photo survives in the preview.
  if (!post) return notFoundPage(request);
  const postTitle = indonesian
    ? post.title_id ?? post.title
    : post.title_en ?? post.title;
  const postBody = indonesian
    ? post.body_id ?? post.body
    : post.body_en ?? post.body;
  return appShell(request, env, url.origin, {
    title: `${cleanMetaText(postTitle, 110)} — ${SITE_NAME}`,
    description: postBody,
    canonicalPath,
    imagePath: post.photo_id ? `/post-photo/${post.photo_id}` : "/assets/preview-home.jpg",
    imageAlt: cleanMetaText(postTitle, 180),
    locale: indonesian ? "id_ID" : "en_US",
    type: "article",
    jsonLd: storyJsonLd({
      origin: url.origin,
      canonicalPath,
      headline: postTitle,
      description: postBody,
      imagePath: post.photo_id
        ? `/post-photo/${post.photo_id}`
        : "/assets/preview-home.jpg",
      postedDate: new Date(post.created_at).toISOString(),
      newsDate: post.story_date
        ? new Date(post.story_date).toISOString().slice(0, 10)
        : null,
      category: post.bot_category,
      place:
        (indonesian ? post.place_id : post.place_en) ??
        post.place ??
        (indonesian ? post.country_id : post.country_en),
      sourceUrl: post.source_url,
      sourcePublisher: post.publisher,
      language: indonesian ? "id" : "en",
    }),
  });
}

function robotsTxt(request: Request, origin: string): Response {
  const body = [
    "User-agent: *",
    "Allow: /",
    // Share-preview images must be fetchable by preview crawlers.
    // The first X shares of curated-23/24 rendered as a grey box
    // because /curated-photo/ was disallowed here. Visitor photos
    // stay disallowed under /photos/; only the exact photo named by
    // a permanent post's preview head is exposed under /post-photo/.
    "Allow: /curated-photo/",
    "Allow: /post-photo/",
    "Disallow: /api/",
    "Disallow: /photos/",
    "Disallow: /source-candidate/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "public, max-age=3600",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(body, { headers });
}

async function sitemapXml(
  request: Request,
  env: Env,
  origin: string,
): Promise<Response> {
  const db = d1Db(env.DB);
  const posts = await db.query<{ id: number; created_at: number }>(
    "SELECT id, created_at FROM posts ORDER BY id DESC LIMIT 5000",
  );
  const urls: string[] = [
    `  <url><loc>${escapeHtml(`${origin}/`)}</loc></url>`,
    ...CURATED_META.map(
      (story) =>
        `  <url><loc>${escapeHtml(`${origin}/story/curated-${story.id}`)}</loc></url>`,
    ),
    // Only posts still in the shared database are listed, so a
    // creator's deletion removes the address here at once.
    ...posts.map((post) => {
      const lastmod = new Date(post.created_at).toISOString().slice(0, 10);
      return `  <url><loc>${escapeHtml(`${origin}/story/post-${post.id}`)}</loc><lastmod>${lastmod}</lastmod></url>`;
    }),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": "application/xml; charset=utf-8",
    "cache-control": "no-store",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(body, { headers });
}


// RSS 2.0 feed of the latest permanent stories (27 Dec 2026 safe
// fix). It reads the live database plus the curated stories, newest
// posted first, so it never names a deleted post and never includes
// 24-hour visitor stories. Each item links to its story page here
// and names the original source it is based on.
async function feedXml(
  request: Request,
  env: Env,
  origin: string,
): Promise<Response> {
  const db = d1Db(env.DB);
  const posts = await db.query<{
    id: number;
    title: string;
    body: string;
    title_en: string | null;
    body_en: string | null;
    source_url: string | null;
    publisher: string | null;
    bot_category: string | null;
    country_en: string;
    created_at: number;
  }>(
    `SELECT id, title, body, title_en, body_en, source_url, publisher,
            bot_category, country_en, created_at
       FROM posts ORDER BY created_at DESC, id DESC LIMIT 100`,
  );
  interface FeedItem {
    title: string;
    link: string;
    description: string;
    category: string | null;
    sourceUrl: string | null;
    sourceName: string | null;
    postedMs: number;
  }
  const items: FeedItem[] = [
    ...posts.map((post) => ({
      title: cleanMetaText(post.title_en ?? post.title, 200),
      link: `${origin}/story/post-${post.id}`,
      description: cleanMetaText(post.body_en ?? post.body, 500),
      category: post.bot_category,
      sourceUrl: post.source_url,
      sourceName: post.publisher,
      postedMs: post.created_at,
    })),
    ...CURATED_META.map((story) => ({
      title: story.titleEn,
      link: `${origin}/story/curated-${story.id}`,
      description: story.summaryEn,
      category: story.category,
      sourceUrl: story.sourceUrl,
      sourceName: story.publisher,
      // Curated Posted dates are Asia/Jakarta calendar dates; midday
      // Jakarta keeps the RSS date on that same calendar day.
      postedMs: Date.parse(`${story.postedDate}T05:00:00Z`),
    })),
  ]
    .sort((a, b) => b.postedMs - a.postedMs)
    .slice(0, 50);
  const itemXml = items
    .map((item) =>
      [
        "    <item>",
        `      <title>${escapeHtml(item.title)}</title>`,
        `      <link>${escapeHtml(item.link)}</link>`,
        `      <guid isPermaLink="true">${escapeHtml(item.link)}</guid>`,
        `      <pubDate>${new Date(item.postedMs).toUTCString()}</pubDate>`,
        `      <description>${escapeHtml(item.description)}</description>`,
        item.category
          ? `      <category>${escapeHtml(item.category)}</category>`
          : "",
        item.sourceUrl
          ? `      <source url="${escapeHtml(item.sourceUrl)}">${escapeHtml(item.sourceName ?? "Original source")}</source>`
          : "",
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n");
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Good News Feed</title>
    <link>${escapeHtml(`${origin}/`)}</link>
    <atom:link href="${escapeHtml(`${origin}/feed.xml`)}" rel="self" type="application/rss+xml" />
    <description>Only the good stuff happening in the world. Every permanent story links to its named original source.</description>
    <language>en</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${itemXml}
  </channel>
</rss>
`;
  const headers = {
    ...SECURITY_HEADERS,
    "content-type": "application/rss+xml; charset=utf-8",
    // Live data: a deleted post must leave the feed at once.
    "cache-control": "no-store",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(body, { headers });
}

export interface WorkerOverrides {
  /** Test seam: replace the Workers AI binding with a local stub. */
  ai?: AiRunner;
}

export function createWorker(overrides: WorkerOverrides = {}) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const pathname = url.pathname;
      const config = loadConfig(env);
      const ai = overrides.ai ?? (env.AI as unknown as AiRunner | undefined);
      try {
        if (
          pathname === "/api/health" &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          return jsonResponse(200, {
            ok: true,
            database: "d1",
            checkerConfigured: checkerConfigured(ai, config),
            time: new Date().toISOString(),
          });
        }

        if (pathname.startsWith("/api/") && request.method === "POST") {
          const name = pathname.slice("/api/".length) as ActionName;
          const handler = actions[name];
          if (!handler) {
            return jsonResponse(404, { error: "Permintaan tidak dikenal." });
          }
          if (
            (name === "createPost" ||
              name === "createReel" ||
              name === "photoCandidates") &&
            createRateLimited(
              request.headers.get("cf-connecting-ip") ?? "unknown",
              config.createRateLimitPerHour,
            )
          ) {
            return jsonResponse(429, {
              error: "Terlalu banyak percobaan membuat postingan. Coba lagi nanti.",
            });
          }
          const db = d1Db(env.DB);
          await ensureSeeded(db, config);
          const args = await readBody(request);
          const headers: Record<string, string | undefined> = {};
          request.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const result = await handler({ db, config, ai, headers }, args);
          return jsonResponse(200, result);
        }

        if (
          (pathname.startsWith("/photos/") ||
            pathname.startsWith("/post-photo/")) &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          const prefix = pathname.startsWith("/post-photo/")
            ? "/post-photo/"
            : "/photos/";
          return await servePhoto(
            request,
            env,
            decodeURIComponent(pathname.slice(prefix.length)),
          );
        }

        // Photo-source bot candidate proxy: serves one article image
        // of a submitted source page, named only by its short-lived
        // server-made session, so the browser can fingerprint the
        // attached photo against it same-origin. No arbitrary address
        // can be relayed here.
        const candidateMatch =
          /^\/source-candidate\/([0-9a-f-]{36})\/(\d{1,2})\/(\d{1,2})$/.exec(pathname);
        if (
          candidateMatch &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          const image = await candidateImage(
            d1Db(env.DB),
            config,
            candidateMatch[1] ?? "",
            Number(candidateMatch[2]),
            Number(candidateMatch[3]),
          );
          if (!image) {
            return jsonResponse(404, { error: "Gambar sumber tidak ditemukan." });
          }
          const headers = {
            ...SECURITY_HEADERS,
            "content-type": image.mimeType,
            "content-length": String(image.bytes.byteLength),
            "cache-control": "no-store",
          };
          if (request.method === "HEAD") return new Response(null, { headers });
          return new Response(image.bytes, { headers });
        }

        if (
          pathname.startsWith("/curated-photo/") &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          return await serveCuratedPhoto(
            request,
            decodeURIComponent(pathname.slice("/curated-photo/".length)),
          );
        }

        if (
          pathname.startsWith("/api/") ||
          pathname.startsWith("/photos/") ||
          pathname.startsWith("/post-photo/") ||
          pathname.startsWith("/curated-photo/") ||
          pathname.startsWith("/source-candidate/")
        ) {
          return jsonResponse(405, {
            error: "Cara permintaan tidak didukung.",
          });
        }

        const readOnly = request.method === "GET" || request.method === "HEAD";

        if (readOnly && pathname === "/robots.txt") {
          return robotsTxt(request, url.origin);
        }
        if (readOnly && pathname === "/sitemap.xml") {
          return await sitemapXml(request, env, url.origin);
        }
        if (readOnly && pathname === "/feed.xml") {
          return await feedXml(request, env, url.origin);
        }

        const storyMatch = STORY_PATH.exec(pathname);
        if (readOnly && storyMatch) {
          return await storyPage(
            request,
            env,
            url,
            storyMatch[1] ?? "",
            storyMatch[2] ?? "",
          );
        }
        // One canonical shape per story: a trailing slash redirects
        // to the address without it instead of duplicating the page.
        if (readOnly && pathname.startsWith("/story/") && pathname.endsWith("/")) {
          const trimmed = pathname.slice(0, -1);
          if (STORY_PATH.test(trimmed)) {
            return Response.redirect(`${url.origin}${trimmed}${url.search}`, 301);
          }
        }

        // The home HTML is never stored by the browser. It names the
        // content-hashed JavaScript and CSS for this deploy, so a
        // phone cannot pair a fresh page with a stale fixed-name
        // bundle (the old share code) after publication.
        if (readOnly && (pathname === "/" || pathname === "/index.html")) {
          if (env.ASSETS) {
            const indexResponse = await env.ASSETS.fetch(
              new Request(new URL("/index.html", url.origin), {
                method: "GET",
              }),
            );
            if (indexResponse.ok) {
              // Never copy the stored asset headers to a navigation:
              // a wrong stored type or disposition is exactly what
              // turns this page into a browser download. The body is
              // the built index.html unchanged; only its page headers
              // are restated here.
              return htmlResponse(
                request,
                200,
                withFeedTotal(
                  await indexResponse.text(),
                  await serverFeedTotal(env),
                ),
                "no-store",
              );
            }
          }
          return htmlResponse(
            request,
            200,
            withFeedTotal(
              fallbackShell(url.origin, {
                title: HOME_TITLE,
                description: HOME_DESCRIPTION,
                canonicalPath: "/",
                imagePath: "/assets/preview-home.jpg",
                imageAlt:
                  "Good News Feed — only the good stuff happening in the world, built for poidh bounty 1627",
                locale: "en_US",
                type: "website",
              }),
              await serverFeedTotal(env),
            ),
          );
        }

        // Built assets and identity files are served by Static Assets
        // exactly as built, with the generated _headers rules and the
        // explicit content types in serveAsset above.
        if (
          pathname.startsWith("/assets/") ||
          pathname.startsWith("/fonts/") ||
          IDENTITY_FILES.has(pathname)
        ) {
          if (env.ASSETS) return await serveAsset(request, env);
          return jsonResponse(404, { error: "Tidak ditemukan." });
        }

        // Everything else is genuinely not here: an honest 404 page
        // with a way back home, never the app shell in disguise.
        if (readOnly) return notFoundPage(request);
        return jsonResponse(405, {
          error: "Cara permintaan tidak didukung.",
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Server mengalami gangguan.";
        // Known visitor-facing messages are Indonesian sentences;
        // anything else is logged for the owner and answered generically.
        const known = /[.!]$/.test(message) && !message.includes("\n");
        if (!known) console.error("request failed:", error);
        return jsonResponse(known ? 400 : 500, {
          error: known ? message : "Server mengalami gangguan. Coba lagi nanti.",
        });
      }
    },

    // Cron Trigger, every minute: expired reels and legacy reel lists
    // are deleted completely even if nobody opens the page. The same
    // minute tick runs automatic discovery only when its next spaced
    // slot is due (one post at a time, ten unique posts per Jakarta
    // day); on every other minute it is a cheap no-op check.
    async scheduled(
      _event: ScheduledController,
      env: Env,
      ctx: ExecutionContext,
    ): Promise<void> {
      const config = loadConfig(env);
      const db = d1Db(env.DB);
      ctx.waitUntil(
        (async () => {
          await ensureSeeded(db, config);
          const result = await cleanupExpiredReels(db);
          if (result.deletedReels > 0 || result.deletedLegacyLists > 0) {
            console.log(
              `cron purge: ${result.deletedReels} reels, ${result.deletedLegacyLists} legacy lists deleted`,
            );
          }
          const discovery = await maybeRunDiscovery({
            db,
            config,
            ai: overrides.ai ?? (env.AI as unknown as AiRunner | undefined),
          }).catch((error: unknown) => {
            console.error("automatic discovery failed", error);
            return null;
          });
          if (discovery?.kind === "insert") {
            console.log(
              `discovery ${discovery.day}: accepted ${discovery.accepted.length} ` +
                `(queue ${discovery.insertedFromQueue}, direct ${discovery.insertedDirect}), ` +
                `today ${discovery.acceptedToday}/10, ready ${discovery.readyAfter}, ` +
                `rejected ${discovery.rejected} (duplicate ${discovery.rejectedDuplicate}), ` +
                `next ${new Date(discovery.nextAt).toISOString()}`,
            );
          } else if (discovery?.kind === "fill" && !discovery.skipped) {
            console.log(
              `discovery queue fill ${discovery.day}: queued ${discovery.queued}, ` +
                `ready ${discovery.readyBefore}->${discovery.readyAfter}, ` +
                `examined ${discovery.examined}, rejected ${discovery.rejected} ` +
                `(duplicate ${discovery.rejectedDuplicate}), ` +
                `next fill ${new Date(discovery.nextFillAt).toISOString()}`,
            );
          }
        })(),
      );
    },
  };
}

export default createWorker();
