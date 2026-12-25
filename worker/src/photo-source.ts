// Photo-source matching for visitor uploads (Muiz, 25 Dec 2026).
//
// Rule: a visitor photo must be taken directly from the good-news
// source link they entered. The bot reads that source page, collects
// the article images on it, and the visitor's attached photo must
// match one of them. The photo credit shown on the card is written
// by the bot from the source page, never typed by the visitor.
//
// Production shape, chosen for the Workers Free limits (10 ms CPU,
// 128 MB, 50 subrequests per request): decoding many JPEG/PNG/WebP
// images inside the Worker is not feasible, so the browser computes
// a perceptual fingerprint of the attached photo and of each source
// candidate image (served through this Worker's own proxy path, so
// canvas reading is same-origin). The server does not trust that
// fingerprint claim for what gets displayed: on acceptance the
// server itself fetches the matched source image and stores those
// bytes. A dishonest visitor who fakes a fingerprint therefore
// still ends up displaying a real image from the source page with
// the bot-written credit — a photo from elsewhere can never appear
// under a false source credit.
//
// Matching a photo to the source page proves where the photo came
// from, not a licence to republish it. The credit names the
// photographer or organisation when the page states it, otherwise
// the publisher or site name, otherwise the clean source domain.
// A credit is never invented.

export interface SourceImageVariant {
  url: string;
  /** Declared width from srcset, 0 when unknown. */
  width: number;
}

export interface SourceImageCandidate {
  variants: SourceImageVariant[];
  alt: string;
  caption: string;
  /** Bot-written credit, from page evidence only. */
  credit: string;
  creditSource: "caption" | "structured" | "site" | "domain";
}

export interface PhotoFingerprint {
  dhash: string; // 16 hex chars, 64 bits
  ahash: string;
  grid: number[]; // 48 values 0..1, 4x4 mean RGB
  ratio: number;
}

/**
 * Calibrated on real curated source pages, 25 Dec 2026
 * (~/workspace/gnf-photo-match-20261225): browser-compressed true
 * photos scored 0.992-0.9995, a similar-but-different photo from
 * the same series at most 0.658, a photo from another story 0.526.
 * A centre crop keeping 90% still scored 0.903; keeping 80% scored
 * 0.789 and is not recognised. Threshold 0.88 sits in the wide gap.
 */
export const PHOTO_MATCH_THRESHOLD = 0.88;
export const MAX_SOURCE_CANDIDATES = 12;
export const MAX_CANDIDATE_VARIANTS = 4;

const SKIP_WORDS = [
  "logo", "favicon", "sprite", "avatar", "badge", "banner-ad",
  "advert", "tracking", "pixel", "placeholder", "spinner",
  "qr-code", "qrcode", "/icons/", "icon-", "-icon",
];
const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp", ".avif"];

export function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&", apos: "'", quot: '"', lt: "<", gt: ">", nbsp: " ",
    ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘",
    rdquo: "”", ldquo: "“",
  };
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith("#")) {
      const code = entity[1]?.toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return named[entity.toLowerCase()] ?? whole;
  });
}

