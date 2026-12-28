import { deplo as agentPin, version as packageVersion } from "../package.json";

export const DEPLO_VERSION: string = packageVersion;
export const DEPLO_REPO = "DeploCloud/deplo";
/** The commit this build came from, inlined by next.config; empty when unknown. */
export const DEPLO_COMMIT: string = process.env.DEPLO_COMMIT ?? "";
/** Built on its host from one commit by developer mode, not a release image. */
export const DEPLO_DEV_BUILD: boolean = process.env.DEPLO_DEV_BUILD === "1";

// The one agent this panel installs, and the oldest it still talks to (ADR-0037).
export const AGENT_VERSION: string = agentPin.agent;
export const AGENT_MIN_VERSION: string = agentPin.agentMin;

/** The extension API versions this Deplo speaks: one a manifest names and this list lacks stops that extension. */
export const EXTENSION_APIS: readonly string[] = agentPin.extensionApis;

// ADR-0041: whether this release is an update stop, and the stop an instance must pass to install it.
export const UPDATE_STOP: boolean = agentPin.updateStop;
export const REQUIRED_STOP: string | null =
  bareVersion(agentPin.requiresStop) || null;

/** The manual step this release asked for: who runs it has already taken it. */
export const MANUAL_STEP_TAKEN: string | undefined = (
  agentPin as { manualUpdate?: string }
).manualUpdate;

export const AGENT_TOO_OLD_MESSAGE =
  "This server is being updated. Deplo retries on its own; an instance admin can retry it now.";

/** A version without its git tag's `v`, as package.json and an image tag spell it. */
export function bareVersion(v: string): string {
  return v.trim().replace(/^v/i, "");
}

/** A version as its git tag spells it: `v1.2.3`. */
export function versionTag(v: string): string {
  return `v${bareVersion(v)}`;
}

/** How the update log names a build: a developer-mode one by its commit too. */
export function buildLabel(version: string, commit = ""): string {
  return commit
    ? `${versionTag(version)} (dev ${commit.slice(0, 7)})`
    : versionTag(version);
}

export const RUNNING_BUILD = buildLabel(
  DEPLO_VERSION,
  DEPLO_DEV_BUILD ? DEPLO_COMMIT : "",
);

type Semver = { core: [number, number, number]; pre: string[] };

function parseSemver(v: string): Semver | null {
  const m = bareVersion(v).match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  // `git describe` (0.2.0-8-gb39f8a7) is a build AFTER the tag, not a canary of it: it ranks as its tag.
  const pre = m[4]?.replace(/(^|-)\d+-g[0-9a-f]{4,}(-dirty)?$/, "");
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: pre ? pre.split(".") : [],
  };
}

// Semver precedence: 1.2.0-canary.1 < 1.2.0-canary.2 < 1.2.0.
function comparePre(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const na = /^\d+$/.test(a[i]) ? Number(a[i]) : NaN;
    const nb = /^\d+$/.test(b[i]) ? Number(b[i]) : NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb)) {
      if (na !== nb) return na - nb;
    } else if (!Number.isNaN(na)) return -1;
    else if (!Number.isNaN(nb)) return 1;
    else if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

export function isNewer(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.core[i] > b.core[i]) return true;
    if (a.core[i] < b.core[i]) return false;
  }
  return comparePre(a.pre, b.pre) > 0;
}

/** What updates compare against: a stable GitHub no longer lists was withdrawn, so it ranks below its own canaries. */
export function rankedCurrent(current: string, listed: string[]): string {
  const v = parseSemver(current);
  if (!v || v.pre.length > 0) return current;
  const core = v.core.join(".");
  const isListed = listed.some((tag) => {
    const t = parseSemver(tag);
    return t !== null && t.pre.length === 0 && t.core.join(".") === core;
  });
  return isListed ? current : `${core}-0`;
}

/** A canary (pre-release) version: anything after a `-`, e.g. 0.3.0-canary.1. */
export function isPrerelease(v: string): boolean {
  return (parseSemver(v)?.pre.length ?? 0) > 0;
}

/** The newest of `items` by semver, ignoring anything that is not one. */
export function newestVersion<T>(
  items: T[],
  version: (item: T) => string,
): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (!parseSemver(version(item))) continue;
    if (!best || isNewer(version(item), version(best))) best = item;
  }
  return best;
}

export function agentUpdateAvailable(
  reported: string | null,
  expected: string,
): boolean {
  if (!reported || !parseSemver(reported) || !parseSemver(expected))
    return true;
  return isNewer(expected, reported);
}

const COMMIT_BUILD = /-\d+-g[0-9a-f]{4,}(-dirty)?$/;

/** Whether the rollout moves a server to `expected`: a build of a commit counts only as that exact build. */
export function agentBehind(
  reported: string | null,
  expected: string,
): boolean {
  if (
    !reported ||
    !(COMMIT_BUILD.test(reported) || COMMIT_BUILD.test(expected))
  )
    return agentUpdateAvailable(reported, expected);
  return reported !== expected && !isNewer(reported, expected);
}

export function reportedAgentVersion(server: {
  agent?: { version: string };
}): string | null {
  return server.agent?.version || null;
}

/** Parseable and not older than `min`. */
export function versionAtLeast(version: string, min: string): boolean {
  return parseSemver(version) !== null && !isNewer(min, version);
}

// The first agent release that links (ADR-0040): a fixed fact, never moved with `agentMin`.
export const AGENT_LINK_VERSION = "0.5.1-canary.10";

/** What a Deplo with floor `min` can do with a server's agent: use it, update it, wait for it to connect, or for a reinstall. */
export type AgentReach = "usable" | "updatable" | "unlinked" | "reinstall";

export function agentReach(
  server: {
    agent?: { version: string };
    leftBehindAt?: string;
    firstLinkedAt?: string;
  },
  min: string = AGENT_MIN_VERSION,
): AgentReach {
  const reported = reportedAgentVersion(server);
  // Nothing dials a server (ADR-0041): one too old to link never reaches Deplo.
  if (reported && !agentUsable(reported, AGENT_LINK_VERSION))
    return "reinstall";
  // Never linked: it comes back once it connects, unless it was left behind on a version Deplo never read.
  if (!server.firstLinkedAt)
    return server.leftBehindAt && !reported ? "reinstall" : "unlinked";
  return agentUsable(reported, min) ? "usable" : "updatable";
}

/** Whether an update from Deplo reaches the server at all: never one that cannot link, or has not yet. */
export function updateReaches(reach: AgentReach): boolean {
  return reach === "usable" || reach === "updatable";
}

/** Whether this panel talks to an agent at all: parseable and not older than `min`. */
export function agentUsable(
  reported: string | null | undefined,
  min: string = AGENT_MIN_VERSION,
): boolean {
  if (!reported || !parseSemver(reported)) return false;
  return !isNewer(min, reported);
}
