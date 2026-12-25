// Cloudflare bindings and settings for the Good News Feed Worker.
//
// One Worker serves the static site, the JSON API, visitor photos, and
// the once-a-minute Cron Trigger. Everything visitor-made lives in the
// one D1 database bound as DB, so every visitor of the single public
// address reads the same data and a creator's deletion removes the item
// for everyone. The checker bot uses the Workers AI binding (AI); no
// external model key is needed and no R2 bucket is used.

export interface Env {
  /** The one shared D1 database (feed, reels, likes, comments, photos). */
  DB: D1Database;
  /** Workers AI, used only by the source-link checker bot. */
  AI: Ai;
  /** Static Assets (the built client in dist/client). */
  ASSETS: Fetcher;

  // Plain settings from wrangler.jsonc "vars".
  /** Workers AI text model the checker bot asks for its verdict. */
  CHECKER_MODEL?: string;
  /** "false" stops the pre-existing Indonesia/Bhutan reel lists seeding. */
  SEED_LEGACY_REELS?: string;
  /** ISO date-time: original end of the legacy reel lists, if known. */
  LEGACY_REELS_EXPIRES_AT?: string;
  /** Creation attempts allowed per address per hour (checker brake). */
  CREATE_RATE_LIMIT_PER_HOUR?: string;
  /**
   * Local-testing only: allow source links on private/local addresses so
   * the local test can use a stub page. Must stay "false" in production.
   */
  CHECKER_ALLOW_PRIVATE_SOURCE_HOSTS?: string;
  /** "true" enables the automatic discovery bot (Muiz, 25 Dec 2026). */
  AUTO_DISCOVERY_ENABLED?: string;

  // Secrets, set with `wrangler secret put` (never in wrangler.jsonc).
  /** Secret token that recognises the feed owner. 32–128 characters. */
  OWNER_TOKEN?: string;
  /** Display name shown for the feed owner. */
  OWNER_NAME?: string;
  /** Optional shared secret for the manual purge endpoint. */
  PURGE_SECRET?: string;
}

export interface Config {
  ownerToken: string | null;
  ownerName: string | null;
  checkerModel: string | null;
  checkerAllowPrivateSourceHosts: boolean;
  purgeSecret: string | null;
  seedLegacyReels: boolean;
  legacyReelsExpiresAt: Date | null;
  createRateLimitPerHour: number;
  autoDiscoveryEnabled: boolean;
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function loadConfig(env: Env): Config {
  const ownerToken = clean(env.OWNER_TOKEN);
  const legacyRaw = clean(env.LEGACY_REELS_EXPIRES_AT);
  const legacyDate = legacyRaw ? new Date(legacyRaw) : null;
  return {
    // A malformed owner token simply never matches; it must not take the
    // whole feed down for every visitor.
    ownerToken:
      ownerToken && ownerToken.length >= 32 && ownerToken.length <= 128
        ? ownerToken
        : null,
    ownerName: clean(env.OWNER_NAME),
    checkerModel: clean(env.CHECKER_MODEL),
    checkerAllowPrivateSourceHosts:
      env.CHECKER_ALLOW_PRIVATE_SOURCE_HOSTS === "true",
    purgeSecret: clean(env.PURGE_SECRET),
    seedLegacyReels: env.SEED_LEGACY_REELS !== "false",
    legacyReelsExpiresAt:
      legacyDate && !Number.isNaN(legacyDate.getTime()) ? legacyDate : null,
    autoDiscoveryEnabled: env.AUTO_DISCOVERY_ENABLED === "true",
    createRateLimitPerHour: Math.max(
      1,
      Number(env.CREATE_RATE_LIMIT_PER_HOUR ?? "30") || 30,
    ),
  };
}
