-- Automatic discovery (Muiz, 25 Dec 2026): the bot finds fresh good
-- news itself and inserts at most ten unique permanent feed posts per
-- Asia/Jakarta day, one at a time with a gap between posts. Existing
-- visitor rows keep origin_kind='visitor'. No existing data is
-- rewritten or deleted. Unique partial indexes make a repeated or
-- concurrent discovery attempt unable to create a second auto card
-- for the same normalised source, event fingerprint, or photo hash.
ALTER TABLE posts ADD COLUMN origin_kind TEXT NOT NULL DEFAULT 'visitor';
ALTER TABLE posts ADD COLUMN title_en TEXT;
ALTER TABLE posts ADD COLUMN title_id TEXT;
ALTER TABLE posts ADD COLUMN body_en TEXT;
ALTER TABLE posts ADD COLUMN body_id TEXT;
ALTER TABLE posts ADD COLUMN place_en TEXT;
ALTER TABLE posts ADD COLUMN place_id TEXT;
ALTER TABLE posts ADD COLUMN publisher TEXT;
ALTER TABLE posts ADD COLUMN story_date INTEGER;
ALTER TABLE posts ADD COLUMN discovered_day TEXT;
ALTER TABLE posts ADD COLUMN normalized_source_url TEXT;
ALTER TABLE posts ADD COLUMN event_fingerprint TEXT;
ALTER TABLE posts ADD COLUMN photo_hash TEXT;
ALTER TABLE posts ADD COLUMN photo_url_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS posts_auto_source_unique
  ON posts (normalized_source_url)
  WHERE origin_kind = 'auto' AND normalized_source_url IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS posts_auto_event_unique
  ON posts (event_fingerprint)
  WHERE origin_kind = 'auto' AND event_fingerprint IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS posts_auto_photo_unique
  ON posts (photo_hash)
  WHERE origin_kind = 'auto' AND photo_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS posts_auto_day
  ON posts (origin_kind, discovered_day);

-- Every candidate the bot has seen, accepted or rejected, so a later
-- attempt does not process or insert the same candidate again.
CREATE TABLE IF NOT EXISTS discovery_candidates (
  normalized_url TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  feed_id TEXT NOT NULL,
  publisher TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  event_fingerprint TEXT,
  photo_hash TEXT,
  post_id INTEGER,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS discovery_candidates_status
  ON discovery_candidates (status, last_seen_at);

-- One audit row per discovery attempt. No secrets are stored here.
CREATE TABLE IF NOT EXISTS discovery_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  day TEXT NOT NULL,
  trigger_kind TEXT NOT NULL,
  feeds_checked INTEGER NOT NULL DEFAULT 0,
  candidates_found INTEGER NOT NULL DEFAULT 0,
  candidates_examined INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  rejected_duplicate INTEGER NOT NULL DEFAULT 0,
  accepted INTEGER NOT NULL DEFAULT 0,
  accepted_today INTEGER NOT NULL DEFAULT 0,
  max_insert INTEGER NOT NULL DEFAULT 1,
  next_at INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS discovery_runs_day
  ON discovery_runs (day, started_at);
