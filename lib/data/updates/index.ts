import "server-only";

import { ownContainerHint } from "../../infra/own-container";
import {
  bareVersion,
  DEPLO_VERSION,
  DEPLO_REPO,
  isNewer,
  MANUAL_STEP_TAKEN,
  newestVersion,
  rankedCurrent,
  versionTag,
} from "../../version";
import { canaryReleasesEnabled } from "./release-channel";
import {
  BACKGROUND_READ,
  CHECK_COOLDOWN_MS,
  CHECK_NOW_READ,
  PAGE_READ,
  readDeploGithub,
  readReleasesFile,
  trimRelease,
  type DeploRead,
  type GitHubRelease,
} from "./deplo-github";
import { GithubLimitedError } from "../../github/limit";

export { canaryReleasesEnabled };
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { getCurrentUser } from "../../auth/current-user";
import { deploHostServer } from "../instance-settings/settings-store";
import { recordActivity } from "../activity";
import { readReleaseDeclaration } from "../update-stops/declaration";
import {
  logUpdateFailed,
  logUpdateLogPath,
  logUpdateStarted,
  openUpdate,
} from "./log";
import {
  decideUpdate,
  passThisStopIfMet,
  thisStopWaiting,
  type UpdateStopInfo,
} from "../update-stops/decision";
import type { DevUpdate } from "../developer-mode/builds";
import {
  leavingDevBuild,
  withDevMode,
  withDevReleases,
} from "../developer-mode/update";
import { UserError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export type { DevUpdate, UpdateStopInfo };
export { BACKGROUND_READ };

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
  /** When Check now can reach GitHub again: a minute after a check, or when GitHub's limit resets. */
  retryAt: string | null;
  canary: boolean;
  /** Developer mode's newest commit, when it is newer than `next`. */
  dev: DevUpdate | null;
  /** `dev` was made after the running build: the automatic updates never go back to an older commit. */
  devIsPast: boolean;
  /** The branch developer mode follows, and its newest commit that passed lint and CI; null while it is off. */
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

const MAX_RELEASES = 30;

function listUrl(): string {
  return `https://api.github.com/repos/${DEPLO_REPO}/releases?per_page=${MAX_RELEASES}`;
}

const trimList = (json: unknown) =>
  Array.isArray(json) ? json.map((r) => trimRelease(r, true)) : [];

// Past a day, a saved check is too old to install from.
const STALE_CHECK_MS = 24 * 3_600_000;

interface Newest {
  found: { release: GitHubRelease; current: string } | null;
  fetchedAt: string;
  stale: string | null;
  limitedUntil: string | null;
}

function newestListed(list: GitHubRelease[], none: Newest): Newest {
  const listed = list.filter(
    (r) => r && !r.draft && typeof r.tag_name === "string",
  );
  const release = newestVersion(listed, (r) => r.tag_name!);
  if (!release) return none;
  const tags = listed.map((r) => r.tag_name!);
  return {
    ...none,
    found: { release, current: rankedCurrent(DEPLO_VERSION, tags) },
  };
}

// Stable takes GitHub's "latest", which never names a pre-release; canary takes the newest of all.
async function fetchNewestRelease(
  read: DeploRead,
  canary: boolean,
): Promise<Newest> {
  const file = await readReleasesFile(read);
  if (file) {
    const none = {
      found: null,
      fetchedAt: file.fetchedAt,
      stale: null,
      limitedUntil: null,
    };
    if (canary) return newestListed(file.releases, none);
    const release = file.releases.find(
      (r) => !r.draft && r.tag_name === file.latest,
    );
    return release
      ? { ...none, found: { release, current: DEPLO_VERSION } }
      : none;
  }
  const answer = canary
    ? await readDeploGithub(listUrl(), read, { shrink: trimList })
    : await readDeploGithub(
        `https://api.github.com/repos/${DEPLO_REPO}/releases/latest`,
        read,
        { shrink: (j) => trimRelease(j, false) },
      );
  const { fetchedAt, stale, limitedUntil } = answer;
  const none = { found: null, fetchedAt, stale, limitedUntil };
  if (answer.status === 404 || !answer.json) return none;
  if (!canary)
    return {
      ...none,
      found: { release: answer.json as GitHubRelease, current: DEPLO_VERSION },
    };
  return newestListed(answer.json as GitHubRelease[], none);
}

// deplo.build lists every release; GitHub's list carries 30, so there a stop is looked up by its tag.
async function releasePublished(
  version: string,
  read: DeploRead,
): Promise<{ publishedAt: string | null } | false | { error: string }> {
  const file = await readReleasesFile(read);
  if (file) {
    const found = file.releases.find((r) => r.tag_name === versionTag(version));
    return found ? { publishedAt: found.published_at ?? null } : false;
  }
  try {
    const answer = await readDeploGithub(
      `https://api.github.com/repos/${DEPLO_REPO}/releases/tags/${versionTag(version)}`,
      read,
      { immutable: true, shrink: (j) => trimRelease(j, false) },
    );
    if (answer.status === 404) return false;
    const at = (answer.json as GitHubRelease | null)?.published_at;
    return { publishedAt: typeof at === "string" ? at : null };
  } catch (e) {
    return { error: failure(e) };
  }
}

async function fetchUpdateInfo(read: DeploRead): Promise<UpdateInfo> {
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
    retryAt: null,
    canary,
    dev: null,
    devIsPast: false,
    devBranch: null,
    devNewest: null,
  };

  let info: UpdateInfo;
  try {
    const passed = await passThisStopIfMet();
    info = await checkReleases(base, passed, read).catch((e): UpdateInfo => ({
      ...base,
      error: failure(e),
      retryAt: e instanceof GithubLimitedError ? e.until : null,
    }));
    // Until this release's own stop passes, Updates names whom it waits on, newer release or not.
    if (!info.next && !info.stop)
      info = { ...info, stop: await thisStopWaiting(passed) };
  } catch (e) {
    return { ...base, error: failure(e) };
  }
  return withDevMode(info, read).catch((e): UpdateInfo => ({
    ...info,
    error: info.error ?? failure(e),
  }));
}

