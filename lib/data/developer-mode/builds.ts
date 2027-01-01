import "server-only";

import {
  DEPLO_COMMIT,
  DEPLO_REPO,
  DEPLO_VERSION,
  isNewer,
  versionTag,
} from "../../version";
import {
  readDeploGithub,
  type DeploAnswer,
  type DeploRead,
} from "../updates/deplo-github";
import { readDeclarationAt } from "../update-stops/declaration";
import { stopPassed } from "../update-stops/passed";
import { branchHead, readsForHead } from "./head";
import { behindDatabase } from "./release-fit";
import { userError } from "../../i18n/user-error";

/** A commit of the followed branch whose lint and tests passed: what developer mode can install. */
interface DevBuild {
  sha: string;
  title: string;
  message: string;
  at: string;
}

export interface DevUpdate extends DevBuild {
  /** package.json's version at that commit, which it installs as. */
  version: string | null;
  /** Why Update cannot install it; null when it can. */
  blocked: string | null;
}

/** Whether a build is past the running commit: by the branch's order, or by date when that commit is not on it. */
export function isPast(
  build: DevBuild,
  { order }: DevBranch,
  sha: string,
  at: string | null,
): boolean {
  if (order.includes(sha)) return order.indexOf(build.sha) < order.indexOf(sha);
  return at !== null && Date.parse(build.at) > Date.parse(at);
}

export interface LintRun {
  head_sha?: string;
  conclusion?: string | null;
  head_commit?: { message?: string; timestamp?: string } | null;
}

const SHA = /^[0-9a-f]{40}$/;

/** The branch's commits that passed lint and tests, newest first, and the order of every commit on it. */
export interface DevBranch {
  builds: DevBuild[];
  order: string[];
  /** Set when GitHub refused or did not answer: the list is an older copy. */
  held?: { error: string; until: string | null };
}

// Saved as only what a build is made of: a run is a sha, its result and its commit's message.
function trimRuns(json: unknown): LintRun[] {
  const runs = (json as { workflow_runs?: LintRun[] } | null)?.workflow_runs;
  return (runs ?? []).map((r) => ({
    head_sha: r.head_sha,
    conclusion: r.conclusion,
    head_commit: {
      message: r.head_commit?.message,
      timestamp: r.head_commit?.timestamp,
    },
  }));
}

const trimShas = (json: unknown): string[] =>
  ((json as { sha?: unknown }[] | null) ?? []).flatMap((c) =>
    typeof c?.sha === "string" ? [c.sha] : [],
  );

export async function listDevBuilds(
  branch: string,
  read: DeploRead,
  repo: string = DEPLO_REPO,
): Promise<DevBranch | { error: string }> {
  const api = `https://api.github.com/repos/${repo}`;
  // GitHub's status filter lags minutes behind a finished run, so the conclusion is read here.
  const runsQuery = new URLSearchParams({
    branch,
    event: "push",
    per_page: "30",
  });
  const urls = {
    lint: `${api}/actions/workflows/lint.yml/runs?${runsQuery}`,
    ci: `${api}/actions/workflows/ci.yml/runs?${runsQuery}`,
    commits: `${api}/commits?${new URLSearchParams({ sha: branch, per_page: "100" })}`,
  };
  const head = read.followHead ? await branchHead(repo, branch) : null;
  const reads = head
    ? await readsForHead(head, urls, read)
    : { lint: read, ci: read, commits: read };
  // A run outlives a force-push, so only a commit still on the branch counts.
  let runs: DeploAnswer<LintRun[]>;
  let tested: DeploAnswer<LintRun[]>;
  let commits: DeploAnswer<string[]>;
  try {
    [runs, tested, commits] = await Promise.all([
      readDeploGithub(urls.lint, reads.lint, { shrink: trimRuns }),
      readDeploGithub(urls.ci, reads.ci, { shrink: trimRuns }),
      readDeploGithub(urls.commits, reads.commits, { shrink: trimShas }),
    ]);
  } catch (e) {
    return {
      error:
        e instanceof Error
          ? e.message
          : userError("instance.update.commitsUnreadable").message,
    };
  }
  if (runs.status === 404 || tested.status === 404 || commits.status === 404)
    return { builds: [], order: [] };
  const order = commits.json ?? [];
  // Branch order, not dates: a commit can carry a date older than the one before it.
  const builds = devBuildsOf(runs.json ?? [], tested.json ?? [])
    .filter((b) => order.includes(b.sha))
    .sort((a, b) => order.indexOf(a.sha) - order.indexOf(b.sha));
  const old = [runs, tested, commits].find((a) => a.stale);
  if (!old?.stale) return { builds, order };
  return {
    builds,
    order,
    held: { error: old.stale, until: old.limitedUntil },
  };
}

/** Green lint runs whose commit's CI (tests, types, audit) passed too: a red suite never reaches a panel. */
export function devBuildsOf(runs: LintRun[], tested: LintRun[]): DevBuild[] {
  const passed = new Set(
    tested.filter((r) => r.conclusion === "success").map((r) => r.head_sha),
  );
  const seen = new Set<string>();
  const builds: DevBuild[] = [];
  for (const r of runs) {
    const sha = r.head_sha ?? "";
    const at = r.head_commit?.timestamp ?? "";
    if (r.conclusion !== "success" || !passed.has(sha)) continue;
    if (!SHA.test(sha) || seen.has(sha) || Number.isNaN(Date.parse(at)))
      continue;
    seen.add(sha);
    const message = (r.head_commit?.message ?? "").trim();
    builds.push({ sha, title: message.split("\n")[0], message, at });
  }
  return builds.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** When this build's commit was made: found in the list, or asked of GitHub once (it never changes). */
export async function installedAt(
  builds: DevBuild[],
  read: DeploRead,
): Promise<string | null> {
  if (!SHA.test(DEPLO_COMMIT)) return null;
  const listed = builds.find((b) => b.sha === DEPLO_COMMIT);
  if (listed) return listed.at;
  try {
    const answer = await readDeploGithub(
      `https://api.github.com/repos/${DEPLO_REPO}/commits/${DEPLO_COMMIT}`,
      read,
      {
        immutable: true,
        shrink: (j) =>
          (j as { commit?: { committer?: { date?: string } } } | null)?.commit
            ?.committer?.date ?? null,
      },
    );
    return answer.status === 200 ? answer.json : null;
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

/** The newest commit as an update: its version, and what keeps it from being installed. */
export async function devUpdateFor(
  build: DevBuild,
  passed: readonly string[],
  read: DeploRead,
): Promise<DevUpdate> {
  const declared = await readDeclarationAt(build.sha, read);
  const short = build.sha.slice(0, 7);
  if (!declared?.version)
    return {
      ...build,
      version: null,
      blocked: userError("instance.devBuild.unchecked", { commit: short })
        .message,
    };
  const stop = declared.requiresStop;
  // A branch can sit behind the release running here, and its installer would undo what that one set up.
  const blocked = isNewer(DEPLO_VERSION, declared.version)
    ? userError("instance.devBuild.older", {
        commit: short,
        product: "Deplo",
        version: versionTag(declared.version),
        running: versionTag(DEPLO_VERSION),
      }).message
    : stop && !stopPassed(stop, passed)
      ? userError("instance.devBuild.stopFirst", {
          commit: short,
          stop: versionTag(stop),
        }).message
      : await behindDatabase(build.sha, read, short);
  return { ...build, version: declared.version, blocked };
}
