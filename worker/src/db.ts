// The one shared D1 database is the single source of truth for every
// visitor: permanent feed posts, 24-hour reels, likes, comments, and
// compressed visitor photos (BLOB rows) all live here. Creating or
// deleting from the one public address is exactly what every other
// visitor reads next — there is no per-visitor copy.
//
// Schema lives in migrations/ and is applied with Wrangler
// (`wrangler d1 migrations apply good-news-feed --remote`). The only
// runtime seeding is the pre-existing Indonesia/Bhutan reel lists,
// seeded exactly once on a brand-new database (see ensureSeeded).

import type { Config } from "./env";

export type DbParam = string | number | null | ArrayBuffer | Uint8Array;

export interface Statement {
  sql: string;
  params?: DbParam[];
}

export interface Db {
  query<T>(sql: string, params?: DbParam[]): Promise<T[]>;
  /** Runs one statement; resolves to the number of rows changed. */
  run(sql: string, params?: DbParam[]): Promise<number>;
  /** Runs statements atomically (D1 batch); resolves to rows changed. */
  batch(statements: Statement[]): Promise<number[]>;
}

function bindValue(value: DbParam): string | number | null | ArrayBuffer {
  if (value instanceof Uint8Array) {
    return value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    ) as ArrayBuffer;
  }
  return value;
}

export function d1Db(d1: D1Database): Db {
  const prepare = (sql: string, params: DbParam[] = []) =>
    d1.prepare(sql).bind(...params.map(bindValue));
  return {
    async query<T>(sql: string, params: DbParam[] = []): Promise<T[]> {
      const result = await prepare(sql, params).all<T>();
      return result.results;
    },
    async run(sql: string, params: DbParam[] = []): Promise<number> {
      const result = await prepare(sql, params).run();
      return result.meta.changes ?? 0;
    },
    async batch(statements: Statement[]): Promise<number[]> {
      if (statements.length === 0) return [];
      const results = await d1.batch(
        statements.map((s) => prepare(s.sql, s.params ?? [])),
      );
      return results.map((r) => r.meta.changes ?? 0);
    },
  };
}

const REEL_LIFETIME_MS = 24 * 60 * 60 * 1000;

// Seeding is checked once per Worker isolate; the app_meta row makes it
// exactly-once across isolates and deploys. After the legacy lists
// expire they are never resurrected. Set SEED_LEGACY_REELS=false on a
// fresh database if those lists have already ended, or set
// LEGACY_REELS_EXPIRES_AT to their original end time to keep the exact
// original countdown.
let seededCheck: Promise<void> | null = null;

export function ensureSeeded(db: Db, config: Config): Promise<void> {
  seededCheck ??= (async () => {
    const seeded = await db.query<{ value: string }>(
      "SELECT value FROM app_meta WHERE key = ?",
      ["legacy_reels_seeded"],
    );
    if (seeded.length > 0) return;
    const statements: Statement[] = [];
    if (config.seedLegacyReels) {
      const expiresAt =
        config.legacyReelsExpiresAt?.getTime() ?? Date.now() + REEL_LIFETIME_MS;
      if (expiresAt > Date.now()) {
        statements.push(
          {
            sql: "INSERT OR IGNORE INTO reel_legacy_countries (country_key, country_en, country_id, expires_at) VALUES (?, ?, ?, ?)",
            params: ["indonesia", "Indonesia", "Indonesia", expiresAt],
          },
          {
            sql: "INSERT OR IGNORE INTO reel_legacy_countries (country_key, country_en, country_id, expires_at) VALUES (?, ?, ?, ?)",
            params: ["bhutan", "Bhutan", "Bhutan", expiresAt],
          },
        );
      }
    }
    statements.push({
      sql: "INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, ?)",
      params: ["legacy_reels_seeded", new Date().toISOString()],
    });
    await db.batch(statements);
  })().catch((error: unknown) => {
    // Do not cache a failure for the life of the isolate.
    seededCheck = null;
    throw error;
  });
  return seededCheck;
}