const failure = (e: unknown) =>
  e instanceof Error
    ? e.message
    : userError("instance.update.checkFailed").message;

async function checkReleases(
  base: UpdateInfo,
  passed: string[],
  read: DeploRead,
): Promise<UpdateInfo> {
  const newestRead = await fetchNewestRelease(read, base.canary);
  const { found, fetchedAt, stale, limitedUntil } = newestRead;
  const checked: UpdateInfo = {
    ...base,
    checkedAt: fetchedAt,
    retryAt:
      limitedUntil ??
      (stale
        ? null
        : new Date(Date.parse(fetchedAt) + CHECK_COOLDOWN_MS).toISOString()),
    ...(stale ? { error: stale } : {}),
  };
  if (stale && Date.now() - Date.parse(fetchedAt) > STALE_CHECK_MS)
    return checked;
  if (!found) return checked;
  const json = found.release;
  const tag = typeof json.tag_name === "string" ? json.tag_name : null;
  if (!tag) return checked;

  const newest: UpdateInfo = {
    ...checked,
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
  const floor = (await readReleaseDeclaration(tag, read))?.securityFloor;
  if (floor && isNewer(floor, found.current))
    newest.securityFix = versionTag(floor);
  const stopsPublished = new Map<string, string | null>();
  const route = await decideUpdate(
    tag,
    passed,
    async (v) => {
      const found = await releasePublished(v, read);
      if (found === false || "error" in found) return found;
      stopsPublished.set(versionTag(v), found.publishedAt);
      return true;
    },
    read,
  );
  if (route.error) return { ...newest, error: route.error };
  const manual = route.next
    ? (await readReleaseDeclaration(route.next, read))?.manualUpdate
    : null;
  return {
    ...newest,
    manualUpdate: manual && manual !== MANUAL_STEP_TAKEN ? manual : null,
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
export async function getUpdateInfo(
  read: DeploRead = PAGE_READ,
): Promise<UpdateInfo> {
  return fetchUpdateInfo(read);
}

export async function readUpdateInfo(): Promise<UpdateInfo> {
  await requireInstanceAdmin();
  return getUpdateInfo();
}

export async function refreshUpdateInfo(): Promise<UpdateInfo> {
  await requireInstanceAdmin();
  // At most once a minute: a second click inside it reads the check just made.
  return fetchUpdateInfo(CHECK_NOW_READ);
}

function asRelease(
  r: GitHubRelease,
): Omit<DeploRelease, "dev" | "current" | "available">[] {
  const tag = r.tag_name?.trim() ?? "";
  if (!tag || r.draft) return [];
  return [
    {
      tag,
      name: r.name || tag,
      url: r.html_url ?? `https://github.com/${DEPLO_REPO}/releases/tag/${tag}`,
      publishedAt: r.published_at ?? null,
      body: r.body?.trim() ?? "",
      prerelease: r.prerelease === true,
    },
  ];
}

export async function listDeploReleases(read: DeploRead = PAGE_READ): Promise<{
  releases: DeploRelease[];
  error?: string;
}> {
  await requireInstanceAdmin();
  const canary = await canaryReleasesEnabled();
  let list: ReturnType<typeof asRelease> = [];
  let error: string | undefined;
  try {
    const file = await readReleasesFile(read);
    if (file) list = file.releases.slice(0, MAX_RELEASES).flatMap(asRelease);
    else {
      // While GitHub refuses, this is the copy saved from its last answer.
      const answer = await readDeploGithub(listUrl(), read, {
        shrink: trimList,
      });
      list = ((answer.json as GitHubRelease[] | null) ?? []).flatMap(asRelease);
      error = answer.stale ?? undefined;
    }
  } catch (e) {
    error =
      e instanceof Error
        ? e.message
        : userError("instance.update.changelogUnreadable").message;
  }
  if (list.length === 0) return { releases: [], error };
  // Listed in publishing order, and a re-run tag is published late: newest version first.
  list.sort((a, b) =>
    isNewer(a.tag, b.tag) ? -1 : isNewer(b.tag, a.tag) ? 1 : 0,
  );

  const current = rankedCurrent(
    DEPLO_VERSION,
    list.map((r) => r.tag),
  );
  // Only what Update brings in: up to `next`, which is an update stop when one comes first.
  const { next } = await getUpdateInfo(read);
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

  return { releases: await withDevReleases(releases, read), error };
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
      throw userError("instance.update.commitNotOffered", {
        commit: commit.slice(0, 7),
      });
    if (dev.blocked || !dev.version)
      throw dev.blocked
        ? new Error(dev.blocked)
        : userError("instance.update.commitUnreadable");
    return { version: dev.version, commit };
  }
  if (!info.next)
    throw info.error || info.stop?.reason
      ? new Error(info.error || info.stop?.reason)
      : userError("instance.update.newest", { version: info.current });
  return { version: bareVersion(info.next), commit: "" };
}

type UpdateStart = {
  trigger: "button" | "automatic";
  actor: string | null;
  actorId?: string;
  // Only the one Updates offers.
  commit?: string;
};

// ponytail: in-process queue, enough for one panel; a second click waits, then finds the first's row open.
let starting: Promise<unknown> = Promise.resolve();

/** Ungated: the Update button and the automatic updates both start one here, and the log says which. */
export function startDeploUpdate(by: UpdateStart): Promise<DeploUpdateStarted> {
  const run = starting.then(() => startNow(by));
  starting = run.catch(() => {});
  return run;
}

async function startNow(by: UpdateStart): Promise<DeploUpdateStarted> {
  const open = await openUpdate();
  if (open && !open.stalled)
    throw userError(
      open.actor ? "instance.update.runningBy" : "instance.update.running",
      {
        kind: open.commit ? "commit" : "release",
        ref: open.commit || open.version,
        actor: open.actor ?? "",
      },
    );
  const { version, commit } = updateTarget(await getUpdateInfo(), by.commit);

  const server = await deploHostServer();
  if (!server) throw userError("instance.update.hostNotServer");

  const entry = await logUpdateStarted({
    to: version,
    commit,
    trigger: by.trigger,
    actor: by.actor,
    actorId: by.actorId,
  });
  const fail = async (error: Error) => {
    await logUpdateFailed(entry, error.message);
    return error instanceof UserError ? error : new Error(error.message);
  };
  const { updateControlPlaneOn } =
    await import("../../infra/agent-client/host-ops");
  const res = await updateControlPlaneOn(
    server.id,
    ownContainerHint(),
    /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version) ? version : "",
    commit,
  ).catch(async (e: unknown) => {
    throw await fail(
      e instanceof Error ? e : userError("instance.update.startFailed"),
    );
  });
  if (!res.ok)
    throw await fail(
      res.error
        ? new Error(res.error)
        : userError("instance.update.startFailedHere"),
    );
  await logUpdateLogPath(entry, res.logPath);

  const { markAgentRolloutPending } = await import("../servers/agent-rollout");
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
      ? activityText("instance.updateStartedCommit", {
          commit: commit.slice(0, 7),
        })
      : activityText("instance.updateStarted", { version: started.version }),
    user.name,
    null,
    teamId,
  );
  return started;
}
