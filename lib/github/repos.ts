import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import { allPages } from "../git/providers/api-client";
import type { RepoSummary } from "../git/providers/types";
import { userError } from "../i18n/user-error";
import { requireActiveTeamId, requireTeamWide } from "../membership";
import {
  getInstallationToken,
  githubFetch,
  githubGet,
  scopedInstallationToken,
} from "./app";
import { GithubLimitedError, type GithubPriority } from "./limit";
import { noteGithubRepos } from "./repo-identity";

async function assertInstallationInActiveTeam(
  installationId: string,
): Promise<void> {
  await requireTeamWide("the team's git repositories");
  const teamId = await requireActiveTeamId();
  const row = (
    await getDb()
      .select({ id: githubInstallationTable.id })
      .from(githubInstallationTable)
      .innerJoin(
        githubAppsTable,
        eq(githubAppsTable.id, githubInstallationTable.appId),
      )
      .where(
        and(
          eq(githubInstallationTable.id, installationId),
          eq(githubAppsTable.teamId, teamId),
        ),
      )
      .limit(1)
  )[0];
  if (!row) throw userError("integrations.github.installationNotFound");
}

export async function listInstallationRepos(
  installationId: string,
  priority: GithubPriority = "person",
): Promise<RepoSummary[]> {
  await assertInstallationInActiveTeam(installationId);
  const token = await getInstallationToken(installationId);
  const out: RepoSummary[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await githubFetch(
      `/installation/repositories?per_page=100&page=${page}`,
      { token, installationId, githubPriority: priority },
    );
    if (!res.ok)
      throw userError("integrations.github.repoListFailed", {
        status: String(res.status),
      });
    const json = (await res.json()) as {
      repositories: {
        id: number;
        full_name: string;
        name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
        updated_at: string;
        created_at: string;
      }[];
    };
    await noteGithubRepos(installationId, json.repositories);
    for (const r of json.repositories) {
      out.push({
        fullName: r.full_name,
        name: r.name,
        private: r.private,
        defaultBranch: r.default_branch,
        url: r.html_url,
        updatedAt: r.updated_at,
        createdAt: r.created_at,
      });
    }
    if (json.repositories.length < 100) break;
  }
  return out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export const OWNER_REPO_RE = /^[\w.-]+\/[\w.-]+$/;

export async function listRepoBranches(
  installationId: string,
  fullName: string,
  priority: GithubPriority = "person",
): Promise<string[]> {
  if (!OWNER_REPO_RE.test(fullName))
    throw userError("integrations.git.repoInvalid");
  await assertInstallationInActiveTeam(installationId);
  const token = await getInstallationToken(installationId);
  const rows = await allPages(100, async (page) => {
    const res = await githubFetch(
      `/repos/${fullName}/branches?per_page=100&page=${page}`,
      { token, installationId, githubPriority: priority },
    );
    if (!res.ok)
      throw userError("integrations.github.branchListFailed", {
        status: String(res.status),
      });
    return (await res.json()) as { name: string }[];
  });
  return rows.map((b) => b.name);
}

export async function checkRepoVisible(
  installationId: string | null,
  fullName: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!OWNER_REPO_RE.test(fullName))
    throw userError("integrations.git.repoInvalid");
  // Optional: a used-up budget skips the check, and the clone answers for itself.
  const res = await githubGet(`/repos/${fullName}`, installationId, {
    signal,
    priority: "background",
  });
  if (!res.ok)
    throw userError("integrations.github.repoCheckFailed", {
      status: String(res.status),
    });
}

interface RepoTreeBlob {
  path: string;
  size: number;
  sha: string;
}

// Detection is automatic work: it stops at the reserve, and a used-up budget is the one failure it reports.
const quietly = <T>(fallback: T) =>
  ((e: unknown) => {
    if (e instanceof GithubLimitedError) throw e;
    return fallback;
  }) as (e: unknown) => T;

// A deploy reads one tree up to three times (logo, framework, .env.example): one minute covers it.
const TREE_MEMO_MS = 60_000;
const TREE_MEMO_MAX = 50;
const treeMemo = new Map<
  string,
  { at: number; tree: Promise<RepoTreeBlob[]> }
>();

export function listRepoTree(
  fullName: string,
  ref: string,
  installationId: string | null,
): Promise<RepoTreeBlob[]> {
  if (!OWNER_REPO_RE.test(fullName)) return Promise.resolve([]);
  const key = `${installationId ?? ""}:${fullName}:${ref}`;
  const hit = treeMemo.get(key);
  if (hit && Date.now() - hit.at < TREE_MEMO_MS) return hit.tree;
  const tree = readRepoTree(fullName, ref, installationId);
  if (treeMemo.size >= TREE_MEMO_MAX) treeMemo.clear();
  treeMemo.set(key, { at: Date.now(), tree });
  tree.catch(() => treeMemo.delete(key));
  return tree;
}

async function readRepoTree(
  fullName: string,
  ref: string,
  installationId: string | null,
): Promise<RepoTreeBlob[]> {
  const res = await githubGet(
    `/repos/${fullName}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    installationId,
    { priority: "background" },
  ).catch(quietly(null));
  if (!res || !res.ok) return [];
  const json = (await res.json().catch(() => null)) as {
    tree?: { path: string; type: string; size?: number; sha: string }[];
  } | null;
  return (json?.tree ?? [])
    .filter((e) => e.type === "blob" && typeof e.path === "string")
    .map((e) => ({ path: e.path, size: e.size ?? 0, sha: e.sha }));
}

export async function fetchRepoBlob(
  fullName: string,
  sha: string,
  installationId: string | null,
): Promise<Buffer | null> {
  if (!OWNER_REPO_RE.test(fullName) || !/^[0-9a-f]{40}$/i.test(sha))
    return null;
  const res = await githubGet(
    `/repos/${fullName}/git/blobs/${sha}`,
    installationId,
    { priority: "background" },
  ).catch(quietly(null));
  if (!res || !res.ok) return null;
  const json = (await res.json().catch(() => null)) as {
    content?: string;
    encoding?: string;
  } | null;
  if (!json || json.encoding !== "base64" || typeof json.content !== "string") {
    return null;
  }
  return Buffer.from(json.content, "base64");
}

export async function installationCloneUrl(
  repoUrl: string,
  installationId: string | null,
): Promise<string> {
  if (!installationId) return repoUrl;
  let parsed: URL;
  try {
    parsed = new URL(repoUrl);
  } catch {
    return repoUrl;
  }
  if (parsed.hostname !== "github.com") return repoUrl;
  // The clone runs on a server agent: hand it read access and nothing else.
  const token = await scopedInstallationToken(installationId, {
    contents: "read",
  }).catch(() => getInstallationToken(installationId));
  const path = parsed.pathname.replace(/^\/+/, "").replace(/\.git$/, "");
  if (!OWNER_REPO_RE.test(path)) return repoUrl;
  return `https://x-access-token:${token}@github.com/${path}.git`;
}
