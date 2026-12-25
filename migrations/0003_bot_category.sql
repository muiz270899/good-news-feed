-- Bot-decided card category (Muiz, 25 Dec 2026): the checker bot
-- decides the first card label from the entered good-news source
-- page in the same Workers AI call as the good-news verdict; the
-- region label stays automatic from the country of origin. Only
-- wildlife, environment, community, health, innovation, or rescue
-- is ever stored (validated on the server); NULL keeps the old
-- "From you / Dari kamu" label, including every old row.
-- Reversible: the new columns are nullable and unused by old code;
-- ALTER TABLE posts DROP COLUMN bot_category and the same for
-- reels restores the previous behaviour. No existing data is
-- rewritten. Repeating migrations through Wrangler is safe because
-- applied migrations are tracked.
ALTER TABLE posts ADD COLUMN bot_category TEXT;
ALTER TABLE reels ADD COLUMN bot_category TEXT;
