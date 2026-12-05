import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { githubLimits } from "../db/schema/control-plane/instance";

// Whose budget a request spends: this instance's address, one installation, one App, one person, or GitHub's file hosts.
export const ANON = "anon";
export const RAW = "raw";
export const installBucket = (installationId: string) =>
  `install:${installationId}`;
export const appBucket = (appId: string) => `app:${appId}`;
export const userBucket = (userId: string) => `user:${userId}`;

/** A person's click spends the whole budget; automatic work stops early, leaving the rest to them. */
export type GithubPriority = "person" | "background";

const ANON_RESERVE = 20;
const RESERVE_SHARE = 0.1;
const SECONDARY_WAIT_MS = 60_000;

export class GithubLimitedError extends Error {
  constructor(
    readonly until: string,
    readonly bucket: string,
  ) {
    super(limitMessage(bucket, until));
    this.name = "GithubLimitedError";
  }
}

export function limitReason(bucket: string): string {
  if (bucket === ANON)
    return "GitHub's hourly limit for this instance is used up.";
  if (bucket === RAW) return "GitHub is limiting downloads from this instance.";
  if (bucket.startsWith("user:"))
    return "GitHub's hourly limit for your GitHub account is used up.";
  return "GitHub's hourly limit for this GitHub App is used up.";
}

export function limitMessage(bucket: string, until: string): string {
  const minutes = Math.max(
    1,
    Math.ceil((Date.parse(until) - Date.now()) / 60_000),
  );
  return `${limitReason(bucket)} It resets in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

function reserveOf(bucket: string, quota: number | null): number {
  if (bucket === ANON) return ANON_RESERVE;
  return quota ? Math.floor(quota * RESERVE_SHARE) : 0;
}

const future = (iso: string | null, now: number) =>
  iso !== null && Date.parse(iso) > now;

/** Refuses without asking GitHub while a budget is used up, or, for automatic work, down to its reserve. */
export async function assertGithubOpen(
  bucket: string,
  priority: GithubPriority = "person",
): Promise<void> {
  let row: typeof githubLimits.$inferSelect | undefined;
  try {
    [row] = await getDb()
      .select()
      .from(githubLimits)
      .where(eq(githubLimits.bucket, bucket))
      .limit(1);
  } catch {
    // Fails open, like lib/security.ts: GitHub still says no when it means it.
    return;
  }
  if (!row) return;
  const now = Date.now();
  if (future(row.blockedUntil, now))
    throw new GithubLimitedError(row.blockedUntil!, bucket);
  if (row.remaining === 0 && future(row.resetAt, now))
    throw new GithubLimitedError(row.resetAt!, bucket);
  if (
    priority === "background" &&
    row.remaining !== null &&
    future(row.resetAt, now) &&
    row.remaining <= reserveOf(bucket, row.quota)
  )
    throw new GithubLimitedError(row.resetAt!, bucket);
}

const header = (res: Response, name: string): number | null => {
  const v = res.headers.get(name);
  const n = v === null || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** When GitHub's answer says to stop: its reset, its retry-after, or a minute for a limit it does not time. */
export async function limitedUntil(res: Response): Promise<string | null> {
  if (res.status !== 403 && res.status !== 429) return null;
  const retryAfter = header(res, "retry-after");
  if (retryAfter !== null)
    return new Date(Date.now() + retryAfter * 1000).toISOString();
  const reset = header(res, "x-ratelimit-reset");
  if (header(res, "x-ratelimit-remaining") === 0 && reset !== null)
    return new Date(reset * 1000).toISOString();
  if (res.status === 429)
    return new Date(Date.now() + SECONDARY_WAIT_MS).toISOString();
  // A 403 is a refusal unless GitHub says it is its secondary limit.
  const text = await res
    .clone()
    .text()
    .catch(() => "");
  return /secondary rate limit|abuse/i.test(text)
    ? new Date(Date.now() + SECONDARY_WAIT_MS).toISOString()
    : null;
}

/** Keeps what GitHub said about the budget; the error to throw when it said stop. */
export async function recordGithubAnswer(
  bucket: string,
  res: Response,
): Promise<GithubLimitedError | null> {
  const until = await limitedUntil(res);
  const remaining = header(res, "x-ratelimit-remaining");
  if (remaining === null && until === null) return null;
  const reset = header(res, "x-ratelimit-reset");
  const row = {
    quota: header(res, "x-ratelimit-limit"),
    remaining,
    resetAt: reset === null ? null : new Date(reset * 1000).toISOString(),
    blockedUntil: until,
    updatedAt: new Date().toISOString(),
  };
  try {
    await getDb()
      .insert(githubLimits)
      .values({ bucket, ...row })
      .onConflictDoUpdate({ target: githubLimits.bucket, set: row });
  } catch {}
  return until ? new GithubLimitedError(until, bucket) : null;
}

/** Every request to GitHub goes out here, so a used-up budget is refused before it is asked again. */
export async function githubRequest(
  url: string,
  init: RequestInit & { bucket: string; githubPriority?: GithubPriority },
): Promise<Response> {
  const { bucket, githubPriority, ...rest } = init;
  await assertGithubOpen(bucket, githubPriority);
  const res = await fetch(url, rest);
  const limited = await recordGithubAnswer(bucket, res);
  if (limited) {
    await res.body?.cancel().catch(() => {});
    throw limited;
  }
  return res;
}

/** The next moment a budget lets a person's request through, or null when it is open now. */
export async function githubOpensAt(bucket: string): Promise<string | null> {
  try {
    await assertGithubOpen(bucket);
    return null;
  } catch (e) {
    if (e instanceof GithubLimitedError) return e.until;
    throw e;
  }
}

export async function sweepGithubLimits(): Promise<void> {
  try {
    await getDb().execute(
      sql`delete from github_limits where "updated_at" < now() - interval '1 day' and ("blocked_until" is null or "blocked_until" < now())`,
    );
  } catch {}
}
