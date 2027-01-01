import "server-only";

import { DEPLO_COMMIT, DEPLO_DEV_BUILD, DEPLO_REPO } from "../../version";
import type { DeploRelease, UpdateInfo } from "../updates";
import { passedStops } from "../update-stops/passed";
import {
  devUpdateFor,
  installedAt,
  isPast,
  listDevBuilds,
  newerBuilds,
  type DevBranch,
} from "./builds";
import { behindDatabase } from "./release-fit";
import { developerMode } from "./settings";
import type { DeploRead } from "../updates/deplo-github";
import { userError } from "../../i18n/user-error";

let devBuild = DEPLO_DEV_BUILD;

export function __setDevBuildForTest(on: boolean = DEPLO_DEV_BUILD): void {
  devBuild = on;
}

/** A developer-mode build with the mode now off: the newest release is the way back, whatever its version. */
export async function leavingDevBuild(): Promise<boolean> {
  return devBuild && !(await developerMode()).enabled;
}

interface DevView {
  enabled: boolean;
  branch: string;
  listed: DevBranch;
  at: string | null;
  error?: string;
}

// Read while developer mode is on, or while Deplo runs a build of it: releases then compare by date.
async function devView(read: DeploRead): Promise<DevView | null> {
  const mode = await developerMode();
  if (!mode.enabled && !devBuild) return null;
  const listed = mode.enabled
    ? await listDevBuilds(mode.branch, read).catch((e: unknown) => ({
        error:
          e instanceof Error
            ? e.message
            : userError("instance.update.commitsUnreadable").message,
      }))
    : { builds: [], order: [] };
  const ok = "error" in listed ? { builds: [], order: [] } : listed;
  return {
    enabled: mode.enabled,
    branch: mode.branch,
    listed: ok,
    at: await installedAt(ok.builds, read),
    error: "error" in listed ? listed.error : undefined,
  };
}

// While developer mode is on, a release published before the running commit is older code.
const olderRelease = (view: DevView, publishedAt: string | null) =>
  devBuild &&
  view.enabled &&
  view.at !== null &&
  Date.parse(publishedAt ?? "") <= Date.parse(view.at);

/** The newest commit past this build, when it is newer than the release Update would install. */
export async function withDevMode(
  info: UpdateInfo,
  read: DeploRead,
): Promise<UpdateInfo> {
  const view = await devView(read);
  if (!view) return info;
  let out = info;
  if (out.next && olderRelease(view, out.nextPublishedAt))
    out = {
      ...out,
      next: null,
      nextIsStop: false,
      nextPublishedAt: null,
      manualUpdate: null,
      updateAvailable: false,
    };
  if (view.error) out = { ...out, error: out.error ?? view.error };
  if (view.enabled)
    out = {
      ...out,
      devBranch: view.branch,
      devNewest: view.listed.builds[0]?.sha ?? null,
    };
  // Going back from a dev build, the release has to know every migration the commit ran.
  if (devBuild && out.next) {
    const behind = await behindDatabase(out.next, read);
    if (behind)
      out = {
        ...out,
        next: null,
        nextIsStop: false,
        nextPublishedAt: null,
        manualUpdate: null,
        updateAvailable: false,
        stop: { version: out.next, reason: behind, waiting: false },
      };
  }
  const newest = view.enabled
    ? newerBuilds(view.listed, DEPLO_COMMIT)[0]
    : undefined;
  if (!newest) {
    const { held } = view.listed;
    // An old list with nothing new in it does not say Deplo is up to date.
    return held && !out.next && !out.error
      ? { ...out, error: held.error, retryAt: held.until }
      : out;
  }
  if (
    out.next &&
    Date.parse(out.nextPublishedAt ?? "") >= Date.parse(newest.at)
  )
    return out;
  const dev = await devUpdateFor(newest, await passedStops(), read);
  return {
    ...out,
    dev,
    devIsPast: isPast(newest, view.listed, DEPLO_COMMIT, view.at),
    updateAvailable: out.updateAvailable || dev.blocked === null,
  };
}

/** The changelog with the commits developer mode offers, newest first beside the releases. */
export async function withDevReleases(
  releases: DeploRelease[],
  read: DeploRead,
): Promise<DeploRelease[]> {
  const view = await devView(read);
  if (!view) return releases;
  const listed = releases.map((r) =>
    devBuild
      ? {
          ...r,
          current: false,
          available: r.available && !olderRelease(view, r.publishedAt),
        }
      : r,
  );
  if (!view.enabled) return listed;
  const newer = newerBuilds(view.listed, DEPLO_COMMIT);
  const running = devBuild
    ? view.listed.builds.filter((b) => b.sha === DEPLO_COMMIT)
    : [];
  const commits = [...newer, ...running].map((b): DeploRelease => ({
    tag: b.sha.slice(0, 7),
    name: b.title,
    url: `https://github.com/${DEPLO_REPO}/commit/${b.sha}`,
    publishedAt: b.at,
    body: b.message.split("\n").slice(1).join("\n").trim(),
    prerelease: false,
    dev: true,
    current: b.sha === DEPLO_COMMIT && devBuild,
    available: b.sha !== DEPLO_COMMIT,
  }));
  return besideReleases(listed, commits);
}

const at = (r: DeploRelease) => Date.parse(r.publishedAt ?? "") || 0;

// Releases keep their version order: each commit goes before the first release older than it.
export function besideReleases(
  releases: DeploRelease[],
  commits: DeploRelease[],
): DeploRelease[] {
  const out = [...releases];
  for (const c of [...commits].sort((a, b) => at(b) - at(a))) {
    const i = out.findIndex((r) => !r.dev && at(r) < at(c));
    out.splice(i < 0 ? out.length : i, 0, c);
  }
  return out;
}
