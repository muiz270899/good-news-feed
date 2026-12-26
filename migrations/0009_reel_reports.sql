-- Report button on 24-hour visitor stories only (Muiz, 26 Dec 2026:
-- the vertical three dots at the top right open "Report story").
-- One row per visitor identity per story: the same visitor cannot
-- report the same story twice, but may report different stories on
-- the same day. Every report is reviewed by the checker bot; the
-- story is hidden from other visitors only when its content is
-- clearly bad (reels.hidden_at). A clearly good or doubtful story
-- stays visible, so the report count alone never punishes a story.
-- Reports are deleted together with the story when its 24 hours
-- end, exactly like reactions, comments, and shares. Permanent
-- feed stories are untouched by this migration.
CREATE TABLE IF NOT EXISTS reel_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reel_id INTEGER NOT NULL,
  reporter_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT 'unsure',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS reel_reports_reel_reporter
  ON reel_reports (reel_id, reporter_key);
ALTER TABLE reels ADD COLUMN hidden_at INTEGER;
ALTER TABLE reels ADD COLUMN hidden_reason TEXT;
