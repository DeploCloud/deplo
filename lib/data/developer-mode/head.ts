import "server-only";

import { githubRequest, RAW } from "../../github/limit";
import {
  BACKGROUND_READ,
  GH_HEADERS,
  GH_TIMEOUT_MS,
  readDeploGithub,
  savedRead,
  type DeploRead,
} from "../updates/deplo-github";
import type { LintRun } from "./builds";

// A head whose runs never finish, or that has none, stops being asked about every minute.
const SETTLE_MS = 30 * 60_000;

const pkt = (line: string) =>
  (line.length + 4).toString(16).padStart(4, "0") + line;

/** The branch's newest commit over git's own protocol, which GitHub's hourly API limit does not count. */
export async function branchHead(
  repo: string,
  branch: string,
): Promise<string | null> {
  const ref = `refs/heads/${branch}`;
  try {
    const res = await githubRequest(
      `https://github.com/${repo}.git/git-upload-pack`,
      {
        bucket: RAW,
        githubPriority: "background",
        method: "POST",
        headers: {
          "User-Agent": GH_HEADERS["User-Agent"],
          "Git-Protocol": "version=2",
          "Content-Type": "application/x-git-upload-pack-request",
        },
        body: `${pkt("command=ls-refs\n")}0001${pkt(`ref-prefix ${ref}\n`)}0000`,
        signal: AbortSignal.timeout(GH_TIMEOUT_MS),
        cache: "no-store",
      },
    );
    if (!res.ok) return null;
    // Each line is a 4-digit length, the sha, a space and the ref; the prefix matches longer names too.
    const line = (await res.text())
      .split("\n")
      .find((l) => l.slice(44) === ` ${ref}`);
    return line?.slice(4, 44) ?? null;
  } catch {
    return null;
  }
}

async function saved<T>(url: string) {
  return readDeploGithub<T>(url, savedRead()).catch(() => null);
}

/** How old each saved list may be for this head: nothing is asked again once its lint and CI passed. */
export async function readsForHead(
  head: string,
  urls: { lint: string; ci: string; commits: string },
  read: DeploRead,
): Promise<Record<"lint" | "ci" | "commits", DeploRead>> {
  const [lint, ci, commits] = await Promise.all([
    saved<LintRun[]>(urls.lint),
    saved<LintRun[]>(urls.ci),
    saved<string[]>(urls.commits),
  ]);
  const now = { ...read, maxAgeMs: 0 };
  const known = commits?.json?.[0] === head;
  const recent =
    !known || Date.now() - Date.parse(commits.fetchedAt) < SETTLE_MS;
  const runs = (list: LintRun[] | null | undefined) => {
    const conclusion = list?.find((r) => r.head_sha === head)?.conclusion;
    if (conclusion === "success") return BACKGROUND_READ;
    return !conclusion && recent ? now : read;
  };
  return {
    lint: runs(lint?.json),
    ci: runs(ci?.json),
    // The same head is the same history.
    commits: known ? { ...read, maxAgeMs: Infinity } : now,
  };
}
