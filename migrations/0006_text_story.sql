-- Text-only 24-hour visitor stories (Muiz, 26 Dec 2026): a photo is
-- optional. A story may be writing on a chosen background colour
-- instead, so reels.photo_id becomes nullable and reels.bg_color
-- stores one server-allowlisted colour name (never visitor CSS).
-- Existing photo stories keep their photo and a NULL bg_color.
-- The table is rebuilt because SQLite cannot drop a NOT NULL
-- constraint in place; every existing row and column is copied.
CREATE TABLE reels_new (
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
  photo_id TEXT,
  author_name TEXT,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  photo_credit TEXT,
  bot_category TEXT,
  bg_color TEXT
);
INSERT INTO reels_new (id, title, body, place, country_code, country_key,
  country_en, country_id, region, source_url, photo_id, author_name,
  author_key, created_at, expires_at, photo_credit, bot_category, bg_color)
SELECT id, title, body, place, country_code, country_key,
  country_en, country_id, region, source_url, photo_id, author_name,
  author_key, created_at, expires_at, photo_credit, bot_category, NULL
FROM reels;
DROP TABLE reels;
ALTER TABLE reels_new RENAME TO reels;
CREATE INDEX IF NOT EXISTS reels_expires_at ON reels (expires_at);
