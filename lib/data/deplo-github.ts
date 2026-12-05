import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { githubCache } from "../db/schema/control-plane/instance";
import {
  ANON,
  GithubLimitedError,
  githubRequest,
  RAW,
  type GithubPriority,
} from "../github/limit";

export const GH_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "deplo-control-plane",
};

export const GH_TIMEOUT_MS = 5000;

export function describeFailure(res: Response): string {
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    const minutes = Number.isFinite(reset)
      ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60_000))
      : null;
    const wait = minutes
      ? ` It resets in ${minutes} minute${minutes === 1 ? "" : "s"}.`
      : "";
    return `GitHub's hourly limit for this instance is used up.${wait}`;
  }
  return `GitHub API returned ${res.status}`;
}

const HOUR = 3_600_000;
export const CHECK_COOLDOWN_MS = 60_000;
const IMMUTABLE_MS = 7 * 24 * HOUR;
const MAX_BODY_CHARS = 512 * 1024;
const MAX_ROWS = 200;

/** How old a saved answer may be, and whose request it is. */
export interface DeploRead {
  maxAgeMs: number;
  priority: GithubPriority;
}
export const PAGE_READ: DeploRead = { maxAgeMs: HOUR, priority: "person" };
export const BACKGROUND_READ: DeploRead = {
  maxAgeMs: HOUR,
  priority: "background",
};
export const CHECK_NOW_READ: DeploRead = {
  maxAgeMs: CHECK_COOLDOWN_MS,
  priority: "person",
};

export interface DeploAnswer<T> {
  /** 200, or 404 for something GitHub does not have. */
  status: number;
  json: T | null;
  fetchedAt: string;
  /** Why GitHub was not asked or did not answer: `json` is then the copy from `fetchedAt`. */
  stale: string | null;
  limitedUntil: string | null;
}

type Row = typeof githubCache.$inferSelect;

async function savedRow(url: string): Promise<Row | null> {
  try {
    const [row] = await getDb()
      .select()
      .from(githubCache)
      .where(eq(githubCache.url, url))
      .limit(1);
    return row ?? null;
  } catch {
    return null;
  }
}

async function save(
  url: string,
  status: number,
  json: unknown,
  etag: string | null,
): Promise<void> {
  const body = JSON.stringify(json ?? null);
  if (body.length > MAX_BODY_CHARS) return;
  const now = new Date().toISOString();
  const row = { status, body, etag, fetchedAt: now, readAt: now };
  try {
    await getDb()
      .insert(githubCache)
      .values({ url, ...row })
      .onConflictDoUpdate({ target: githubCache.url, set: row });
    await getDb().execute(
      sql`delete from github_cache where url in (select url from github_cache order by read_at desc offset ${MAX_ROWS})`,
    );
  } catch {}
}

async function touch(url: string, set: Partial<Row>): Promise<void> {
  await getDb()
    .update(githubCache)
    .set(set)
    .where(eq(githubCache.url, url))
    .catch(() => {});
}

function fromRow<T>(row: Row, failure: unknown): DeploAnswer<T> {
  return {
    status: row.status,
    json: JSON.parse(row.body) as T | null,
    fetchedAt: row.fetchedAt,
    stale: failure
      ? failure instanceof Error
        ? failure.message
        : "GitHub did not answer."
      : null,
    limitedUntil: failure instanceof GithubLimitedError ? failure.until : null,
  };
}

/** Deplo's own public repository, read through a small saved copy that also answers while GitHub refuses. */
export async function readDeploGithub<T>(
  url: string,
  read: DeploRead,
  opts: { immutable?: boolean; shrink?: (json: unknown) => T } = {},
): Promise<DeploAnswer<T>> {
  const row = await savedRow(url);
  const maxAge = opts.immutable ? IMMUTABLE_MS : read.maxAgeMs;
  if (row && Date.now() - Date.parse(row.fetchedAt) < maxAge) {
    if (Date.now() - Date.parse(row.readAt) > HOUR)
      await touch(url, { readAt: new Date().toISOString() });
    return fromRow(row, null);
  }
  const api = new URL(url).hostname === "api.github.com";
  try {
    const res = await githubRequest(url, {
      bucket: api ? ANON : RAW,
      githubPriority: read.priority,
      headers: {
        ...(api ? GH_HEADERS : { "User-Agent": GH_HEADERS["User-Agent"] }),
        ...(row?.etag ? { "If-None-Match": row.etag } : {}),
      },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      cache: "no-store",
    });
    const now = new Date().toISOString();
    if (res.status === 304 && row) {
      await touch(url, { fetchedAt: now, readAt: now });
      return fromRow({ ...row, fetchedAt: now }, null);
    }
    if (!res.ok && res.status !== 404) throw new Error(describeFailure(res));
    const raw = res.ok ? ((await res.json()) as unknown) : null;
    const json = raw !== null && opts.shrink ? opts.shrink(raw) : (raw as T);
    await save(url, res.status, json, res.headers.get("etag"));
    return {
      status: res.status,
      json,
      fetchedAt: now,
      stale: null,
      limitedUntil: null,
    };
  } catch (e) {
    if (row) return fromRow(row, e);
    throw e;
  }
}

export async function sweepDeploGithub(): Promise<void> {
  try {
    await getDb().execute(
      sql`delete from github_cache where "read_at" < now() - interval '7 days'`,
    );
  } catch {}
}
