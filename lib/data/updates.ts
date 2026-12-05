import "server-only";

import { asc } from "drizzle-orm";
import { revalidateTag } from "next/cache";

import { hostname } from "node:os";

import {
  bareVersion,
  DEPLO_VERSION,
  DEPLO_REPO,
  isNewer,
  newestVersion,
  rankedCurrent,
  versionTag,
} from "../version";
import { canaryReleasesEnabled } from "./release-channel";
import { describeFailure, GH_HEADERS, GH_TIMEOUT_MS } from "./deplo-github";

export { canaryReleasesEnabled };
import { requireActiveTeamId, requireInstanceAdmin } from "../membership";
import { getDb } from "../db/client";
import { deploReleaseCache } from "../db/schema/control-plane/instance";
import { getCurrentUser } from "../auth/current-user";
import { deploHostServer } from "./instance-settings/settings-store";
import { recordActivity } from "./activity";
import { readReleaseDeclaration } from "./update-stops/declaration";
import {
  logUpdateFailed,
  logUpdateLogPath,
  logUpdateStarted,
  openUpdate,
} from "./update-log";
import {
  decideUpdate,
  passThisStopIfMet,
  thisStopWaiting,
  type UpdateStopInfo,
} from "./update-stops/decision";
import type { DevUpdate } from "./developer-mode/builds";
import {
  leavingDevBuild,
  withDevMode,
  withDevReleases,
} from "./developer-mode/update";

export type { DevUpdate, UpdateStopInfo };

export interface UpdateInfo {
  current: string;
  latest: string | null;
  // Update installs `next`: the newest release, or an update stop it has to come after (ADR-0041).
  updateAvailable: boolean;
  next: string | null;
  nextIsStop: boolean;
  stop: UpdateStopInfo | null;
  /** The release that fixes a known security flaw this instance has, or null. */
  securityFix: string | null;
  /** Why `next` has to be installed by hand, as that release declares it. */
  manualUpdate: string | null;
  nextPublishedAt: string | null;
  url: string | null;
  name: string | null;
  publishedAt: string | null;
  checkedAt: string;
  canary: boolean;
  /** Developer mode's newest commit, when it is newer than `next`. Never installed by itself. */
  dev: DevUpdate | null;
  /** The branch developer mode follows, and its newest commit that passed lint; null while it is off. */
  devBranch: string | null;
  devNewest: string | null;
  error?: string;
}

export interface DeploRelease {
  tag: string;
  name: string;
  url: string;
  publishedAt: string | null;
  body: string;
  prerelease: boolean;
  /** A commit developer mode offers, not a release. */
  dev: boolean;
  current: boolean;
  available: boolean;
}

const RELEASES_TAG = "deplo-releases";

const CACHED = {
  cache: "force-cache",
  next: { revalidate: 3600, tags: [RELEASES_TAG] },
} satisfies RequestInit;

const MAX_RELEASES = 30;

interface GitHubRelease {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
}

function listUrl(): string {
  return `https://api.github.com/repos/${DEPLO_REPO}/releases?per_page=${MAX_RELEASES}`;
}

// Stable asks GitHub for its "latest", which never names a pre-release; canary takes the newest of all.
async function fetchNewestRelease(
  init: RequestInit,
  canary: boolean,
): Promise<
  { release: GitHubRelease; current: string } | null | { error: string }
