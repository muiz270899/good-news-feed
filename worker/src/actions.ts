// Shared Good News Feed actions for the Cloudflare Worker.
//
// The 36 verified stories ship with the client. Everything a visitor
// adds — permanent home-feed posts, 24-hour reels, likes, comments, and
// visitor photos — lives in the one shared D1 database, so every
// visitor of this public address sees the same feed and a creator's
// deletion removes the item for everyone. There is no account: a random
// per-browser token (only its hash is stored) proves who created an
// item, and the optional OWNER_TOKEN secret recognises the feed owner.

import {
  array as zArray,
  enum as zEnum,
  number as zNumber,
  object as zObject,
  string as zString,
  type ZodType,
} from "zod";
import {
  checkerBot,
  checkVisitorStoryText,
  reviewReportedStory,
  isSuspiciousSourceUrl,
  readSourcePage,
  validStoryCategory,
  type AiRunner,
  type StoryCategory,
} from "./checker";
import {
  extractSourceImages,
  PHOTO_MATCH_THRESHOLD,
  PHOTO_NOT_FROM_SOURCE_MESSAGE,
  PHOTO_SOURCE_NO_IMAGES_MESSAGE,
  PHOTO_SOURCE_UNREADABLE_MESSAGE,
  type SourceImageCandidate,
} from "./photo-source";
import type { Config } from "./env";
import type { Db } from "./db";

export interface ActionContext {
  db: Db;
  config: Config;
  /** Workers AI binding for the checker bot (undefined only in tests). */
  ai: AiRunner | undefined;
  /** Request headers, lower-cased keys (for the optional purge secret). */
  headers: Record<string, string | undefined>;
}

const tokenField = zString().min(32).max(128);
const storyKeyField = zString().regex(/^(curated|post):[0-9]{1,10}$/);
const REEL_LIFETIME_MS = 24 * 60 * 60 * 1000;

// The only three reactions on a 24-hour good-news story (Muiz,
// 26 Dec 2026 final: three emoticons at the left of the story
// bottom row, in this order: warm hug, heart, hug support). No
// angel face, thumb, laughing, flower, grateful, sad, or angry
// reaction on a good-news story, and new angel reactions are
// rejected. Old likes read back as heart; any angel row stored
// during the brief four-reaction version reads back as warm hug
// so no reaction is silently lost (live count checked 26 Dec
// 2026: reel_likes was empty, so no migration was needed).
const REEL_REACTIONS = ["warm-hug", "heart", "hug-support"] as const;
type ReelReaction = (typeof REEL_REACTIONS)[number];
function validReelReaction(value: unknown): ReelReaction {
  if (value === "angel") return "warm-hug";
  return value === "warm-hug" || value === "hug-support" ? value : "heart";
}
function emptyReelReactionCounts(): Record<ReelReaction, number> {
  return { "warm-hug": 0, heart: 0, "hug-support": 0 };
}
function reelReactionCounts(
  rows: { reaction?: string | null }[],
): Record<ReelReaction, number> {
  const counts = emptyReelReactionCounts();
  for (const row of rows) counts[validReelReaction(row.reaction)] += 1;
  return counts;
}

// Which curated stories belong to each legacy reel list (the client
// ships the stories; only their country membership is needed here).
const LEGACY_CURATED_COUNTRY: Record<number, string> = {
  1: "indonesia",
  2: "indonesia",
  3: "indonesia",
  4: "indonesia",
  5: "indonesia",
  6: "indonesia",
  7: "indonesia",
  8: "indonesia",
  9: "indonesia",
  10: "indonesia",
  15: "bhutan",
};

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

interface Identity {
  key: string;
  name: string | null;
  isOwner: boolean;
}

async function identity(config: Config, token: string): Promise<Identity> {
  if (config.ownerToken && constantTimeEqual(token, config.ownerToken)) {
    return { key: "owner", name: config.ownerName, isOwner: true };
  }
  return { key: `guest:${await hashToken(token)}`, name: null, isOwner: false };
}

function authorKind(
  authorKey: string,
  authorName: string | null,
): "owner" | "named" | "visitor" {
  if (authorKey === "owner") return "owner";
  return authorName ? "named" : "visitor";
}

