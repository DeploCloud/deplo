import "server-only";

import { DEPLO_COMMIT, DEPLO_REPO, versionTag } from "../../version";
import { describeFailure, GH_HEADERS, GH_TIMEOUT_MS } from "../deplo-github";
import { readDeclarationAt } from "../update-stops/declaration";
import { stopPassed } from "../update-stops/passed";

/** A commit of the followed branch whose lint run passed: what developer mode can install. */
export interface DevBuild {
  sha: string;
  title: string;
  message: string;
  at: string;
}

export interface DevUpdate extends DevBuild {
  /** package.json's version at that commit, which it installs as. */
  version: string | null;
  /** Why Update cannot install it, as ADR-0041 has it; null when it can. */
  blocked: string | null;
}

interface LintRun {
  head_sha?: string;
  conclusion?: string | null;
  head_commit?: { message?: string; timestamp?: string } | null;
}

const SHA = /^[0-9a-f]{40}$/;

/** The branch's commits that passed lint, newest first, and the order of every commit on it. */
export interface DevBranch {
  builds: DevBuild[];
  order: string[];
}

export async function listDevBuilds(
  branch: string,
  init: RequestInit,
  repo: string = DEPLO_REPO,
): Promise<DevBranch | { error: string }> {
  const get = (path: string) =>
    fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: GH_HEADERS,
      signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      ...init,
    });
  // GitHub's status filter lags minutes behind a finished run, so the conclusion is read here.
  const runsQuery = new URLSearchParams({
    branch,
    event: "push",
    per_page: "30",
  });
  // A run outlives a force-push, so only a commit still on the branch counts.
  const [runs, commits] = await Promise.all([
    get(`actions/workflows/lint.yml/runs?${runsQuery}`),
    get(`commits?${new URLSearchParams({ sha: branch, per_page: "100" })}`),
  ]);
  if (runs.status === 404 || commits.status === 404)
    return { builds: [], order: [] };
  for (const res of [runs, commits])
    if (!res.ok) return { error: describeFailure(res) };
  const order = (
    ((await commits.json()) as { sha?: string }[] | null) ?? []
  ).flatMap((c) => (typeof c.sha === "string" ? [c.sha] : []));
  const lint =
    ((await runs.json()) as { workflow_runs?: LintRun[] } | null)
      ?.workflow_runs ?? [];
  // Branch order, not dates: a commit can carry a date older than the one before it.
  const builds = devBuildsOf(lint)
    .filter((b) => order.includes(b.sha))
    .sort((a, b) => order.indexOf(a.sha) - order.indexOf(b.sha));
  return { builds, order };
}

export function devBuildsOf(runs: LintRun[]): DevBuild[] {
  const seen = new Set<string>();
  const builds: DevBuild[] = [];
  for (const r of runs) {
    const sha = r.head_sha ?? "";
    const at = r.head_commit?.timestamp ?? "";
    if (r.conclusion !== "success") continue;
    if (!SHA.test(sha) || seen.has(sha) || Number.isNaN(Date.parse(at)))
      continue;
    seen.add(sha);
    const message = (r.head_commit?.message ?? "").trim();
    builds.push({ sha, title: message.split("\n")[0], message, at });
  }
  return builds.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** When this build's commit was made: found in the list, or asked of GitHub once (it never changes). */
export async function installedAt(builds: DevBuild[]): Promise<string | null> {
  if (!SHA.test(DEPLO_COMMIT)) return null;
  const listed = builds.find((b) => b.sha === DEPLO_COMMIT);
  if (listed) return listed.at;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${DEPLO_REPO}/commits/${DEPLO_COMMIT}`,
      {
        headers: GH_HEADERS,
        signal: AbortSignal.timeout(GH_TIMEOUT_MS),
        cache: "force-cache",
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      commit?: { committer?: { date?: string } };
    } | null;
    return json?.commit?.committer?.date ?? null;
  } catch {
    return null;
  }
}

/** The commits past this build on the branch; all of them when it is not on it (another branch, a rewrite). */
export function newerBuilds(
  { builds, order }: DevBranch,
  sha: string,
): DevBuild[] {
  if (!SHA.test(sha)) return [];
  const at = order.indexOf(sha);
  return builds.filter(
    (b) => b.sha !== sha && (at < 0 || order.indexOf(b.sha) < at),
  );
}

/** The newest commit as an update: its version, and the update stop it is still waiting on. */
export async function devUpdateFor(
  build: DevBuild,
  passed: readonly string[],
  init: RequestInit,
): Promise<DevUpdate> {
  const declared = await readDeclarationAt(build.sha, init);
  const short = build.sha.slice(0, 7);
  if (!declared?.version)
    return {
      ...build,
      version: null,
      blocked: `Couldn't check what commit ${short} needs before it installs.`,
    };
  const stop = declared.requiresStop;
  return {
    ...build,
    version: declared.version,
    blocked:
      stop && !stopPassed(stop, passed)
        ? `Commit ${short} has to come after ${versionTag(stop)}, which this instance has not passed.`
        : null,
  };
}
