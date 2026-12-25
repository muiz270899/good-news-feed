-- Ready queue for automatic discovery (Muiz, 26 Dec 2026): a
-- background fill examines candidates through the same gates and
-- stores passing ones as status='ready' with their full insertion
-- payload, so the spaced insertion slot no longer starts searching
-- from zero at the insertion minute. Existing candidate history is
-- kept; no row is rewritten or deleted. The Worker also checks for
-- these columns at runtime (ensureQueueColumns), so applying this
-- migration before or after deploying the Worker is equally safe.
ALTER TABLE discovery_candidates ADD COLUMN queue_payload TEXT;
ALTER TABLE discovery_candidates ADD COLUMN queue_score REAL;
ALTER TABLE discovery_candidates ADD COLUMN prepared_at INTEGER;
ALTER TABLE discovery_candidates ADD COLUMN expires_at INTEGER;
ALTER TABLE discovery_candidates ADD COLUMN story_date INTEGER;
CREATE INDEX IF NOT EXISTS discovery_candidates_ready
  ON discovery_candidates (status, queue_score DESC, prepared_at ASC);
