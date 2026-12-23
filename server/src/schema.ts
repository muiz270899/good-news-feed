import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Visitor posts: shared by every visitor of this Space. The photo bytes live
// in blob storage; only the blob key is kept here. authorKey is a hash of the
// poster's per-browser capability token (or verified viewer identity), used
// only to let the author delete their own post.
export const posts = sqliteTable("posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  place: text("place").notNull().default(""),
  countryCode: text("country_code").notNull(),
  countryKey: text("country_key").notNull(),
  countryEn: text("country_en").notNull(),
  countryId: text("country_id").notNull(),
  region: text("region", { enum: ["id", "sea", "world"] }).notNull(),
  sourceUrl: text("source_url"),
  photoBlobKey: text("photo_blob_key"),
  authorName: text("author_name"),
  authorKey: text("author_key").notNull(),
  authorMuseId: text("author_muse_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Shared likes. storyKey is "curated:<id>" for the 22 verified stories and
// "post:<id>" for visitor posts.
export const likes = sqliteTable(
  "likes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    storyKey: text("story_key").notNull(),
    likerKey: text("liker_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [uniqueIndex("likes_story_liker").on(table.storyKey, table.likerKey)],
);

// Shared comments, visible to every visitor.
export const comments = sqliteTable("comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storyKey: text("story_key").notNull(),
  body: text("body").notNull(),
  authorName: text("author_name"),
  authorKey: text("author_key").notNull(),
  authorMuseId: text("author_muse_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