> {
  const res = await fetch(
    canary
      ? listUrl()
      : `https://api.github.com/repos/${DEPLO_REPO}/releases/latest`,
    {
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      ...init,
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) return { error: describeFailure(res) };
  const json = (await res.json()) as unknown;
  if (!canary)
    return { release: json as GitHubRelease, current: DEPLO_VERSION };
  if (!Array.isArray(json)) return null;
  const listed = (json as GitHubRelease[]).filter(
    (r) => r && !r.draft && typeof r.tag_name === "string",
  );
  const release = newestVersion(listed, (r) => r.tag_name!);
  if (!release) return null;
  const tags = listed.map((r) => r.tag_name!);
  return { release, current: rankedCurrent(DEPLO_VERSION, tags) };
}

// A stop can be older than the 30 releases the list carries, so it is looked up by its tag.
async function releasePublished(
  version: string,
  init: RequestInit,
): Promise<{ publishedAt: string | null } | false | { error: string }> {
  const res = await fetch(
    `https://api.github.com/repos/${DEPLO_REPO}/releases/tags/${versionTag(version)}`,
    {
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      ...init,
    },
  );
  if (res.status === 404) return false;
  if (!res.ok) return { error: describeFailure(res) };
  const at = ((await res.json().catch(() => null)) as GitHubRelease | null)
    ?.published_at;
  return { publishedAt: typeof at === "string" ? at : null };
}

async function fetchUpdateInfo(init: RequestInit): Promise<UpdateInfo> {
  const canary = await canaryReleasesEnabled();
  const base: UpdateInfo = {
    current: DEPLO_VERSION,
    latest: null,
    updateAvailable: false,
    next: null,
    nextIsStop: false,
    stop: null,
    securityFix: null,
    manualUpdate: null,
    nextPublishedAt: null,
    url: null,
    name: null,
    publishedAt: null,
    checkedAt: new Date().toISOString(),
    canary,
    dev: null,
    devBranch: null,
    devNewest: null,
  };

  let info: UpdateInfo;
  try {
    const passed = await passThisStopIfMet();
    info = await checkReleases(base, passed, init).catch((e): UpdateInfo => ({
      ...base,
      error: failure(e),
    }));
    // Until this release's own stop passes, Updates names whom it waits on, newer release or not.
    if (!info.next && !info.stop)
      info = { ...info, stop: await thisStopWaiting(passed) };
  } catch (e) {
    return { ...base, error: failure(e) };
  }
  return withDevMode(info, init).catch((e): UpdateInfo => ({
    ...info,
    error: info.error ?? failure(e),
  }));
}

const failure = (e: unknown) =>
  e instanceof Error ? e.message : "Update check failed";

async function checkReleases(
  base: UpdateInfo,
  passed: string[],
  init: RequestInit,
): Promise<UpdateInfo> {
  const found = await fetchNewestRelease(init, base.canary);
  if (!found) return base;
  if ("error" in found) return { ...base, error: found.error };
  const json = found.release;
  const tag = typeof json.tag_name === "string" ? json.tag_name : null;
  if (!tag) return base;

  const newest: UpdateInfo = {
    ...base,
    latest: tag,
    url:
      typeof json.html_url === "string"
        ? json.html_url
        : `https://github.com/${DEPLO_REPO}/releases`,
    name: typeof json.name === "string" && json.name ? json.name : tag,
    publishedAt:
      typeof json.published_at === "string" ? json.published_at : null,
  };
  if (!isNewer(tag, found.current) && !(await leavingDevBuild())) return newest;
  // Read from the newest release, which names the floor whether or not Update can install it yet.
  const floor = (await readReleaseDeclaration(tag, init))?.securityFloor;
  if (floor && isNewer(floor, found.current))
    newest.securityFix = versionTag(floor);
  const stopsPublished = new Map<string, string | null>();
  const route = await decideUpdate(
    tag,
    passed,
    async (v) => {
      const found = await releasePublished(v, init);
      if (found === false || "error" in found) return found;
      stopsPublished.set(versionTag(v), found.publishedAt);
      return true;
    },
    init,
  );
  if (route.error) return { ...newest, error: route.error };
  const manual = route.next
    ? (await readReleaseDeclaration(route.next, init))?.manualUpdate
    : null;
  return {
    ...newest,
    manualUpdate: manual ?? null,
    nextPublishedAt:
      route.next === tag
        ? newest.publishedAt
        : (stopsPublished.get(route.next ?? "") ?? null),
    updateAvailable: route.next !== null,
    next: route.next,
    nextIsStop: route.next !== null && route.stop?.version === route.next,
    stop: route.stop,
  };
}

// Ungated: the maintenance sweep asks with no one signed in. GraphQL reads `readUpdateInfo`.
export async function getUpdateInfo(): Promise<UpdateInfo> {
  return fetchUpdateInfo(CACHED);
}

export async function readUpdateInfo(): Promise<UpdateInfo> {
  await requireInstanceAdmin();
  return getUpdateInfo();
}

export async function refreshUpdateInfo(): Promise<UpdateInfo> {
  await requireInstanceAdmin();
  revalidateTag(RELEASES_TAG, { expire: 0 });
  // Cached again, so the reads right after a check reuse it instead of spending GitHub's hourly limit.
  return fetchUpdateInfo(CACHED);
}

type SavedRelease = Omit<DeploRelease, "dev" | "current" | "available">;

function savedRelease(r: GitHubRelease): SavedRelease[] {
  const tag = typeof r?.tag_name === "string" ? r.tag_name.trim() : "";
  if (!tag || r.draft) return [];
  return [
    {
      tag,
      name: typeof r.name === "string" && r.name ? r.name : tag,
      url:
        typeof r.html_url === "string"
          ? r.html_url
          : `https://github.com/${DEPLO_REPO}/releases/tag/${tag}`,
      publishedAt: typeof r.published_at === "string" ? r.published_at : null,
      body: typeof r.body === "string" ? r.body.trim() : "",
      prerelease: r.prerelease === true,
    },
  ];
}

async function saveReleases(list: SavedRelease[]): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx.delete(deploReleaseCache);
    if (list.length > 0)
      await tx
        .insert(deploReleaseCache)
        .values(list.map((r, position) => ({ ...r, position })));
  });
}

async function savedReleases(): Promise<SavedRelease[]> {
  const t = deploReleaseCache;
  return getDb()
    .select({
      tag: t.tag,
      name: t.name,
      url: t.url,
      publishedAt: t.publishedAt,
      body: t.body,
      prerelease: t.prerelease,
    })
    .from(t)
    .orderBy(asc(t.position));
}

