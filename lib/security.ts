import "server-only";

import { and, eq, gt, gte, inArray, sql } from "drizzle-orm";

import { getDb } from "./db/client";
import { rateLimits } from "./db/schema/control-plane/instance";
import { sha256Hex } from "./crypto";
import { userError, type UserError } from "./i18n/user-error";

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

// Keys carry caller-written text: a long one breaks the index and a NUL breaks the text type,
// and either throw would reach the fail-open below. Hashed, both still count.
const MAX_KEY_LENGTH = 200;

function storedKey(key: string): string {
  return key.length > MAX_KEY_LENGTH || key.includes("\0")
    ? `sha256:${sha256Hex(key)}`
    : key;
}

export async function rateLimit(
  rawKey: string,
  opts: { limit: number; windowMs: number },
): Promise<RateLimitResult> {
  const key = storedKey(rawKey);
  const windowSec = Math.max(1, Math.ceil(opts.windowMs / 1000));
  try {
    const result: unknown = await getDb().execute(sql`
      insert into rate_limits ("key", "count", "reset_at")
      values (${key}, 1, now() + make_interval(secs => ${windowSec}))
      on conflict ("key") do update set
        "count" = case
          when rate_limits."reset_at" <= now() then 1
          else rate_limits."count" + 1
        end,
        "reset_at" = case
          when rate_limits."reset_at" <= now()
            then now() + make_interval(secs => ${windowSec})
          else rate_limits."reset_at"
        end
      returning
        "count",
        greatest(0, ceil(extract(epoch from ("reset_at" - now()))))::int as retry_after
    `);

    // drizzle's execute returns the DRIVER's shape: node-postgres { rows }, pglite the array itself.
    const rows = (
      Array.isArray(result)
        ? result
        : ((result as { rows?: unknown[] })?.rows ?? [])
    ) as {
      count: number | string;
      retry_after: number | string;
    }[];
    const row = rows[0];
    if (!row) return { ok: true, remaining: opts.limit - 1, retryAfterSec: 0 };

    const count = Number(row.count);
    const retryAfterSec = Number(row.retry_after);
    if (count > opts.limit) return { ok: false, remaining: 0, retryAfterSec };
    return { ok: true, remaining: opts.limit - count, retryAfterSec: 0 };
  } catch {
    // Fails open: a limiter that locks everyone out on a database blip is worse than one that stops counting.
    return { ok: true, remaining: opts.limit - 1, retryAfterSec: 0 };
  }
}

/** Seconds until `rateLimit` lets this key through again, counting nothing; 0 while it still does. */
export async function rateLimitSpent(
  rawKey: string,
  limit: number,
): Promise<number> {
  try {
    const [row] = await getDb()
      .select({
        left: sql<number>`greatest(1, ceil(extract(epoch from (${rateLimits.resetAt} - now()))))::int`,
      })
      .from(rateLimits)
      .where(
        and(
          eq(rateLimits.key, storedKey(rawKey)),
          gte(rateLimits.count, limit),
          gt(rateLimits.resetAt, sql`now()`),
        ),
      );
    return row?.left ?? 0;
  } catch {
    return 0;
  }
}

// errorCode() reads RATE_LIMITED off the English: it starts "Too many attempts".
export function tooManyAttempts(retryAfterSec: number): UserError {
  return userError("auth.tooManyAttempts.seconds", { seconds: retryAfterSec });
}

// Per account: 8 a minute, and once the bursts repeat, the hour's allowance runs out too (audit SEC-12).
export const loginAccountLimits = (email: string) => [
  { key: `login:email:${email}`, limit: 8, windowMs: 60_000 },
  { key: `login:email-hour:${email}`, limit: 32, windowMs: 60 * 60_000 },
];

/** A successful sign-in clears the account's buckets, so the owner is never held back by a guesser's count. */
export async function clearLoginLimits(email: string): Promise<void> {
  await clearRateLimits(loginAccountLimits(email).map((l) => l.key));
}

export async function clearRateLimits(rawKeys: string[]): Promise<void> {
  try {
    await getDb()
      .delete(rateLimits)
      .where(inArray(rateLimits.key, rawKeys.map(storedKey)));
  } catch {}
}

/** Gives back one attempt: a right code is no guess, and an office shares one address. */
export async function refundRateLimit(rawKey: string): Promise<void> {
  try {
    await getDb()
      .update(rateLimits)
      .set({ count: sql`greatest(0, ${rateLimits.count} - 1)` })
      .where(eq(rateLimits.key, storedKey(rawKey)));
  } catch {}
}

export async function sweepRateLimits(): Promise<void> {
  try {
    await getDb().execute(
      sql`delete from rate_limits where "reset_at" <= now()`,
    );
  } catch {}
}
