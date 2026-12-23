DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE posts (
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
  photo_blob_key TEXT,
  author_name TEXT,
  author_key TEXT NOT NULL,
  author_muse_id TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_key TEXT NOT NULL,
  liker_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX likes_story_liker ON likes (story_key, liker_key);
--> statement-breakpoint
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_key TEXT NOT NULL,
  body TEXT NOT NULL,
  author_name TEXT,
  author_key TEXT NOT NULL,
  author_muse_id TEXT,
  created_at INTEGER NOT NULL
);
