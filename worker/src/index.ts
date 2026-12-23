// Good News Feed on Cloudflare: one Worker, one public address.
//
// - Static Assets serves the built client (the latest Good News Feed
//   look, 22 verified stories with their photos).
// - This Worker runs first only for /api/* and /photos/*
//   (run_worker_first in wrangler.jsonc). Dynamic answers and visitor
//   photos always carry Cache-Control: no-store, so a creation or a
//   creator's deletion is what every other visitor reads next.
// - Everything visitor-made lives in the one D1 database (DB binding):
//   permanent feed posts, 24-hour reels, likes, comments, and
//   compressed visitor photos as BLOB rows. No R2, no second copy.
// - The Cron Trigger fires every minute and deletes expired reels and
//   legacy reel lists completely (photo, likes, comments included).
// - The checker bot reads only the submitted source link and asks
//   Workers AI (AI binding); any failure rejects the post visibly.

import { actions, cleanupExpiredReels, type ActionName } from "./actions";
import { checkerConfigured, type AiRunner } from "./checker";
import { d1Db, ensureSeeded } from "./db";
import { loadConfig, type Env } from "./env";

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; "),
};

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
      // Dynamic data is never cached: the shared D1 state is the truth.
      "cache-control": "no-store",
    },
  });
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  // A compressed photo is at most ~2M base64 characters; cap the whole
  // request a little above that.
  if (text.length > 3_000_000) throw new Error("Permintaan terlalu besar.");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("Isi permintaan tidak benar.");
  }
}

// Basic per-address brake on creation attempts, because each attempt
// asks Workers AI. Best-effort per isolate; the per-author limit in
// actions.ts (counted in D1) still applies on top of this.
const createAttempts = new Map<string, number[]>();
function createRateLimited(ip: string, limitPerHour: number): boolean {
  const now = Date.now();
  const hourAgo = now - 60 * 60 * 1000;
  const recent = (createAttempts.get(ip) ?? []).filter((t) => t > hourAgo);
  recent.push(now);
  createAttempts.set(ip, recent);
  if (createAttempts.size > 10_000) {
    for (const [key, times] of createAttempts) {
      if (times.every((t) => t <= hourAgo)) createAttempts.delete(key);
    }
  }
  return recent.length > limitPerHour;
}

async function servePhoto(env: Env, photoId: string): Promise<Response> {
  const db = d1Db(env.DB);
  const [row] = await db.query<{
    mime_type: string;
    // D1 returns BLOB columns as a plain array of byte numbers, not as
    // an ArrayBuffer. Passing that array straight to Response would
    // stringify it ("255,216,255,..."), producing a corrupt image
    // that the card then replaces with the mosaic fallback.
    bytes: number[] | Uint8Array | ArrayBuffer;
  }>("SELECT mime_type, bytes FROM photos WHERE id = ?", [photoId]);
  if (!row) return jsonResponse(404, { error: "Foto tidak ditemukan." });
  const bytes =
    row.bytes instanceof Uint8Array
      ? row.bytes
      : new Uint8Array(row.bytes as ArrayBuffer | number[]);
  return new Response(bytes, {
    headers: {
      ...SECURITY_HEADERS,
      "content-type": row.mime_type,
      // Never cached: once the creator deletes the post or the reel
      // expires, the photo is gone for every visitor immediately.
      "cache-control": "no-store",
    },
  });
}

export interface WorkerOverrides {
  /** Test seam: replace the Workers AI binding with a local stub. */
  ai?: AiRunner;
}

export function createWorker(overrides: WorkerOverrides = {}) {
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const pathname = url.pathname;
      const config = loadConfig(env);
      const ai = overrides.ai ?? (env.AI as unknown as AiRunner | undefined);
      try {
        if (
          pathname === "/api/health" &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          return jsonResponse(200, {
            ok: true,
            database: "d1",
            checkerConfigured: checkerConfigured(ai, config),
            time: new Date().toISOString(),
          });
        }

        if (pathname.startsWith("/api/") && request.method === "POST") {
          const name = pathname.slice("/api/".length) as ActionName;
          const handler = actions[name];
          if (!handler) {
            return jsonResponse(404, { error: "Permintaan tidak dikenal." });
          }
          if (
            (name === "createPost" || name === "createReel") &&
            createRateLimited(
              request.headers.get("cf-connecting-ip") ?? "unknown",
              config.createRateLimitPerHour,
            )
          ) {
            return jsonResponse(429, {
              error: "Terlalu banyak percobaan membuat postingan. Coba lagi nanti.",
            });
          }
          const db = d1Db(env.DB);
          await ensureSeeded(db, config);
          const args = await readBody(request);
          const headers: Record<string, string | undefined> = {};
          request.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const result = await handler({ db, config, ai, headers }, args);
          return jsonResponse(200, result);
        }

        if (
          pathname.startsWith("/photos/") &&
          (request.method === "GET" || request.method === "HEAD")
        ) {
          return await servePhoto(
            env,
            decodeURIComponent(pathname.slice("/photos/".length)),
          );
        }

        if (pathname.startsWith("/api/") || pathname.startsWith("/photos/")) {
          return jsonResponse(405, {
            error: "Cara permintaan tidak didukung.",
          });
        }

        // Everything else is the static site. In production Static
        // Assets answers before the Worker for these paths; this
        // fallback keeps the same behaviour in local tests.
        if (env.ASSETS) return await env.ASSETS.fetch(request);
        return jsonResponse(404, { error: "Tidak ditemukan." });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Server mengalami gangguan.";
        // Known visitor-facing messages are Indonesian sentences;
        // anything else is logged for the owner and answered generically.
        const known = /[.!]$/.test(message) && !message.includes("\n");
        if (!known) console.error("request failed:", error);
        return jsonResponse(known ? 400 : 500, {
          error: known ? message : "Server mengalami gangguan. Coba lagi nanti.",
        });
      }
    },

    // Cron Trigger, every minute: expired reels and legacy reel lists
    // are deleted completely even if nobody opens the page.
    async scheduled(
      _event: ScheduledController,
      env: Env,
      ctx: ExecutionContext,
    ): Promise<void> {
      const config = loadConfig(env);
      const db = d1Db(env.DB);
      ctx.waitUntil(
        (async () => {
          await ensureSeeded(db, config);
          const result = await cleanupExpiredReels(db);
          if (result.deletedReels > 0 || result.deletedLegacyLists > 0) {
            console.log(
              `cron purge: ${result.deletedReels} reels, ${result.deletedLegacyLists} legacy lists deleted`,
            );
          }
        })(),
      );
    },
  };
}

export default createWorker();
