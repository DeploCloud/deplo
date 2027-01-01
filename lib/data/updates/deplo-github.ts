import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { githubCache } from "../../db/schema/control-plane/instance";
import {
  ANON,
  GithubLimitedError,
  githubRequest,
  RAW,
  type GithubPriority,
} from "../../github/limit";
import { userError, type UserError } from "../../i18n/user-error";

export const GH_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "deplo-control-plane",
};

export const GH_TIMEOUT_MS = 5000;

export function describeFailure(res: Response): UserError {
  if (res.headers.get("x-ratelimit-remaining") !== "0")
    return userError("integrations.github.apiReturned", { status: res.status });
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (!Number.isFinite(reset))
    return userError("integrations.github.limited", { who: ANON });
  return userError("integrations.github.limitedFor", {
    who: ANON,
    minutes: Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60_000)),
  });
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
  /** Asks git for the branch's head first, so GitHub's API is only asked about a commit it has not settled. */
  followHead?: boolean;
  /** Answers only from saved copies, however old, and notes here when one was not there. */
  saved?: { missed: boolean };
}
export const savedRead = () => ({
  maxAgeMs: Infinity,
  priority: "person" as const,
  saved: { missed: false },
});
export const PAGE_READ: DeploRead = { maxAgeMs: HOUR, priority: "person" };
export const BACKGROUND_READ: DeploRead = {
  maxAgeMs: HOUR,
  priority: "background",
};
// Under two 5-minute ticks: a canary is seen within 10 minutes. A commit is followed by its branch's head.
export const PRERELEASE_READ: DeploRead = {
  maxAgeMs: 9 * 60_000,
  priority: "background",
  followHead: true,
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
        : userError("integrations.github.noAnswer").message
      : null,
    limitedUntil: failure instanceof GithubLimitedError ? failure.until : null,
  };
}

/** Deplo's own releases and repository, read through a small saved copy that also answers while GitHub refuses. */
export async function readDeploGithub<T>(
  url: string,
  read: DeploRead,
  opts: { immutable?: boolean; shrink?: (json: unknown) => T } = {},
): Promise<DeploAnswer<T>> {
  const row = await savedRow(url);
  const maxAge = opts.immutable && !read.saved ? IMMUTABLE_MS : read.maxAgeMs;
  if (row && Date.now() - Date.parse(row.fetchedAt) < maxAge) {
    if (Date.now() - Date.parse(row.readAt) > HOUR)
      await touch(url, { readAt: new Date().toISOString() });
    return fromRow(row, null);
  }
  if (read.saved) {
    read.saved.missed = true;
    throw new Error("Nothing saved yet");
  }
  const host = new URL(url).hostname;
  const api = host === "api.github.com";
  try {
    const init: RequestInit = {
      headers: {
        ...(api ? GH_HEADERS : { "User-Agent": GH_HEADERS["User-Agent"] }),
        ...(row?.etag ? { "If-None-Match": row.etag } : {}),
      },
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      cache: "no-store",
    };
    const res =
      host === "deplo.build"
        ? await fetch(url, init)
        : await githubRequest(url, {
            ...init,
            bucket: api ? ANON : RAW,
            githubPriority: read.priority,
          });
    const now = new Date().toISOString();
    if (res.status === 304 && row) {
      await touch(url, { fetchedAt: now, readAt: now });
      return fromRow({ ...row, fetchedAt: now }, null);
    }
    if (!res.ok && res.status !== 404) throw describeFailure(res);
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

export interface GitHubRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

// Only what is read back: the saved copy stays small.
export function trimRelease(r: unknown, withBody: boolean): GitHubRelease {
  const o = (r ?? {}) as Record<string, unknown>;
  return {
    tag_name: str(o.tag_name),
    name: str(o.name),
    html_url: str(o.html_url),
    published_at: str(o.published_at),
    body: withBody ? str(o.body) : undefined,
    draft: o.draft === true,
    prerelease: o.prerelease === true,
  };
}

/** A release as deplo.build lists it: GitHub's fields, plus the tag's package.json when the site could read it. */
type ListedRelease = GitHubRelease & { package?: unknown };

interface ReleasesFile {
  /** What GitHub names its latest release: never a pre-release. */
  latest: string | null;
  releases: ListedRelease[];
}

const RELEASES_FILE = "https://deplo.build/releases.json";

function asReleasesFile(json: unknown): ReleasesFile | null {
  const o = (json ?? {}) as { latest?: unknown; releases?: unknown };
  if (!Array.isArray(o.releases)) return null;
  return {
    latest: str(o.latest) ?? null,
    releases: o.releases.map((r: unknown) => {
      const p = (r as { package?: unknown } | null)?.package;
      if (!p || typeof p !== "object") return trimRelease(r, true);
      const { version, deplo } = p as { version?: unknown; deplo?: unknown };
      return { ...trimRelease(r, true), package: { version, deplo } };
    }),
  };
}

/** Every release, from deplo.build so no instance spends its GitHub limit; null sends the caller to GitHub. */
export async function readReleasesFile(
  read: DeploRead,
): Promise<(ReleasesFile & { fetchedAt: string }) | null> {
  try {
    const a = await readDeploGithub(RELEASES_FILE, read, {
      shrink: asReleasesFile,
    });
    if (!a.stale)
      return a.status === 200 && a.json
        ? { ...a.json, fetchedAt: a.fetchedAt }
        : null;
  } catch {}
  if (read.saved) return null;
  // Not asked again until this ages out like any saved answer: one check reads the list several times.
  await save(RELEASES_FILE, 0, null, null);
  return null;
}

export async function sweepDeploGithub(): Promise<void> {
  try {
    await getDb().execute(
      sql`delete from github_cache where "read_at" < now() - interval '7 days'`,
    );
  } catch {}
}
