-- Good News Feed: one shared D1 database for every visitor.
-- Permanent home-feed posts, 24-hour visitor reels, likes, comments,
-- and compressed visitor photos (BLOB rows, kept well under D1's
-- 2,000,000-byte row limit by the client compressor and the Worker).
-- Timestamps are epoch milliseconds.

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Visitor photos live in the same shared database, so a photo is
-- visible to every visitor and deleted together with its post/reel.
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL,
  country_key TEXT NOT NULL,
  country_en TEXT NOT NULL,
  country_id TEXT NOT NULL,
  region TEXT NOT NULL,
  source_url TEXT,
  photo_id TEXT,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_key TEXT NOT NULL,
  liker_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS likes_story_liker
  ON likes (story_key, liker_key);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_key TEXT NOT NULL,
  body TEXT NOT NULL,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Visitor reels are separate from feed posts. Each lives exactly
-- 24 hours from creation, then row, photo, likes, and comments are
-- deleted completely. Nothing here feeds feed/country/hero counts.
CREATE TABLE IF NOT EXISTS reels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL,
  country_key TEXT NOT NULL,
  country_en TEXT NOT NULL,
  country_id TEXT NOT NULL,
  region TEXT NOT NULL,
  source_url TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reels_expires_at ON reels (expires_at);

CREATE TABLE IF NOT EXISTS reel_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reel_id INTEGER NOT NULL,
  liker_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS reel_likes_reel_liker
  ON reel_likes (reel_id, liker_key);

CREATE TABLE IF NOT EXISTS reel_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reel_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- The pre-existing Indonesia and Bhutan reel lists, seeded once by the
-- Worker on a brand-new database with their own 24-hour countdown.
CREATE TABLE IF NOT EXISTS reel_legacy_countries (
  country_key TEXT PRIMARY KEY,
  country_en TEXT NOT NULL,
  country_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reel_legacy_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country_key TEXT NOT NULL,
  story_key TEXT NOT NULL,
  body TEXT NOT NULL,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