export function cleanText(value: string): string {
  return decodeEntities(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ATTR_PATTERNS = new Map<string, RegExp>();
function attr(tag: string, name: string): string {
  let pattern = ATTR_PATTERNS.get(name);
  if (!pattern) {
    pattern = new RegExp(
      `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
      "i",
    );
    ATTR_PATTERNS.set(name, pattern);
  }
  const match = pattern.exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
}

// Opening tags found by direct string search instead of a regex scan
// over the whole page: on a 1 MB source page the regex scans for
// meta/script/article were the largest CPU cost in the prepare
// request (measured 25 Dec 2026, Counting Coral page). Generators
// emit lowercase tags; when no lowercase tag exists at all, fall
// back to the case-insensitive regex so unusual pages still work.
function openingTags(html: string, name: string): string[] {
  const needle = `<${name}`;
  const out: string[] = [];
  let at = html.indexOf(needle);
  while (at !== -1) {
    const next = html[at + needle.length] ?? "";
    if (/[\s/>]/.test(next)) {
      const end = html.indexOf(">", at);
      if (end === -1) break;
      out.push(html.slice(at, end + 1));
      at = html.indexOf(needle, end + 1);
    } else {
      at = html.indexOf(needle, at + needle.length);
    }
  }
  if (!out.length) {
    return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map(
      (match) => match[0],
    );
  }
  return out;
}

function innerRegion(html: string, name: string): string {
  const open = html.indexOf(`<${name}`);
  if (open !== -1) {
    const openEnd = html.indexOf(">", open);
    const close = html.indexOf(`</${name}>`, openEnd + 1);
    if (openEnd !== -1 && close !== -1) return html.slice(openEnd + 1, close);
  }
  return (
    new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(html)?.[1] ??
    ""
  );
}

function innerRegions(html: string, name: string): string[] {
  const needle = `<${name}`;
  const closeNeedle = `</${name}>`;
  const out: string[] = [];
  let at = html.indexOf(needle);
  while (at !== -1) {
    const openEnd = html.indexOf(">", at);
    if (openEnd === -1) break;
    const close = html.indexOf(closeNeedle, openEnd + 1);
    if (close === -1) break;
    out.push(html.slice(openEnd + 1, close));
    at = html.indexOf(needle, close + closeNeedle.length);
  }
  if (!out.length) {
    return [
      ...html.matchAll(
        new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "gi"),
      ),
    ].map((match) => match[1] ?? "");
  }
  return out;
}

function structuredScriptBodies(html: string): string[] {
  const out: string[] = [];
  let at = html.indexOf("<script");
  while (at !== -1) {
    const openEnd = html.indexOf(">", at);
    if (openEnd === -1) break;
    const opening = html.slice(at, openEnd + 1);
    const close = html.indexOf("</script>", openEnd + 1);
    if (close === -1) break;
    if (/application\/ld\+json/i.test(opening)) {
      out.push(html.slice(openEnd + 1, close));
    }
    at = html.indexOf("<script", close + 9);
  }
  if (!out.length) {
    return [
      ...html.matchAll(
        /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
      ),
    ].map((match) => match[1] ?? "");
  }
  return out;
}

function parseSrcset(value: string): SourceImageVariant[] {
  const out: SourceImageVariant[] = [];
  for (const part of value.split(",")) {
    const bits = part.trim().split(/\s+/);
    const url = bits[0];
    if (!url) continue;
    let width = 0;
    const descriptor = bits[1] ?? "";
    const w = /^(\d+)w$/.exec(descriptor);
    const x = /^([\d.]+)x$/.exec(descriptor);
    if (w) width = Number(w[1]);
    else if (x) width = Math.round(Number(x[1]) * 800);
    out.push({ url, width });
  }
  return out;
}

const CREDIT_PATTERN =
  /(?:photo|photograph|image|picture|credit|foto|gambar|©|\(c\))\s*[:\-–—]?\s*(?:by\s+)?([A-ZÀ-Þ©](?:[^.;|]|\.(?=\d)){2,90})/i;

export function creditFromCaption(caption: string): string {
  if (!caption) return "";
  const match = CREDIT_PATTERN.exec(caption);
  if (!match?.[1]) return "";
  let credit = cleanText(match[1]).replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, "");
  credit = credit.replace(/^(from|by|via)\s+/i, "");
  credit = credit.split(/\s+(?:shows|showing|pictured|during|at the|in the)\s+/i)[0] ?? credit;
  // Keep a closing bracket that belongs to a licence note such as
  // "(CC BY-NC 4.0)"; strip only an unmatched trailing bracket.
  if (!credit.includes("(")) credit = credit.replace(/[)\]]+$/g, "").trim();
  return credit.length > 2 && credit.length <= 90 ? credit : "";
}

function variantGroupKey(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url.toLowerCase();
  }
  let base = (parsed.pathname.split("/").pop() ?? "").toLowerCase();
  base = base
    .replace(/[-_.]\d{2,4}x\d{2,4}(?=\.[a-z]+$)/, "")
    .replace(/image\d{2,4}x\d{2,4}/, "image")
    .replace(/\.(jpg|jpeg|png|webp|avif)(\.(jpg|jpeg|png|webp|avif))?$/, "")
    .replace(/[-_](low|high|hero|thumb|thumbnail|small|medium|large|full|scaled)$/, "");
  if (base.length >= 6 && !["image", "photo", "img", "picture", "default"].includes(base)) {
    return `${parsed.hostname.toLowerCase()}/file/${base}`;
  }
  const path = parsed.pathname.replace(/[-_]\d{2,4}x\d{2,4}(?=\.[a-z]+$)/i, "");
  return `${parsed.hostname.toLowerCase()}${path}`.toLowerCase();
}

interface RawCandidate {
  variants: SourceImageVariant[];
  alt: string;
  caption: string;
  credit: string;
  creditSource: SourceImageCandidate["creditSource"];
  declaredWidth: number;
  declaredHeight: number;
}

function structuredImages(html: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  for (const body of structuredScriptBodies(html)) {
    if (
      !body.includes('"image"') &&
      !body.includes('"thumbnailUrl"') &&
      !body.includes('"contentUrl"')
    ) {
      continue;
    }
    let data: unknown;
    try {
      data = JSON.parse(decodeEntities(body));
    } catch {
      continue;
    }
    const stack: unknown[] = [data];
    let guard = 0;
    while (stack.length && guard < 400) {
      guard += 1;
      const value = stack.pop();
      if (Array.isArray(value)) {
        stack.push(...value);
        continue;
      }
      if (!value || typeof value !== "object") continue;
      const row = value as Record<string, unknown>;
      for (const [key, item] of Object.entries(row)) {
        if (["image", "thumbnailUrl", "contentUrl"].includes(key)) {
          const values = Array.isArray(item) ? item : [item];
          for (const entry of values) {
            if (typeof entry === "string") {
              const credit = cleanText(
                String(row.creditText ?? row.copyrightNotice ?? ""),
              );
              out.push({
                variants: [{ url: entry, width: 1000 }],
                alt: "", caption: "", credit,
                creditSource: "structured",
                declaredWidth: 0, declaredHeight: 0,
              });
            } else if (entry && typeof entry === "object") {
              const image = entry as Record<string, unknown>;
              if (typeof image.url !== "string") continue;
              const author = image.author ?? image.creator;
              const authorName =
                typeof author === "string"
                  ? author
                  : author && typeof author === "object"
                    ? String((author as Record<string, unknown>).name ?? "")
                    : "";
              const credit = cleanText(
                String(image.creditText ?? image.copyrightNotice ?? authorName ?? ""),
              );
              out.push({
                variants: [{ url: image.url, width: 1000 }],
                alt: cleanText(String(image.caption ?? "")),
                caption: cleanText(String(image.caption ?? "")),
                credit,
                creditSource: "structured",
                declaredWidth: 0, declaredHeight: 0,
              });
            }
          }
        } else {
          stack.push(item);
        }
      }
    }
  }
  return out;
}

function metaPass(
  html: string,
  title: string,
): { images: RawCandidate[]; site: string } {
  const images: RawCandidate[] = [];
  let site = "";
  let siteSeen = false;
  for (const tag of openingTags(html, "meta")) {
    const key = (attr(tag, "property") || attr(tag, "name")).toLowerCase();
    if (
      ["og:image", "og:image:url", "twitter:image", "twitter:image:src"].includes(key)
    ) {
      const content = attr(tag, "content");
      if (content) {
        images.push({
          variants: [{ url: content, width: 1200 }],
          alt: "", caption: "", credit: "", creditSource: "site",
          declaredWidth: 0, declaredHeight: 0,
        });
      }
    } else if (key === "og:site_name" && !siteSeen) {
      siteSeen = true;
      const name = cleanText(attr(tag, "content"));
      site =
        name.length > 60 ||
        ["my site", "wordpress", "home", "website"].includes(name.toLowerCase()) ||
        (name.length > 35 && title.toLowerCase().includes(name.toLowerCase()))
          ? ""
          : name;
    }
  }
  return { images, site };
}

function bodyImages(html: string): RawCandidate[] {
  // Scope to the article/main region when it holds images, so sidebar
  // related-story thumbnails are not counted as this story's photos.
  let region = html;
  for (const tag of ["article", "main"]) {
    const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(html);
    if (match?.[1] && match[1].includes("<img")) {
      region = match[1];
      break;
    }
  }
  // Figure captions, keyed by the image urls inside each figure.
  const captionByUrl = new Map<string, string>();
  for (const inner of region.includes("<figcaption")
    ? innerRegions(region, "figure")
    : []) {
    const caption = cleanText(innerRegion(inner, "figcaption"));
    if (!caption) continue;
    for (const img of openingTags(inner, "img")) {
      for (const key of ["src", "data-src", "data-lazy-src", "data-original"]) {
        const url = attr(img, key);
        if (url) captionByUrl.set(url, caption);
      }
      for (const variant of parseSrcset(attr(img, "srcset") || attr(img, "data-srcset"))) {
        captionByUrl.set(variant.url, caption);
      }
    }
  }
  const out: RawCandidate[] = [];
  const tags = [...openingTags(region, "img"), ...openingTags(region, "source")];
  for (const tag of tags) {
    const variants: SourceImageVariant[] = [];
    for (const key of ["src", "data-src", "data-lazy-src", "data-original", "data-url"]) {
      const url = attr(tag, key);
      if (url) variants.push({ url, width: 0 });
    }
    for (const key of ["srcset", "data-srcset", "data-lazy-srcset"]) {
      variants.push(...parseSrcset(attr(tag, key)));
    }
    if (!variants.length) continue;
    const caption =
      variants.map((variant) => captionByUrl.get(variant.url) ?? "").find(Boolean) ?? "";
    out.push({
      variants,
      alt: cleanText(attr(tag, "alt")),
      caption,
      credit: creditFromCaption(caption),
      creditSource: "caption",
      declaredWidth: Number(attr(tag, "width")) || 0,
      declaredHeight: Number(attr(tag, "height")) || 0,
    });
  }
  return out;
}

/**
 * Collects the article images of a source page: og/twitter image,
 * structured-data images, then article/main body images, with size
 * variants of one image grouped together. Logos, icons, sprites,
 * tracking pixels, declared-tiny images, and non-image files are
 * excluded. Credits come only from page evidence.
 */
export function extractSourceImages(
  html: string,
  pageUrl: string,
  title: string,
): SourceImageCandidate[] {
  const meta = metaPass(html, title);
  const site = meta.site;
  const domain = (() => {
    try {
      return new URL(pageUrl).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const raw = [...meta.images, ...structuredImages(html), ...bodyImages(html)];
  const groups = new Map<string, SourceImageCandidate & { creditRank: number }>();
  const order: string[] = [];
  for (const candidate of raw) {
    if (
      (candidate.declaredWidth > 0 && candidate.declaredWidth < 200) ||
      (candidate.declaredHeight > 0 && candidate.declaredHeight < 120)
    ) {
      continue;
    }
    const variants: SourceImageVariant[] = [];
    for (const variant of candidate.variants) {
      const rawUrl = decodeEntities(variant.url.trim());
      if (!rawUrl || rawUrl.startsWith("data:")) continue;
      let absolute: URL;
      try {
        absolute = new URL(rawUrl, pageUrl);
      } catch {
        continue;
      }
      if (absolute.protocol !== "http:" && absolute.protocol !== "https:") continue;
      const lower = absolute.toString().toLowerCase();
      const path = absolute.pathname.toLowerCase();
      if (/\.(svg|gif|ico)$/.test(path)) continue;
      if (SKIP_WORDS.some((word) => lower.includes(word))) continue;
      if (
        !IMAGE_EXT.some((ext) => path.endsWith(ext)) &&
        !["image", "photo", "upload", "media", "cdn", "wp-content", "img"].some((word) =>
          lower.includes(word),
        )
      ) {
        continue;
      }
      variants.push({ url: absolute.toString(), width: variant.width });
    }
    if (!variants.length) continue;
    const key = variantGroupKey(variants[0]?.url ?? "");
    const creditRank = candidate.credit
      ? candidate.creditSource === "caption"
        ? 3
        : 2
      : 0;
    let group = groups.get(key);
    if (!group) {
      group = {
        variants: [],
        alt: candidate.alt,
        caption: candidate.caption,
        credit: candidate.credit,
        creditSource: candidate.creditSource,
        creditRank,
      };
      groups.set(key, group);
      order.push(key);
    }
    const seen = new Set(group.variants.map((variant) => variant.url));
    for (const variant of variants) {
      if (!seen.has(variant.url)) group.variants.push(variant);
    }
    if (creditRank > group.creditRank) {
      group.credit = candidate.credit;
      group.creditSource = candidate.creditSource;
      group.creditRank = creditRank;
    }
    if (!group.caption && candidate.caption) group.caption = candidate.caption;
    if (!group.alt && candidate.alt) group.alt = candidate.alt;
  }
  return order.slice(0, MAX_SOURCE_CANDIDATES).map((key) => {
    const group = groups.get(key) as SourceImageCandidate & { creditRank: number };
    const variants = [...group.variants]
      .sort((a, b) => (a.width || 0) - (b.width || 0))
      .slice(-MAX_CANDIDATE_VARIANTS);
    return {
      variants,
      alt: group.alt,
      caption: group.caption,
      credit: group.credit || site || domain,
      creditSource: group.credit
        ? group.creditSource
        : site
          ? "site"
          : "domain",
    };
  });
}

function hammingHex(a: string, b: string): number {
  let distance = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    let bits = Number.parseInt(a[i] ?? "0", 16) ^ Number.parseInt(b[i] ?? "0", 16);
    while (bits) {
      distance += bits & 1;
      bits >>= 1;
    }
  }
  return distance + Math.abs(a.length - b.length) * 4;
}

export interface PhotoSimilarity {
  score: number;
  dhashDistance: number;
  ahashDistance: number;
  colorDistance: number;
}

/** Same formula the browser uses; kept here so tests pin both sides. */
export function photoSimilarity(
  a: PhotoFingerprint,
  b: PhotoFingerprint,
): PhotoSimilarity {
  const dhashDistance = hammingHex(a.dhash, b.dhash);
  const ahashDistance = hammingHex(a.ahash, b.ahash);
  let sum = 0;
  const count = Math.min(a.grid.length, b.grid.length);
  for (let i = 0; i < count; i += 1) {
    const diff = (a.grid[i] ?? 0) - (b.grid[i] ?? 0);
    sum += diff * diff;
  }
  const colorDistance = Math.sqrt(sum / Math.max(1, count));
  const score =
    1 -
    (0.45 * (dhashDistance / 64) +
      0.25 * (ahashDistance / 64) +
      0.3 * Math.min(colorDistance * 2.2, 1));
  return { score, dhashDistance, ahashDistance, colorDistance };
}

export const PHOTO_NOT_FROM_SOURCE_MESSAGE =
  "Bot menolak unggahan ini karena gambar yang kamu tempel tidak cocok dengan gambar mana pun pada tautan sumbernya. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan; jangan menempel gambar dari tempat lain. Ambil salah satu gambar pada halaman sumber itu, lalu coba lagi.";

export const PHOTO_SOURCE_NO_IMAGES_MESSAGE =
  "Bot menolak unggahan ini karena halaman tautan sumbernya tidak mempunyai gambar isi berita yang dapat dibaca bot. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan, jadi gunakan tautan sumber yang gambar beritanya tampil pada halamannya, lalu coba lagi.";

export const PHOTO_SOURCE_UNREADABLE_MESSAGE =
  "Bot menolak unggahan ini karena gambar pada tautan sumbernya tidak dapat diperiksa saat ini. Gambar wajib diambil langsung dari tautan sumber berita baik yang kamu masukkan. Periksa tautannya, gunakan halaman sumber yang dapat dibuka, lalu coba lagi.";