// A source link is required, because it is the only thing the checker
// bot reads. It must also be a real web address.
function validSourceUrl(raw: string): string {
  const value = raw.trim();
  if (!value) {
    throw new Error(
      "Bot pemeriksa menolak postingan ini karena tautan sumbernya kosong. Isi tautan sumber berita baik lalu coba lagi.",
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Alamat tautan sumber salah. Perbaiki alamatnya lalu coba lagi.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname.includes(".")) {
    throw new Error("Alamat tautan sumber salah. Perbaiki alamatnya lalu coba lagi.");
  }
  return url.toString();
}

interface PostRow {
  id: number;
  title: string;
  body: string;
  place: string;
  country_code: string;
  country_key: string;
  country_en: string;
  country_id: string;
  region: string;
  source_url: string | null;
  photo_id: string | null;
  photo_credit: string | null;
  bot_category: string | null;
  author_name: string | null;
  author_key: string;
  created_at: number;
  // Automatic-discovery columns (migration 0004). Old visitor rows
  // read origin_kind='visitor' and null bilingual fields.
  origin_kind: string | null;
  title_en: string | null;
  title_id: string | null;
  body_en: string | null;
  body_id: string | null;
  place_en: string | null;
  place_id: string | null;
  publisher: string | null;
  story_date: number | null;
}

interface ReelRow extends Omit<
  PostRow,
  | "source_url" | "photo_id" | "origin_kind" | "title_en" | "title_id"
  | "body_en" | "body_id" | "place_en" | "place_id" | "publisher" | "story_date"
> {
  // Empty string on a visitor's own 24-hour story shared without a
  // source link (Muiz, 26 Dec 2026); a checked source link otherwise.
  source_url: string | null;
  // Null on a text-only story (Muiz, 26 Dec 2026): writing on a
  // chosen background colour instead of a photo.
  photo_id: string | null;
  bg_color: string | null;
  expires_at: number;
  // Set only when the report-review bot found the story clearly
  // bad (Muiz, 26 Dec 2026); hidden from other visitors, still
  // deletable by its creator, still deleted at 24 hours.
  hidden_at: number | null;
  hidden_reason: string | null;
}

interface CommentRow {
  id: number;
  story_key: string;
  body: string;
  author_name: string | null;
  author_key: string;
  created_at: number;
}

function regionOf(value: string): "id" | "sea" | "world" {
  return value === "id" || value === "sea" ? value : "world";
}

async function requireStory(db: Db, storyKey: string): Promise<void> {
  const [kind, rawId] = storyKey.split(":");
  const id = Number(rawId);
  if (kind === "curated") {
    if (id < 1 || id > 36) throw new Error("Cerita tidak ditemukan.");
    return;
  }
  const rows = await db.query<{ id: number }>(
    "SELECT id FROM posts WHERE id = ?",
    [id],
  );
  if (!rows[0]) throw new Error("Cerita tidak ditemukan.");
}

// Expiry is enforced on the server, not by hiding rows: once 24 hours
// have passed, the reel, its photo, likes, and comments are deleted
// outright. This runs on every related read/action and once a minute
// from the server timer (plus the purge endpoint for an external cron
// when the host sleeps). Live reels and the permanent feed are never
// touched.
export async function cleanupExpiredReels(
  db: Db,
): Promise<{ deletedReels: number; deletedLegacyLists: number; failedReels: number }> {
  const now = Date.now();
  // One atomic D1 batch: likes, comments, and photos of expired reels
  // go first (their subqueries still see the reel rows), then the reels
  // themselves, then the expired legacy lists with their comments.
  // The permanent feed is never touched.
  const changes = await db.batch([
    {
      sql: "DELETE FROM reel_reports WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM reel_likes WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM reel_comments WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM reel_shares WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM photos WHERE id IN (SELECT photo_id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    { sql: "DELETE FROM reels WHERE expires_at <= ?", params: [now] },
    {
      sql: "DELETE FROM reel_legacy_comments WHERE country_key IN (SELECT country_key FROM reel_legacy_countries WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM reel_legacy_countries WHERE expires_at <= ?",
      params: [now],
    },
  ]);
  return {
    deletedReels: changes[5] ?? 0,
    deletedLegacyLists: changes[7] ?? 0,
    failedReels: 0,
  };
}

async function deleteReelCompletely(
  db: Db,
  reel: { id: number; photo_id: string | null },
): Promise<void> {
  await db.batch([
    { sql: "DELETE FROM reel_reports WHERE reel_id = ?", params: [reel.id] },
    { sql: "DELETE FROM reel_likes WHERE reel_id = ?", params: [reel.id] },
    { sql: "DELETE FROM reel_comments WHERE reel_id = ?", params: [reel.id] },
    { sql: "DELETE FROM reel_shares WHERE reel_id = ?", params: [reel.id] },
    { sql: "DELETE FROM reels WHERE id = ?", params: [reel.id] },
    { sql: "DELETE FROM photos WHERE id = ?", params: [reel.photo_id] },
  ]);
}

async function requireLiveReel(db: Db, id: number): Promise<ReelRow> {
  await cleanupExpiredReels(db);
  const [row] = await db.query<ReelRow>("SELECT * FROM reels WHERE id = ?", [id]);
  if (!row || row.expires_at <= Date.now()) {
    throw new Error("Cerita tidak ditemukan atau sudah kedaluwarsa.");
  }
  return row;
}

// A story hidden by the report-review bot is gone for other
// visitors: reactions, comments, and shares answer exactly like
// an expired story. Its creator still sees it and can delete it.
async function requireVisibleReel(
  db: Db,
  id: number,
  whoKey: string,
): Promise<ReelRow> {
  const row = await requireLiveReel(db, id);
  if (row.hidden_at && row.author_key !== whoKey) {
    throw new Error("Cerita tidak ditemukan atau sudah kedaluwarsa.");
  }
  return row;
}

async function requireLiveLegacyReelItem(
  db: Db,
  countryKey: string,
  storyKey: string,
): Promise<void> {
  await cleanupExpiredReels(db);
  const [legacy] = await db.query<{ expires_at: number }>(
    "SELECT expires_at FROM reel_legacy_countries WHERE country_key = ?",
    [countryKey],
  );
  if (!legacy || legacy.expires_at <= Date.now()) {
    throw new Error("Cerita tidak ditemukan atau sudah kedaluwarsa.");
  }
  const [kind, rawId] = storyKey.split(":");
  const id = Number(rawId);
  if (kind !== "curated" || LEGACY_CURATED_COUNTRY[id] !== countryKey) {
    throw new Error("Cerita tidak ditemukan atau sudah kedaluwarsa.");
  }
}

// D1 caps a string/BLOB/table row at 2,000,000 bytes. The client
// compresses visitor photos to about 1.4 MB or less; this hard cap
// keeps every photo row safely below the D1 limit.
export const MAX_PHOTO_BYTES = 1_500_000;

// Muiz, 25 Dec 2026: a permanent feed visitor may write a long full
// story (20,000-character technical safety cap; the card shows the
// first 30 words and Read story shows all of it). The 24-hour visitor
// story keeps its existing 320-character cap. Over-limit bodies are
// rejected with a clear message, never silently cut before storage.
function createContentSchema(bodyLimit: number, bodyTooLongMessage: string) {
  return zObject({
  token: tokenField,
  title: zString().trim().min(1).max(110),
  body: zString().trim().min(1).max(bodyLimit, bodyTooLongMessage),
  place: zString().trim().min(1).max(60),
  countryCode: zString().regex(/^[A-Z]{2}$/),
  countryKey: zString().trim().min(1).max(60),
  countryEn: zString().trim().min(1).max(80),
  countryId: zString().trim().min(1).max(80),
  region: zEnum(["id", "sea", "world"]),
  sourceUrl: zString().trim().max(500).default(""),
  // Muiz, 25 Dec 2026: the attached photo itself is fingerprinted in
  // the browser against the article images of the source page; what
  // the server stores is the matched source image it fetches itself,
  // with the bot-written credit. No visitor photo bytes are stored.
  photoMatch: zObject({
    sessionId: zString().min(1).max(80),
    candidateIndex: zNumber().int().min(0).max(50),
    score: zNumber().min(0).max(1),
  }).optional(),
  });
}
const createPostSchema = createContentSchema(
  20_000,
  "Isi cerita terlalu panjang — batasnya 20.000 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.",
);
// Muiz, 26 Dec 2026: the 24-hour visitor story is a visitor's own
// story, camera first. Its caption may be empty (320 characters at
// most), place is optional, no separate headline is forced, and the
// source link is OPTIONAL for this path only. Without a link the
// visitor's own photo bytes are stored and the story is labelled as
// a visitor story with no source link, never as verified. With a
// link the full checker + photo-match path below still applies.
// The permanent feed post schema above is unchanged: source link
// and source-page photo stay required there.
const createReelSchema = zObject({
  token: tokenField,
  title: zString().trim().max(110).default(""),
  body: zString()
    .trim()
    .max(
      320,
      "Cerita 24 jam terlalu panjang — batasnya 320 aksara. Pendekkan lalu coba lagi; tidak ada tulisan yang dipotong atau tersimpan.",
    )
    .default(""),
  place: zString().trim().max(60).default(""),
  countryCode: zString().regex(/^[A-Z]{2}$/),
  countryKey: zString().trim().min(1).max(60),
  countryEn: zString().trim().min(1).max(80),
  countryId: zString().trim().min(1).max(80),
  region: zEnum(["id", "sea", "world"]),
  sourceUrl: zString().trim().max(500).default(""),
  // One-tap intent chip (Muiz, 26 Dec 2026): a photo with no caption
  // still carries a good intent the bot can judge, and the chip is
  // the story's starting category. Caption, chip, both, emoji-only,
  // or neither are all allowed.
  intent: zEnum([
    "good-moment", "helping", "nature", "family", "animals-plants", "small-win",
    "health", "learning", "food-harvest", "places", "creativity", "sport",
    "community-teamwork", "grateful",
  ]).optional(),
  intentLabel: zString().trim().max(60).default(""),
  // Background colour for a text-only story, from a fixed allowlist;
  // visitor CSS or free colours are never accepted.
  bgColor: zEnum(["green", "blue", "yellow", "pink", "purple", "cream"])
    .optional(),
  photoMatch: zObject({
    sessionId: zString().min(1).max(80),
    candidateIndex: zNumber().int().min(0).max(50),
    score: zNumber().min(0).max(1),
  }).optional(),
  // The visitor's own compressed photo, sent only on the no-link
  // path. The server verifies size and magic bytes before storing;
  // the declared type alone is never trusted.
  photoData: zObject({
    dataBase64: zString().min(1).max(2_100_000),
    mimeType: zEnum(["image/jpeg", "image/png", "image/webp", "image/avif"]),
  }).optional(),
});

function parseArgs<T>(schema: ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".") || "isian";
    if (field === "body" && issue?.code === "too_big") {
      throw new Error(issue.message);
    }
    throw new Error(`Isian ${field} tidak benar. Periksa kembali lalu coba lagi.`);
  }
  return result.data;
}

