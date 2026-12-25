-- Bot-written photo credit (Muiz, 25 Dec 2026): a visitor photo must
-- come from the entered good-news source link, the bot matches it
-- against the article images on that page, and the credit shown on
-- the card is written by the bot from page evidence. Old rows keep
-- NULL and keep showing the old generic label.
-- Reversible: the new columns are nullable and unused by old code;
-- dropping photo_match_sessions and ignoring photo_credit restores
-- the previous behaviour. No existing data is rewritten.

ALTER TABLE posts ADD COLUMN photo_credit TEXT;
ALTER TABLE reels ADD COLUMN photo_credit TEXT;

-- Short-lived candidate sessions: the server extracts the article
-- images of a submitted source page once, the browser fingerprints
-- the attached photo against these candidates through the Worker's
-- proxy path, and creation names one candidate from the session.
-- The server then fetches and stores that source image itself, so
-- the displayed photo provably comes from the source page.
CREATE TABLE IF NOT EXISTS photo_match_sessions (
  id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  candidates_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS photo_match_sessions_expires_at
  ON photo_match_sessions (expires_at);
