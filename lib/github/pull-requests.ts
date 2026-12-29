import "server-only";

import { userError } from "../i18n/user-error";
import { messageOf } from "../utils";
import { getInstallationToken, githubFetch } from "./app";
import { GithubLimitedError } from "./limit";
import { OWNER_REPO_RE } from "./repos";

export interface GithubPullRequestSummary {
  number: number;
  title: string;
  headRef: string;
  baseRef: string;
  headSha: string;
  headRepo: string | null;
  headCloneUrl: string | null;
  fromFork: boolean;
  draft: boolean;
  authorLogin: string;
  htmlUrl: string;
  updatedAt: string;
}

function toPullRequestSummary(
  p: RawPullRequest,
  baseRepo: string,
): GithubPullRequestSummary {
  const headRepo = p.head?.repo?.full_name ?? null;
  return {
    number: p.number,
    title: p.title ?? "",
    headRef: p.head?.ref ?? "",
    baseRef: p.base?.ref ?? "",
    headSha: p.head?.sha ?? "",
    headRepo,
    headCloneUrl: p.head?.repo?.clone_url ?? null,
    // NOT head.repo.fork: an unrelated repo in the same organisation reports fork: false and is just as untrusted.
    fromFork: !headRepo || headRepo !== baseRepo,
    draft: Boolean(p.draft),
    authorLogin: p.user?.login ?? "",
    htmlUrl: p.html_url ?? "",
    updatedAt: p.updated_at ?? "",
  };
}

interface RawPullRequest {
  number: number;
  title?: string;
  draft?: boolean;
  state?: string;
  merged?: boolean;
  html_url?: string;
  updated_at?: string;
  user?: { login?: string };
  head?: {
    ref?: string;
    sha?: string;
    repo?: { full_name?: string; clone_url?: string } | null;
  };
  base?: { ref?: string };
}

export async function listOpenPullRequests(
  installationId: string,
  fullName: string,
): Promise<GithubPullRequestSummary[]> {
  if (!OWNER_REPO_RE.test(fullName))
    throw userError("integrations.git.repoInvalid");
  const token = await getInstallationToken(installationId);
  const res = await githubFetch(
    `/repos/${fullName}/pulls?state=open&per_page=100&sort=updated&direction=desc`,
    { token, installationId },
  );
  if (!res.ok)
    throw userError("integrations.github.pullListFailed", {
      status: String(res.status),
    });
  const json = (await res.json()) as RawPullRequest[];
  return json.map((p) => toPullRequestSummary(p, fullName));
}

export async function getPullRequestState(
  installationId: string,
  fullName: string,
  number: number,
): Promise<"open" | "closed" | null> {
  if (!OWNER_REPO_RE.test(fullName)) return null;
  try {
    const token = await getInstallationToken(installationId);
    const res = await githubFetch(`/repos/${fullName}/pulls/${number}`, {
      token,
      installationId,
      githubPriority: "background",
    });
    if (res.status === 404) return "closed";
    if (!res.ok) return null;
    const json = (await res.json()) as RawPullRequest;
    return json.state === "closed" ? "closed" : "open";
  } catch {
    return null;
  }
}

export class TransientGithubError extends Error {}

export async function upsertPullRequestComment(opts: {
  installationId: string;
  fullName: string;
  prNumber: number;
  commentId: number | null;
  body: string;
}): Promise<number | null> {
  const { installationId, fullName, prNumber, body } = opts;
  if (!OWNER_REPO_RE.test(fullName)) return null;
  try {
    const token = await getInstallationToken(installationId);
    if (opts.commentId) {
      const res = await githubFetch(
        `/repos/${fullName}/issues/comments/${opts.commentId}`,
        {
          token,
          installationId,
          githubPriority: "background",
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        },
      );
      if (res.ok) return opts.commentId;
      if (res.status === 429 || res.status >= 500)
        throw new TransientGithubError(`GitHub answered ${res.status}`);
      if (res.status !== 404 && res.status !== 410) return opts.commentId;
    }
    const created = await githubFetch(
      `/repos/${fullName}/issues/${prNumber}/comments`,
      {
        token,
        installationId,
        githubPriority: "background",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      },
    );
    if (!created.ok) {
      if (created.status === 429 || created.status >= 500)
        throw new TransientGithubError(`GitHub answered ${created.status}`);
      console.warn(
        `[deplo-pr-comment] could not comment on ${fullName}#${prNumber} (${created.status})`,
      );
      return null;
    }
    const json = (await created.json()) as { id?: number };
    return json.id ?? null;
  } catch (e) {
    if (e instanceof TransientGithubError || e instanceof GithubLimitedError)
      throw e;
    if (e instanceof TypeError) throw new TransientGithubError(e.message);
    console.warn(`[deplo-pr-comment] ${fullName}#${prNumber}: ${messageOf(e)}`);
    return null;
  }
}