async function requireCreateBudget(
  db: Db,
  table: "posts" | "reels",
  authorKey: string,
): Promise<void> {
  const mine = await db.query<{ created_at: number }>(
    `SELECT created_at FROM ${table} WHERE author_key = ?`,
    [authorKey],
  );
  const hourAgo = Date.now() - 60 * 60 * 1000;
  if (mine.filter((row) => row.created_at > hourAgo).length >= 20) {
    throw new Error("Terlalu banyak postingan dalam satu jam. Coba lagi nanti.");
  }
}

function feedPostView(row: PostRow, who: Identity) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    place: row.place,
    countryCode: row.country_code,
    countryKey: row.country_key,
    countryEn: row.country_en,
    countryId: row.country_id,
    region: regionOf(row.region),
    sourceUrl: row.source_url,
    photoUrl: row.photo_id ? `/photos/${row.photo_id}` : null,
    photoCredit: row.photo_credit ?? null,
    // Bot-decided card category from the source page; null on old
    // rows keeps the "From you / Dari kamu" label. Re-validated on
    // the way out so only the six valid values can ever display.
    category: validStoryCategory(row.bot_category),
    authorName: row.author_name,
    authorKind: authorKind(row.author_key, row.author_name),
    // Automatically discovered posts are never deletable by a visitor;
    // removal is owner-only through the database on Muiz's order.
    canDelete: row.origin_kind !== "auto" && row.author_key === who.key,
    createdAt: new Date(row.created_at).toISOString(),
    originKind: row.origin_kind === "auto" ? "auto" : "visitor",
    titleEn: row.title_en,
    titleId: row.title_id,
    bodyEn: row.body_en,
    bodyId: row.body_id,
    placeEn: row.place_en,
    placeId: row.place_id,
    publisher: row.publisher,
    storyDate: row.story_date ? new Date(row.story_date).toISOString() : null,
  };
}

// --- Photo-source bot -------------------------------------------------
// The browser fingerprints the attached photo against the article
// images of the entered source page (served through the proxy path
// below so canvas reading is same-origin). The server never stores
// visitor photo bytes: on acceptance it fetches the matched source
// image itself and stores that, with the bot-written credit. A faked
// fingerprint can therefore never put a photo from elsewhere on a
// card under a false source credit.

const PHOTO_MATCH_SESSION_MS = 15 * 60 * 1000;
// Candidate proxy cap: enough for fingerprinting, bounded so the
// proxy cannot become a general image relay.
const MAX_CANDIDATE_PROXY_BYTES = 2_500_000;

interface PhotoMatchSession {
  sourceUrl: string;
  finalUrl: string;
  candidates: SourceImageCandidate[];
}

function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(4, 8)) === "ftyp" &&
    ["avif", "avis"].includes(String.fromCharCode(...bytes.slice(8, 12)))
  ) {
    return "image/avif";
  }
  return null;
}

/**
 * Fetches one source image with the same suspicious-address rules as
 * the checker bot on every redirect hop, a hard byte cap, and magic
 * byte verification. Returns null when the image cannot be used.
 */