// GitHub's list, or the copy saved from its last answer while GitHub refuses.
async function releaseList(): Promise<{
  list: SavedRelease[];
  error?: string;
}> {
  let error: string;
  try {
    const res = await fetch(listUrl(), {
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      ...CACHED,
    });
    if (res.status === 404) return { list: [] };
    if (res.ok) {
      const json = (await res.json()) as unknown;
      if (!Array.isArray(json)) return { list: [] };
      const list = (json as GitHubRelease[]).flatMap(savedRelease);
      // Two admins saving the same list at once: whichever lands is the copy.
      await saveReleases(list).catch(() => {});
      return { list };
    }
    error = describeFailure(res);
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not read the changelog";
  }
  return { list: await savedReleases(), error };
}

export async function listDeploReleases(): Promise<{
  releases: DeploRelease[];
  error?: string;
}> {
  await requireInstanceAdmin();
  const canary = await canaryReleasesEnabled();
  const { list, error } = await releaseList();
  if (list.length === 0) return { releases: [], error };

  const current = rankedCurrent(
    DEPLO_VERSION,
    list.map((r) => r.tag),
  );
  // Only what Update brings in: up to `next`, which is an update stop when one comes first.
  const { next } = await getUpdateInfo();
  const releases = list
    .map((r): DeploRelease => ({
      ...r,
      dev: false,
      current: bareVersion(r.tag) === DEPLO_VERSION,
      available:
        next !== null &&
        (versionTag(r.tag) === next ||
          (isNewer(r.tag, current) && !isNewer(r.tag, next))),
    }))
    // On stable a canary stays out of the list, unless it is the one running.
    .filter((r) => canary || !r.prerelease || r.current);

  return { releases: await withDevReleases(releases, CACHED), error };
}

export interface DeploUpdateStarted {
  version: string;
  logPath: string;
}

export function updateTarget(
  info: UpdateInfo,
  commit: string | undefined,
): { version: string; commit: string } {
  if (commit) {
    const dev = info.dev;
    if (dev?.sha !== commit)
      throw new Error(
        `Commit ${commit.slice(0, 7)} is not the one developer mode offers now. Check for updates again.`,
      );
    if (dev.blocked || !dev.version)
      throw new Error(dev.blocked ?? "Deplo could not read that commit.");
    return { version: dev.version, commit };
  }
  if (!info.next)
    throw new Error(
      info.error ||
        info.stop?.reason ||
        `Deplo is already on the newest release (v${info.current}).`,
    );
  return { version: bareVersion(info.next), commit: "" };
}

/** Ungated: the Update button and the automatic updates both start one here, and the log says which. */
export async function startDeploUpdate(by: {
  trigger: "button" | "automatic";
  actor: string | null;
  actorId?: string;
  // Only the button installs a commit, and only the one Updates offers.
  commit?: string;
}): Promise<DeploUpdateStarted> {
  const open = await openUpdate();
  if (open && !open.stalled)
    throw new Error(
      `Deplo is already updating to ${open.commit ? `commit ${open.commit}` : `v${open.version}`}${open.actor ? `, started by ${open.actor}` : ""}. Wait for it to finish.`,
    );
  const { version, commit } = updateTarget(await getUpdateInfo(), by.commit);

  const server = await deploHostServer();
  if (!server)
    throw new Error(
      "The machine Deplo runs on is not one of its servers, so Deplo cannot update itself here.",
    );

  const entry = await logUpdateStarted({
    to: version,
    commit,
    trigger: by.trigger,
    actor: by.actor,
    actorId: by.actorId,
  });
  const fail = async (reason: string) => {
    await logUpdateFailed(entry, reason);
    return new Error(reason);
  };
  const { updateControlPlaneOn } =
    await import("../infra/agent-client/host-ops");
  const res = await updateControlPlaneOn(
    server.id,
    hostname(),
    /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version) ? version : "",
    commit,
  ).catch(async (e: unknown) => {
    throw await fail(
      e instanceof Error ? e.message : "Deplo could not start the update",
    );
  });
  if (!res.ok)
    throw await fail(
      res.error || "Deplo could not start the update on this host",
    );
  await logUpdateLogPath(entry, res.logPath);

  const { markAgentRolloutPending } = await import("./servers/agent-rollout");
  await markAgentRolloutPending(by.actor ?? "Deplo");
  return { version, logPath: res.logPath };
}

export async function applyDeploUpdate(
  commit?: string,
): Promise<DeploUpdateStarted> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  const started = await startDeploUpdate({
    trigger: "button",
    actor: user.name,
    actorId: user.id,
    commit,
  });
  await recordActivity(
    "server",
    commit
      ? `Started the update of Deplo to commit ${commit.slice(0, 7)}`
      : `Started the update of Deplo to v${started.version}`,
    user.name,
    null,
    teamId,
  );
  return started;
}
