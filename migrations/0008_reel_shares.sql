-- Live share count on 24-hour visitor stories (Muiz, 26 Dec
-- 2026: "Tombol bagikan nya jangan lupa di hidupkan"). One row
-- per visitor per story, so the Bagikan pill counts distinct
-- visitors who started a share from this site (Facebook, X,
-- Instagram, Farcaster) or successfully copied the link; it is
-- not proof a post was finished in that app. Opening and closing
-- the share sheet without choosing records nothing. Rows are
-- deleted with the story when its 24 hours end. Stories from
-- before this table simply start with no number shown.
CREATE TABLE IF NOT EXISTS reel_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reel_id INTEGER NOT NULL,
  sharer_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS reel_shares_reel_sharer
  ON reel_shares (reel_id, sharer_key);