async function fetchSourceImage(
  config: Config,
  imageUrl: string,
  referer: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const allowPrivate = config.checkerAllowPrivateSourceHosts;
  let current: URL;
  try {
    current = new URL(imageUrl);
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    for (let redirect = 0; redirect <= 5; redirect += 1) {
      if (isSuspiciousSourceUrl(current, allowPrivate)) return null;
      let response: Response;
      try {
        response = await fetch(current, {
          redirect: "manual",
          signal: controller.signal,
          headers: {
            accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
            referer,
            "user-agent":
              "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
          },
        });
      } catch {
        return null;
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || redirect === 5) return null;
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) return null;
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > maxBytes) return null;
      const reader = response.body?.getReader();
      if (!reader) return null;
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const mimeType = detectImageMime(bytes);
      if (!mimeType) return null;
      return { bytes, mimeType };
    }
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function loadPhotoMatchSession(
  db: Db,
  sessionId: string,
): Promise<PhotoMatchSession | null> {
  const [row] = await db.query<{
    source_url: string;
    candidates_json: string;
    expires_at: number;
  }>(
    "SELECT source_url, candidates_json, expires_at FROM photo_match_sessions WHERE id = ?",
    [sessionId],
  );
  if (!row || row.expires_at <= Date.now()) return null;
  try {
    const parsed = JSON.parse(row.candidates_json) as PhotoMatchSession;
    if (!parsed || !Array.isArray(parsed.candidates)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Serves one candidate variant for browser fingerprinting. */
export async function candidateImage(
  db: Db,
  config: Config,
  sessionId: string,
  candidateIndex: number,
  variantIndex: number,
): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  const session = await loadPhotoMatchSession(db, sessionId);
  const variant =
    session?.candidates[candidateIndex]?.variants[variantIndex];
  if (!session || !variant) return null;
  return fetchSourceImage(
    config,
    variant.url,
    session.finalUrl,
    MAX_CANDIDATE_PROXY_BYTES,
  );
}

/**
 * Verifies the claimed match against the server-made session, then
 * fetches and stores the matched source image itself (largest
 * variant that fits the D1-safe cap) with the bot-written credit.
 * Throws the visible rejection message when anything does not hold;
 * nothing is stored then.
 */
async function storeMatchedSourcePhoto(
  ctx: ActionContext,
  sourceUrl: string,
  photoMatch:
    | { sessionId: string; candidateIndex: number; score: number }
    | undefined,
): Promise<{ photoId: string; credit: string; photoHash: string }> {
  if (!photoMatch || photoMatch.score < PHOTO_MATCH_THRESHOLD) {
    throw new Error(PHOTO_NOT_FROM_SOURCE_MESSAGE);
  }
  const session = await loadPhotoMatchSession(ctx.db, photoMatch.sessionId);
  if (!session) throw new Error(PHOTO_SOURCE_UNREADABLE_MESSAGE);
  if (session.sourceUrl !== sourceUrl && session.finalUrl !== sourceUrl) {
    throw new Error(PHOTO_NOT_FROM_SOURCE_MESSAGE);
  }
  const candidate = session.candidates[photoMatch.candidateIndex];
  if (!candidate) throw new Error(PHOTO_NOT_FROM_SOURCE_MESSAGE);
  // Largest variant first; a smaller variant of the same source
  // image is used only when the largest cannot fit the D1 row cap.
  const variants = [...candidate.variants].sort(
    (a, b) => (b.width || 0) - (a.width || 0),
  );
  for (const variant of variants) {
    const image = await fetchSourceImage(
      ctx.config,
      variant.url,
      session.finalUrl,
      MAX_PHOTO_BYTES,
    );
    if (!image) continue;
    const photoId = crypto.randomUUID();
    await ctx.db.run(
      "INSERT INTO photos (id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?)",
      [photoId, image.mimeType, image.bytes, Date.now()],
    );
    const digest = await crypto.subtle.digest("SHA-256", image.bytes as BufferSource);
    const photoHash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return { photoId, credit: candidate.credit, photoHash };
  }
  throw new Error(PHOTO_SOURCE_UNREADABLE_MESSAGE);
}

/**
 * Stores a visitor's own photo for a 24-hour story shared without a
 * source link. Size cap and magic-byte verification are the same
 * hard limits as the source-photo path; a renamed non-image or an
 * oversized payload is rejected visibly and nothing is stored.
 */
async function storeVisitorPhoto(
  ctx: ActionContext,
  photoData:
    | { dataBase64: string; mimeType: string }
    | undefined,
): Promise<{ photoId: string }> {
  if (!photoData) {
    throw new Error("Foto wajib diisi — pilih foto lalu coba lagi.");
  }
  let bytes: Uint8Array;
  try {
    const binary = atob(photoData.dataBase64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  } catch {
    throw new Error("Foto tidak dapat dibaca. Pilih foto lain lalu coba lagi.");
  }
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new Error(
      "Foto terlalu besar. Pilih foto yang lebih kecil lalu coba lagi.",
    );
  }
  const mimeType = detectImageMime(bytes);
  if (!mimeType || mimeType !== photoData.mimeType) {
    throw new Error("Berkas itu bukan foto. Pilih foto lalu coba lagi.");
  }
  const photoId = crypto.randomUUID();
  await ctx.db.run(
    "INSERT INTO photos (id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?)",
    [photoId, mimeType, bytes, Date.now()],
  );
  return { photoId };
}

export const actions = {
  // Step one of the photo-source bot: read the entered source page,
  // collect its article images, and open a short-lived session the
  // browser fingerprints the attached photo against. No good-news
  // verdict here; that still happens at creation, before anything is
  // stored. A page with no readable article image is rejected with
  // the rule repeated, exactly as at creation.
  async photoCandidates(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, sourceUrl: zString().trim().max(500) }),
      raw,
    );
    await identity(ctx.config, args.token);
    const sourceUrl = validSourceUrl(args.sourceUrl);
    const allowPrivate = ctx.config.checkerAllowPrivateSourceHosts;
    if (isSuspiciousSourceUrl(new URL(sourceUrl), allowPrivate)) {
      throw new Error(
        "Bot pemeriksa menolak postingan ini karena tautannya mencurigakan. Periksa tautan sumbernya lalu coba lagi.",
      );
    }
    const page = await readSourcePage(sourceUrl, allowPrivate);
    const candidates = extractSourceImages(page.html, page.finalUrl, page.title);
    if (candidates.length === 0) {
      throw new Error(PHOTO_SOURCE_NO_IMAGES_MESSAGE);
    }
    const now = Date.now();
    await ctx.db.run(
      "DELETE FROM photo_match_sessions WHERE expires_at <= ?",
      [now],
    );
    const sessionId = crypto.randomUUID();
    const session: PhotoMatchSession = {
      sourceUrl,
      finalUrl: page.finalUrl,
      candidates,
    };
    await ctx.db.run(
      `INSERT INTO photo_match_sessions
         (id, source_url, candidates_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [sessionId, sourceUrl, JSON.stringify(session), now, now + PHOTO_MATCH_SESSION_MS],
    );
    return {
      sessionId,
      candidates: candidates.map((candidate, index) => ({
        index,
        credit: candidate.credit,
        variantPaths: candidate.variants.map(
          (_variant, variantIndex) =>
            `/source-candidate/${sessionId}/${index}/${variantIndex}`,
        ),
      })),
    };
  },

  async listFeed(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(zObject({ token: tokenField }), raw);
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    const postRows = await ctx.db.query<PostRow>(
      "SELECT * FROM posts ORDER BY id DESC LIMIT 200",
    );
    // Permanent-post index for EVERY permanent visitor post, not only
    // the latest 200 cards above: light text fields only (never photo
    // bytes), so total counts, search, and source-country matching
    // include older posts too. Full cards for posts outside the
    // latest 200 are fetched by id through listFeedPosts when a
    // search or country choice actually shows them. The response
    // field keeps its old internal calendarPosts name.
    const permanentPostRows = await ctx.db.query<{
      id: number;
      title: string;
      body: string;
      place: string;
      country_code: string;
      country_key: string;
      country_en: string;
      country_id: string;
      region: string;
      source_url: string | null;
      bot_category: string | null;
      author_name: string | null;
      created_at: number;
      origin_kind: string | null;
      title_en: string | null;
      title_id: string | null;
      body_en: string | null;
      body_id: string | null;
      place_en: string | null;
      place_id: string | null;
      publisher: string | null;
      story_date: number | null;
    }>(
      `SELECT id, title, body, place, country_code, country_key,
              country_en, country_id, region, source_url, bot_category,
              author_name, created_at, origin_kind, title_en, title_id,
              body_en, body_id, place_en, place_id, publisher, story_date
         FROM posts ORDER BY created_at DESC, id DESC`,
    );
    const likeRows = await ctx.db.query<{ story_key: string; liker_key: string }>(
      "SELECT story_key, liker_key FROM likes",
    );
    const commentRows = await ctx.db.query<CommentRow>(
      "SELECT * FROM comments ORDER BY id ASC LIMIT 1000",
    );
    const likeCounts: Record<string, number> = {};
    const myLikes: string[] = [];
    for (const like of likeRows) {
      likeCounts[like.story_key] = (likeCounts[like.story_key] ?? 0) + 1;
      if (like.liker_key === who.key) myLikes.push(like.story_key);
    }
    return {
      posts: postRows.map((row) => feedPostView(row, who)),
      calendarPosts: permanentPostRows.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        place: row.place,
        countryCode: row.country_code,
        countryKey: row.country_key,
        countryEn: row.country_en,
        countryId: row.country_id,
        region: regionOf(row.region),
        sourceUrl: row.source_url,
        category: validStoryCategory(row.bot_category),
        authorName: row.author_name,
        createdAt: new Date(row.created_at).toISOString(),
        originKind: row.origin_kind === "auto" ? "auto" : "visitor",
        titleEn: row.title_en,
        titleId: row.title_id,
        bodyEn: row.body_en,
        bodyId: row.body_id,
        placeEn: row.place_en,
        placeId: row.place_id,
        publisher: row.publisher,
        storyDate: row.story_date ? new Date(row.story_date).toISOString() : null,
      })),
      likeCounts,
      myLikes,
      comments: commentRows.map((row) => ({
        id: row.id,
        storyKey: row.story_key,
        body: row.body,
        authorName: row.author_name,
        authorKind: authorKind(row.author_key, row.author_name),
        canDelete: who.isOwner || row.author_key === who.key,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      viewer: { isOwner: who.isOwner, canWrite: true, name: who.name },
    };
  },

  // Full cards for permanent posts outside the latest 200, fetched
  // by id when a search or source-country choice (or a liked/saved
  // list, or a direct story address) shows an older post. This keeps
  // every indexed permanent post openable, not only countable.
  async listFeedPosts(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        ids: zArray(zNumber().int().positive()).max(1000),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    const ids = [...new Set(args.ids)];
    if (ids.length === 0) return { posts: [] };
    const placeholders = ids.map(() => "?").join(", ");
    const rows = await ctx.db.query<PostRow>(
      `SELECT * FROM posts WHERE id IN (${placeholders}) ORDER BY created_at DESC, id DESC`,
      ids,
    );
    return { posts: rows.map((row) => feedPostView(row, who)) };
  },

  // The bottom plus button creates a permanent home-feed post. Stored
  // only in posts: a feed card, never a reel, no 24-hour expiry.
  async createPost(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(createPostSchema, raw);
    const who = await identity(ctx.config, args.token);
    const sourceUrl = validSourceUrl(args.sourceUrl);
    const checked = await checkerBot(ctx.ai, ctx.config, sourceUrl);
    await requireCreateBudget(ctx.db, "posts", who.key);
    const matched = await storeMatchedSourcePhoto(ctx, sourceUrl, args.photoMatch);
    const photoId = matched.photoId;
    try {
      const [inserted] = await ctx.db.query<{ id: number }>(
        `INSERT INTO posts (title, body, place, country_code, country_key,
           country_en, country_id, region, source_url, photo_id,
           photo_credit, bot_category, author_name, author_key, created_at,
           origin_kind, photo_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visitor', ?) RETURNING id`,
        [
          args.title, args.body, args.place, args.countryCode, args.countryKey,
          args.countryEn, args.countryId, args.region, sourceUrl, photoId,
          matched.credit, checked.storyCategory, who.name, who.key, Date.now(),
          matched.photoHash,
        ],
      );
      if (!inserted) throw new Error("Postingan gagal disimpan.");
      return { id: inserted.id };
    } catch (error) {
      if (photoId) {
        await ctx.db.run("DELETE FROM photos WHERE id = ?", [photoId]).catch(() => undefined);
      }
      throw error;
    }
  },

  async deletePost(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, id: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    const [row] = await ctx.db.query<PostRow>("SELECT * FROM posts WHERE id = ?", [
      args.id,
    ]);
    if (!row) throw new Error("Postingan tidak ditemukan.");
    if (row.author_key !== who.key) {
      throw new Error("Hanya pembuat postingan ini yang dapat menghapusnya.");
    }
    const storyKey = `post:${row.id}`;
    await ctx.db.batch([
      { sql: "DELETE FROM likes WHERE story_key = ?", params: [storyKey] },
      { sql: "DELETE FROM comments WHERE story_key = ?", params: [storyKey] },
      {
        sql: "DELETE FROM reel_legacy_comments WHERE story_key = ?",
        params: [storyKey],
      },
      { sql: "DELETE FROM posts WHERE id = ?", params: [row.id] },
      ...(row.photo_id
        ? [{ sql: "DELETE FROM photos WHERE id = ?", params: [row.photo_id] }]
        : []),
    ]);
    return { ok: true as const };
  },

  async toggleLike(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, storyKey: storyKeyField }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireStory(ctx.db, args.storyKey);
    const existing = await ctx.db.query<{ id: number; liker_key: string }>(
      "SELECT id, liker_key FROM likes WHERE story_key = ?",
      [args.storyKey],
    );
    const mine = existing.find((row) => row.liker_key === who.key);
    if (mine) {
      await ctx.db.run("DELETE FROM likes WHERE id = ?", [mine.id]);
      return { liked: false, count: existing.length - 1 };
    }
    await ctx.db.run(
      "INSERT INTO likes (story_key, liker_key, created_at) VALUES (?, ?, ?)",
      [args.storyKey, who.key, Date.now()],
    );
    return { liked: true, count: existing.length + 1 };
  },

  async addComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        storyKey: storyKeyField,
        body: zString().trim().min(1).max(500),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireStory(ctx.db, args.storyKey);
    const [inserted] = await ctx.db.query<{ id: number }>(
      `INSERT INTO comments (story_key, body, author_name, author_key, created_at)
       VALUES (?, ?, ?, ?, ?) RETURNING id`,
      [args.storyKey, args.body, who.name, who.key, Date.now()],
    );
    if (!inserted) throw new Error("Komentar gagal disimpan.");
    return { id: inserted.id };
  },

  async deleteComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, id: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    const [row] = await ctx.db.query<CommentRow>(
      "SELECT * FROM comments WHERE id = ?",
      [args.id],
    );
    if (!row) throw new Error("Komentar tidak ditemukan.");
    if (!who.isOwner && row.author_key !== who.key) {
      throw new Error("Hanya penulis komentar atau pemilik umpan yang dapat menghapusnya.");
    }
    await ctx.db.run("DELETE FROM comments WHERE id = ?", [row.id]);
    return { ok: true as const };
  },

  async listReels(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(zObject({ token: tokenField }), raw);
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    const now = Date.now();
    const allReelRows = await ctx.db.query<ReelRow>(
      "SELECT * FROM reels WHERE expires_at > ? ORDER BY id DESC LIMIT 200",
      [now],
    );
    // Hidden by the report-review bot: invisible to other
    // visitors, still listed for its creator so it can be deleted.
    const reelRows = allReelRows.filter(
      (row) => !row.hidden_at || row.author_key === who.key,
    );
    const myReportRows = await ctx.db.query<{ reel_id: number }>(
      "SELECT reel_id FROM reel_reports WHERE reporter_key = ?",
      [who.key],
    );
    const legacyRows = await ctx.db.query<{
      country_key: string;
      country_en: string;
      country_id: string;
      expires_at: number;
    }>(
      "SELECT * FROM reel_legacy_countries WHERE expires_at > ?",
      [now],
    );
    const liveIds = new Set(reelRows.map((row) => row.id));
    const likeRows = (
      await ctx.db.query<{
        reel_id: number;
        liker_key: string;
        reaction: string | null;
      }>("SELECT reel_id, liker_key, reaction FROM reel_likes")
    ).filter((row) => liveIds.has(row.reel_id));
    const commentRows = (
      await ctx.db.query<{
        id: number;
        reel_id: number;
        body: string;
        author_name: string | null;
        author_key: string;
        created_at: number;
      }>("SELECT * FROM reel_comments ORDER BY id ASC LIMIT 1000")
    ).filter((row) => liveIds.has(row.reel_id));
    const shareRows = (
      await ctx.db.query<{ reel_id: number; sharer_key: string }>(
        "SELECT reel_id, sharer_key FROM reel_shares",
      )
    ).filter((row) => liveIds.has(row.reel_id));
    const liveLegacyKeys = new Set(legacyRows.map((row) => row.country_key));
    const legacyCommentRows = (
      await ctx.db.query<{
        id: number;
        country_key: string;
        story_key: string;
        body: string;
        author_name: string | null;
        author_key: string;
        created_at: number;
      }>("SELECT * FROM reel_legacy_comments ORDER BY id ASC LIMIT 1000")
    ).filter((row) => liveLegacyKeys.has(row.country_key));

    const likeCounts: Record<string, number> = {};
    const myLikes: number[] = [];
    const reactionCounts: Record<string, Record<ReelReaction, number>> = {};
    const myReactions: Record<string, ReelReaction> = {};
    for (const like of likeRows) {
      const key = String(like.reel_id);
      likeCounts[key] = (likeCounts[key] ?? 0) + 1;
      const reaction = validReelReaction(like.reaction);
      const counts =
        reactionCounts[key] ??
        (reactionCounts[key] = emptyReelReactionCounts());
      counts[reaction] += 1;
      if (like.liker_key === who.key) {
        myLikes.push(like.reel_id);
        myReactions[key] = reaction;
      }
    }
    return {
      reels: reelRows.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        place: row.place,
        countryCode: row.country_code,
        countryKey: row.country_key,
        countryEn: row.country_en,
        countryId: row.country_id,
        region: regionOf(row.region),
        sourceUrl: row.source_url ? row.source_url : null,
        // True only when the visitor pasted a source link and the
        // checker bot + photo match passed at creation. A story with
        // no link is the visitor's own story, never verified.
        sourceChecked: Boolean(row.source_url),
        photoUrl: row.photo_id ? `/photos/${row.photo_id}` : null,
        bgColor:
          row.bg_color &&
          ["green", "blue", "yellow", "pink", "purple", "cream"].includes(
            row.bg_color,
          )
            ? row.bg_color
            : null,
        photoCredit: row.photo_credit ?? null,
        category: validStoryCategory(row.bot_category),
        authorName: row.author_name,
        authorKind: authorKind(row.author_key, row.author_name),
        canDelete: row.author_key === who.key,
        // True only on the creator's own view of a story the
        // report-review bot hid from other visitors.
        hidden: Boolean(row.hidden_at),
        createdAt: new Date(row.created_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
      })),
      legacyCountries: legacyRows.map((row) => ({
        countryKey: row.country_key,
        countryEn: row.country_en,
        countryId: row.country_id,
        expiresAt: new Date(row.expires_at).toISOString(),
      })),
      likeCounts,
      myLikes,
      reactionCounts,
      myReactions,
      shareCounts: Object.fromEntries(
        [...new Set(shareRows.map((row) => row.reel_id))].map((id) => [
          String(id),
          shareRows.filter((row) => row.reel_id === id).length,
        ]),
      ),
      myShares: shareRows
        .filter((row) => row.sharer_key === who.key)
        .map((row) => row.reel_id),
      // Story ids this visitor has already reported (one report
      // per visitor per story; other stories stay reportable).
      myReports: myReportRows.map((row) => row.reel_id),
      comments: commentRows.map((row) => ({
        id: row.id,
        reelId: row.reel_id,
        body: row.body,
        authorName: row.author_name,
        authorKind: authorKind(row.author_key, row.author_name),
        canDelete: who.isOwner || row.author_key === who.key,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      legacyComments: legacyCommentRows.map((row) => ({
        id: row.id,
        countryKey: row.country_key,
        storyKey: row.story_key,
        body: row.body,
        authorName: row.author_name,
        authorKind: authorKind(row.author_key, row.author_name),
        canDelete: who.isOwner || row.author_key === who.key,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      viewer: { isOwner: who.isOwner, canWrite: true, name: who.name },
    };
  },

  // Deletes every reel whose own 24 hours have run out. The Cron
  // Trigger does this every minute; this endpoint exists only as a
  // manual lever and stays closed unless PURGE_SECRET is set and the
  // caller presents it in the x-purge-secret header.
  async purgeExpiredReels(ctx: ActionContext, _raw: unknown) {
    if (
      !ctx.config.purgeSecret ||
      ctx.headers["x-purge-secret"] !== ctx.config.purgeSecret
    ) {
      throw new Error("Kunci pembersihan tidak benar.");
    }
    return cleanupExpiredReels(ctx.db);
  },

  // Create reel is the only reel entrance: stored only in reels, shown
  // only in its country of origin's reel list, deleted after exactly
  // 24 hours, never a home-feed card. Muiz, 26 Dec 2026: the source
  // link is optional here and only here. With a link, the checker bot
  // reads the source page, the photo must match that page, and the
  // bot writes category and credit (sourceChecked). Without a link it
  // is the visitor's own story: their own photo, category null
  // ("From you / Dari kamu"), no bot credit, source_url empty, and it
  // is never labelled verified. A filled-in link that fails any check
  // rejects visibly; it never silently becomes a no-link story.
  async createReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(createReelSchema, raw);
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    await requireCreateBudget(ctx.db, "reels", who.key);
    const hasSource = args.sourceUrl.trim().length > 0;
    // Light check before going live, both paths: a caption or chip
    // clearly not a good thing is rejected with every field intact
    // on the preview; doubtful, short, emoji-only, and chip-only
    // pass. With a link, checkerBot also judges the source page.
    await checkVisitorStoryText(
      ctx.ai,
      ctx.config,
      `${args.title} ${args.body}`,
      args.intentLabel,
    );
    const intentCategory: StoryCategory | null =
      args.intent === "helping" ||
      args.intent === "family" ||
      args.intent === "food-harvest" ||
      args.intent === "community-teamwork"
        ? "community"
        : args.intent === "nature"
          ? "environment"
          : args.intent === "animals-plants"
            ? "wildlife"
            : args.intent === "health" || args.intent === "sport"
              ? "health"
              : args.intent === "learning" || args.intent === "creativity"
                ? "innovation"
                : null;
    let sourceUrl = "";
    let photoId: string | null = null;
    let photoCredit: string | null = null;
    let storyCategory: StoryCategory | null = null;
    // A photo is optional (Muiz, 26 Dec 2026). A text-only story
    // must still carry something: a title, a description, an emoji
    // in either, or one intent chip.
    const hasPhoto = Boolean(args.photoData || args.photoMatch);
    if (
      !hasPhoto &&
      !args.title.trim() &&
      !args.body.trim() &&
      !args.intent
    ) {
      throw new Error(
        "Tulis judul, deskripsi, atau pilih satu keping dahulu.",
      );
    }
    if (hasSource) {
      sourceUrl = validSourceUrl(args.sourceUrl);
      const checked = await checkerBot(ctx.ai, ctx.config, sourceUrl);
      storyCategory = checked.storyCategory;
      if (args.photoMatch) {
        const matched = await storeMatchedSourcePhoto(ctx, sourceUrl, args.photoMatch);
        photoId = matched.photoId;
        photoCredit = matched.credit;
      } else if (args.photoData) {
        // A visitor photo with a source link must match that page;
        // it is never stored as a source photo without the match.
        throw new Error(PHOTO_NOT_FROM_SOURCE_MESSAGE);
      }
      // Text-only with a link: the source page itself was checked
      // above, there is no photo to match and no photo credit.
    } else if (args.photoData) {
      const stored = await storeVisitorPhoto(ctx, args.photoData);
      photoId = stored.photoId;
      storyCategory = intentCategory;
    } else {
      storyCategory = intentCategory;
    }
    const bgColor = photoId ? null : (args.bgColor ?? "green");
    const body = args.body || args.intentLabel;
    // No separate headline is forced in the camera-first flow: the
    // display title is the caption's first line, safely cut, or empty
    // (the client then shows "Visitor story / Cerita pengunjung").
    const title =
      args.title.trim() ||
      (body.split("\n")[0] ?? "").trim().slice(0, 110);
    const createdAt = Date.now();
    const expiresAt = createdAt + REEL_LIFETIME_MS;
    try {
      const [inserted] = await ctx.db.query<{ id: number }>(
        `INSERT INTO reels (title, body, place, country_code, country_key,
           country_en, country_id, region, source_url, photo_id,
           photo_credit, bot_category, author_name, author_key, created_at, expires_at,
           bg_color)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [
          title, body, args.place, args.countryCode, args.countryKey,
          args.countryEn, args.countryId, args.region, sourceUrl, photoId,
          photoCredit, storyCategory, who.name, who.key, createdAt, expiresAt,
          bgColor,
        ],
      );
      if (!inserted) throw new Error("Cerita gagal disimpan.");
      return {
        id: inserted.id,
        expiresAt: new Date(expiresAt).toISOString(),
        sourceChecked: hasSource,
      };
    } catch (error) {
      await ctx.db.run("DELETE FROM photos WHERE id = ?", [photoId]).catch(() => undefined);
      throw error;
    }
  },

  async deleteReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, id: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    const row = await requireLiveReel(ctx.db, args.id);
    if (row.author_key !== who.key) {
      throw new Error("Hanya pembuat cerita ini yang dapat menghapusnya.");
    }
    await deleteReelCompletely(ctx.db, row);
    return { ok: true as const };
  },

  // One active reaction per visitor per story: tapping another
  // reaction moves the count, tapping the same one again cancels
  // it. Only warm-hug, heart, and hug-support are accepted;
  // anything else is rejected by the schema before any write.
  async reactReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        reelId: zNumber().int().positive(),
        reaction: zEnum(REEL_REACTIONS),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireVisibleReel(ctx.db, args.reelId, who.key);
    const existing = await ctx.db.query<{
      id: number;
      liker_key: string;
      reaction: string | null;
    }>("SELECT id, liker_key, reaction FROM reel_likes WHERE reel_id = ?", [
      args.reelId,
    ]);
    const mine = existing.find((row) => row.liker_key === who.key);
    let myReaction: ReelReaction | null = args.reaction;
    if (mine && validReelReaction(mine.reaction) === args.reaction) {
      await ctx.db.run("DELETE FROM reel_likes WHERE id = ?", [mine.id]);
      myReaction = null;
    } else if (mine) {
      await ctx.db.run("UPDATE reel_likes SET reaction = ? WHERE id = ?", [
        args.reaction,
        mine.id,
      ]);
      mine.reaction = args.reaction;
    } else {
      await ctx.db.run(
        "INSERT INTO reel_likes (reel_id, liker_key, created_at, reaction) VALUES (?, ?, ?, ?)",
        [args.reelId, who.key, Date.now(), args.reaction],
      );
      existing.push({ id: 0, liker_key: who.key, reaction: args.reaction });
    }
    const rows =
      myReaction === null
        ? existing.filter((row) => row.liker_key !== who.key)
        : existing;
    const counts = reelReactionCounts(rows);
    return {
      myReaction,
      counts,
      count:
        counts["warm-hug"] + counts.heart + counts["hug-support"],
    };
  },

  // Kept for older clients: the old Like button is the heart
  // reaction. Liking switches any other reaction to heart;
  // tapping again while heart is active cancels it.
  async toggleReelLike(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, reelId: zNumber().int().positive() }),
      raw,
    );
    const result = await actions.reactReel(ctx, {
      token: args.token,
      reelId: args.reelId,
      reaction: "heart",
    });
    return { liked: result.myReaction === "heart", count: result.count };
  },

  // Live share count (Muiz, 26 Dec 2026): one row per visitor
  // per story, recorded only when a share choice is actually
  // started (Facebook/X/Instagram/Farcaster) or a copy succeeds;
  // opening and closing the sheet records nothing, and sharing
  // again by the same visitor never inflates the count. The
  // number means "started a share from this site", not proof a
  // post was finished in that app.
  async shareReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        reelId: zNumber().int().positive(),
        channel: zEnum(["facebook", "x", "instagram", "farcaster", "copy"]),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireVisibleReel(ctx.db, args.reelId, who.key);
    const recentShares = await ctx.db.query<{ created_at: number }>(
      "SELECT created_at FROM reel_shares WHERE sharer_key = ?",
      [who.key],
    );
    const hourAgo = Date.now() - 60 * 60 * 1000;
    if (recentShares.filter((row) => row.created_at > hourAgo).length >= 60) {
      throw new Error("Terlalu banyak bagikan dalam satu jam. Coba lagi nanti.");
    }
    await ctx.db.run(
      "INSERT OR IGNORE INTO reel_shares (reel_id, sharer_key, channel, created_at) VALUES (?, ?, ?, ?)",
      [args.reelId, who.key, args.channel, Date.now()],
    );
    const rows = await ctx.db.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM reel_shares WHERE reel_id = ?",
      [args.reelId],
    );
    return { shared: true as const, count: rows[0]?.n ?? 0 };
  },

  async addReelComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        reelId: zNumber().int().positive(),
        body: zString().trim().min(1).max(500),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireVisibleReel(ctx.db, args.reelId, who.key);
    const recentComments = await ctx.db.query<{ created_at: number }>(
      "SELECT created_at FROM reel_comments WHERE author_key = ?",
      [who.key],
    );
    const hourAgo = Date.now() - 60 * 60 * 1000;
    if (recentComments.filter((row) => row.created_at > hourAgo).length >= 20) {
      throw new Error("Terlalu banyak komentar dalam satu jam. Coba lagi nanti.");
    }
    const [inserted] = await ctx.db.query<{ id: number }>(
      `INSERT INTO reel_comments (reel_id, body, author_name, author_key, created_at)
       VALUES (?, ?, ?, ?, ?) RETURNING id`,
      [args.reelId, args.body, who.name, who.key, Date.now()],
    );
    if (!inserted) throw new Error("Komentar gagal disimpan.");
    return { id: inserted.id };
  },

  async deleteReelComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, id: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    const [row] = await ctx.db.query<{
      id: number;
      author_key: string;
    }>("SELECT id, author_key FROM reel_comments WHERE id = ?", [args.id]);
    if (!row) throw new Error("Komentar tidak ditemukan.");
    if (!who.isOwner && row.author_key !== who.key) {
      throw new Error("Hanya penulis komentar atau pemilik umpan yang dapat menghapusnya.");
    }
    await ctx.db.run("DELETE FROM reel_comments WHERE id = ?", [row.id]);
    return { ok: true as const };
  },

  // Report a 24-hour visitor story (Muiz, 26 Dec 2026): the
  // vertical three dots open "Report story". One report per
  // visitor identity per story; different stories may be reported
  // on the same day. The creator cannot report their own story.
  // The bot reviews every report and hides the story from other
  // visitors only when its content is clearly bad; clearly good
  // and doubtful stories stay visible, and the reporter is never
  // named to the creator.
  async reportReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        reelId: zNumber().int().positive(),
        reason: zEnum([
          "scam",
          "spam",
          "violence",
          "sexual",
          "hate",
          "false-info",
          "other",
        ]),
        note: zString().trim().max(500).default(""),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    const row = await requireLiveReel(ctx.db, args.reelId);
    if (row.author_key === who.key) {
      throw new Error("Kamu tidak dapat melaporkan cerita kamu sendiri.");
    }
    const [existing] = await ctx.db.query<{ id: number }>(
      "SELECT id FROM reel_reports WHERE reel_id = ? AND reporter_key = ?",
      [args.reelId, who.key],
    );
    if (existing) {
      return {
        reported: true as const,
        already: true,
        hidden: Boolean(row.hidden_at),
      };
    }
    const recentReports = await ctx.db.query<{ created_at: number }>(
      "SELECT created_at FROM reel_reports WHERE reporter_key = ?",
      [who.key],
    );
    const hourAgo = Date.now() - 60 * 60 * 1000;
    if (recentReports.filter((r) => r.created_at > hourAgo).length >= 30) {
      throw new Error("Terlalu banyak laporan dalam satu jam. Coba lagi nanti.");
    }
    const verdict = await reviewReportedStory(
      ctx.ai,
      ctx.config,
      {
        title: row.title,
        body: row.body,
        category: row.bot_category,
        sourceUrl: row.source_url ? row.source_url : null,
      },
      { reason: args.reason, note: args.note },
    );
    await ctx.db.run(
      "INSERT OR IGNORE INTO reel_reports (reel_id, reporter_key, reason, note, verdict, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [args.reelId, who.key, args.reason, args.note, verdict, Date.now()],
    );
    let hidden = Boolean(row.hidden_at);
    if (verdict === "clear_bad" && !hidden) {
      await ctx.db.run(
        "UPDATE reels SET hidden_at = ?, hidden_reason = ? WHERE id = ?",
        [Date.now(), args.reason, args.reelId],
      );
      hidden = true;
    }
    return { reported: true as const, already: false, hidden };
  },

  async addLegacyReelComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({
        token: tokenField,
        countryKey: zString().trim().min(1).max(60),
        storyKey: storyKeyField,
        body: zString().trim().min(1).max(500),
      }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireLiveLegacyReelItem(ctx.db, args.countryKey, args.storyKey);
    const [inserted] = await ctx.db.query<{ id: number }>(
      `INSERT INTO reel_legacy_comments
         (country_key, story_key, body, author_name, author_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [args.countryKey, args.storyKey, args.body, who.name, who.key, Date.now()],
    );
    if (!inserted) throw new Error("Komentar gagal disimpan.");
    return { id: inserted.id };
  },

  async deleteLegacyReelComment(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, id: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    const [row] = await ctx.db.query<{ id: number; author_key: string }>(
      "SELECT id, author_key FROM reel_legacy_comments WHERE id = ?",
      [args.id],
    );
    if (!row) throw new Error("Komentar tidak ditemukan.");
    if (!who.isOwner && row.author_key !== who.key) {
      throw new Error("Hanya penulis komentar atau pemilik umpan yang dapat menghapusnya.");
    }
    await ctx.db.run("DELETE FROM reel_legacy_comments WHERE id = ?", [row.id]);
    return { ok: true as const };
  },
};

export type ActionName = keyof typeof actions;
