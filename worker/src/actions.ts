// Shared Good News Feed actions for the Cloudflare Worker.
//
// The 26 verified stories ship with the client. Everything a visitor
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
import { checkerBot, type AiRunner } from "./checker";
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
      "Bot pemeriksa menolak postingan ini karena tautan sumbernya kosong. Bot hanya membaca tautan sumbernya, jadi isi tautan sumber kabar baik lalu coba lagi.",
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
  author_name: string | null;
  author_key: string;
  created_at: number;
}

interface ReelRow extends Omit<PostRow, "source_url" | "photo_id"> {
  source_url: string;
  photo_id: string;
  expires_at: number;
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
    if (id < 1 || id > 26) throw new Error("Cerita tidak ditemukan.");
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
      sql: "DELETE FROM reel_likes WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
      params: [now],
    },
    {
      sql: "DELETE FROM reel_comments WHERE reel_id IN (SELECT id FROM reels WHERE expires_at <= ?)",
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
    deletedReels: changes[3] ?? 0,
    deletedLegacyLists: changes[5] ?? 0,
    failedReels: 0,
  };
}

async function deleteReelCompletely(
  db: Db,
  reel: { id: number; photo_id: string },
): Promise<void> {
  await db.batch([
    { sql: "DELETE FROM reel_likes WHERE reel_id = ?", params: [reel.id] },
    { sql: "DELETE FROM reel_comments WHERE reel_id = ?", params: [reel.id] },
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

function decodeBase64(dataBase64: string): Uint8Array {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function storeRequiredPhoto(
  db: Db,
  photo: { dataBase64: string; mimeType: string },
): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(photo.mimeType)) {
    throw new Error("Foto harus berupa gambar JPG, PNG, atau WebP.");
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(photo.dataBase64);
  } catch {
    throw new Error("Foto harus berupa gambar JPG, PNG, atau WebP.");
  }
  if (bytes.length === 0) throw new Error("Foto harus berupa gambar JPG, PNG, atau WebP.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error("Foto terlalu besar.");
  const photoId = crypto.randomUUID();
  await db.run(
    "INSERT INTO photos (id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?)",
    [photoId, photo.mimeType, bytes, Date.now()],
  );
  return photoId;
}

const createContentSchema = zObject({
  token: tokenField,
  title: zString().trim().min(1).max(110),
  body: zString().trim().min(1).max(320),
  place: zString().trim().min(1).max(60),
  countryCode: zString().regex(/^[A-Z]{2}$/),
  countryKey: zString().trim().min(1).max(60),
  countryEn: zString().trim().min(1).max(80),
  countryId: zString().trim().min(1).max(80),
  region: zEnum(["id", "sea", "world"]),
  sourceUrl: zString().trim().max(500).default(""),
  photo: zObject({
    dataBase64: zString().min(1).max(2_100_000),
    mimeType: zString().max(40),
  }),
});

function parseArgs<T>(schema: ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".") || "isian";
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
    authorName: row.author_name,
    authorKind: authorKind(row.author_key, row.author_name),
    canDelete: row.author_key === who.key,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export const actions = {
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
      author_name: string | null;
      created_at: number;
    }>(
      `SELECT id, title, body, place, country_code, country_key,
              country_en, country_id, region, source_url, author_name, created_at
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
        authorName: row.author_name,
        createdAt: new Date(row.created_at).toISOString(),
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
    const args = parseArgs(createContentSchema, raw);
    const who = await identity(ctx.config, args.token);
    const sourceUrl = validSourceUrl(args.sourceUrl);
    await checkerBot(ctx.ai, ctx.config, sourceUrl);
    await requireCreateBudget(ctx.db, "posts", who.key);
    const photoId = await storeRequiredPhoto(ctx.db, args.photo);
    try {
      const [inserted] = await ctx.db.query<{ id: number }>(
        `INSERT INTO posts (title, body, place, country_code, country_key,
           country_en, country_id, region, source_url, photo_id,
           author_name, author_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [
          args.title, args.body, args.place, args.countryCode, args.countryKey,
          args.countryEn, args.countryId, args.region, sourceUrl, photoId,
          who.name, who.key, Date.now(),
        ],
      );
      if (!inserted) throw new Error("Postingan gagal disimpan.");
      return { id: inserted.id };
    } catch (error) {
      await ctx.db.run("DELETE FROM photos WHERE id = ?", [photoId]).catch(() => undefined);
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
    const reelRows = await ctx.db.query<ReelRow>(
      "SELECT * FROM reels WHERE expires_at > ? ORDER BY id DESC LIMIT 200",
      [now],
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
      await ctx.db.query<{ reel_id: number; liker_key: string }>(
        "SELECT reel_id, liker_key FROM reel_likes",
      )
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
    for (const like of likeRows) {
      const key = String(like.reel_id);
      likeCounts[key] = (likeCounts[key] ?? 0) + 1;
      if (like.liker_key === who.key) myLikes.push(like.reel_id);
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
        sourceUrl: row.source_url,
        photoUrl: `/photos/${row.photo_id}`,
        authorName: row.author_name,
        authorKind: authorKind(row.author_key, row.author_name),
        canDelete: row.author_key === who.key,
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
  // 24 hours, never a home-feed card.
  async createReel(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(createContentSchema, raw);
    const who = await identity(ctx.config, args.token);
    await cleanupExpiredReels(ctx.db);
    const sourceUrl = validSourceUrl(args.sourceUrl);
    await checkerBot(ctx.ai, ctx.config, sourceUrl);
    await requireCreateBudget(ctx.db, "reels", who.key);
    const photoId = await storeRequiredPhoto(ctx.db, args.photo);
    const createdAt = Date.now();
    const expiresAt = createdAt + REEL_LIFETIME_MS;
    try {
      const [inserted] = await ctx.db.query<{ id: number }>(
        `INSERT INTO reels (title, body, place, country_code, country_key,
           country_en, country_id, region, source_url, photo_id,
           author_name, author_key, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [
          args.title, args.body, args.place, args.countryCode, args.countryKey,
          args.countryEn, args.countryId, args.region, sourceUrl, photoId,
          who.name, who.key, createdAt, expiresAt,
        ],
      );
      if (!inserted) throw new Error("Cerita gagal disimpan.");
      return { id: inserted.id, expiresAt: new Date(expiresAt).toISOString() };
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

  async toggleReelLike(ctx: ActionContext, raw: unknown) {
    const args = parseArgs(
      zObject({ token: tokenField, reelId: zNumber().int().positive() }),
      raw,
    );
    const who = await identity(ctx.config, args.token);
    await requireLiveReel(ctx.db, args.reelId);
    const existing = await ctx.db.query<{ id: number; liker_key: string }>(
      "SELECT id, liker_key FROM reel_likes WHERE reel_id = ?",
      [args.reelId],
    );
    const mine = existing.find((row) => row.liker_key === who.key);
    if (mine) {
      await ctx.db.run("DELETE FROM reel_likes WHERE id = ?", [mine.id]);
      return { liked: false, count: existing.length - 1 };
    }
    await ctx.db.run(
      "INSERT INTO reel_likes (reel_id, liker_key, created_at) VALUES (?, ?, ?)",
      [args.reelId, who.key, Date.now()],
    );
    return { liked: true, count: existing.length + 1 };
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
    await requireLiveReel(ctx.db, args.reelId);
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
