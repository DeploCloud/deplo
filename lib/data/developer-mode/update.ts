import "server-only";

import { DEPLO_COMMIT, DEPLO_DEV_BUILD, DEPLO_REPO } from "../../version";
import type { DeploRelease, UpdateInfo } from "../updates";
import { passedStops } from "../update-stops/passed";
import {
  devUpdateFor,
  installedAt,
  listDevBuilds,
  newerBuilds,
  type DevBuild,
} from "./builds";
import { developerMode } from "./settings";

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
  builds: DevBuild[];
  at: string | null;
  error?: string;
}

// Read while developer mode is on, or while Deplo runs a build of it: releases then compare by date.
async function devView(init: RequestInit): Promise<DevView | null> {
  const mode = await developerMode();
  if (!mode.enabled && !devBuild) return null;
  const listed = mode.enabled
    ? await listDevBuilds(mode.branch, init).catch((e: unknown) => ({
        error: e instanceof Error ? e.message : "Could not read the commits",
      }))
    : [];
  const builds = Array.isArray(listed) ? listed : [];
  return {
    enabled: mode.enabled,
    branch: mode.branch,
    builds,
    at: await installedAt(builds),
    error: Array.isArray(listed) ? undefined : listed.error,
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
  init: RequestInit,
): Promise<UpdateInfo> {
  const view = await devView(init);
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
      devNewest: view.builds[0]?.sha ?? null,
    };
  const newest = view.enabled
    ? newerBuilds(view.builds, { sha: DEPLO_COMMIT, at: view.at })[0]
    : undefined;
  if (!newest) return out;
  if (
    out.next &&
    Date.parse(out.nextPublishedAt ?? "") >= Date.parse(newest.at)
  )
    return out;
  const dev = await devUpdateFor(newest, await passedStops(), init);
  return {
    ...out,
    dev,
    updateAvailable: out.updateAvailable || dev.blocked === null,
  };
}

/** The changelog with the commits developer mode offers, newest first beside the releases. */
export async function withDevReleases(
  releases: DeploRelease[],
  init: RequestInit,
): Promise<DeploRelease[]> {
  const view = await devView(init);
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
  const newer = newerBuilds(view.builds, { sha: DEPLO_COMMIT, at: view.at });
  const running = devBuild
    ? view.builds.filter((b) => b.sha === DEPLO_COMMIT)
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
  return [...listed, ...commits].sort(
    (a, b) =>
      (Date.parse(b.publishedAt ?? "") || 0) -
      (Date.parse(a.publishedAt ?? "") || 0),
  );
}
