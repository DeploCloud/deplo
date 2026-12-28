import "server-only";

import { createSign } from "node:crypto";
import { and, eq } from "drizzle-orm";

import { getDb } from "../db/client";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import {
  assembleGithubApp,
  assembleGithubInstallation,
} from "../data/infra-rows";
import { b64url, decryptSecret } from "../crypto";
import {
  githubGranted,
  missingAccess,
  type AccessRequirement,
} from "../git/provider-access";
import { requireActiveTeamId, requireTeamWide } from "../membership";
import { allPages } from "../git/providers/api-client";
import type { GithubApp, GithubInstallation } from "../types/git";
import {
  ANON,
  appBucket,
  GithubLimitedError,
  githubRequest,
  installBucket,
  type GithubPriority,
} from "./limit";
import { UserError, userError } from "../i18n/user-error";
import { noteGithubRepos } from "./repo-identity";

const API = "https://api.github.com";
const UA = "Deplo";
const REQUEST_TIMEOUT_MS = 15_000;

function appJwt(app: GithubApp): string {
  const pem = decryptSecret(app.privateKeyEnc);
  if (!pem) throw userError("integrations.github.privateKeyMissing");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({ iat: now - 30, exp: now + 9 * 60, iss: app.appId }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = b64url(signer.sign(pem));
  return `${signingInput}.${signature}`;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}
const tokenCache = new Map<string, CachedToken>();

async function findInstallation(
  installationId: string,
): Promise<{ app: GithubApp; install: GithubInstallation } | null> {
  const db = getDb();
  const installRows = await db
    .select()
    .from(githubInstallationTable)
    .where(eq(githubInstallationTable.id, installationId))
    .limit(1);
  if (!installRows[0]) return null;
  const install = assembleGithubInstallation(installRows[0]);
  const appRows = await db
    .select()
    .from(githubAppsTable)
    .where(eq(githubAppsTable.id, install.appId))
    .limit(1);
  if (!appRows[0]) return null;
  return { app: assembleGithubApp(appRows[0]), install };
}

export interface InstallationAccount {
  installationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  avatarUrl: string;
}

const headersFor = (token: string | null) => ({
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": UA,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

// Signed as the App itself: its own budget, apart from every installation's.
function asApp(
  app: GithubApp,
  path: string,
  init: RequestInit & { githubPriority?: GithubPriority } = {},
): Promise<Response> {
  return githubRequest(`${API}${path}`, {
    ...init,
    bucket: appBucket(app.id),
    headers: { ...headersFor(appJwt(app)), ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

export async function resolveInstallationAccount(
  numericInstallationId: number,
): Promise<{ app: GithubApp; account: InstallationAccount } | null> {
  const appRows = await getDb().select().from(githubAppsTable);
  const apps = appRows.map(assembleGithubApp);
  for (const app of apps) {
    try {
      const res = await asApp(
        app,
        `/app/installations/${numericInstallationId}`,
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        id: number;
        account: { login: string; type: string; avatar_url: string };
      };
      return {
        app,
        account: {
          installationId: json.id,
          accountLogin: json.account.login,
          accountType:
            json.account.type === "Organization" ? "Organization" : "User",
          avatarUrl: json.account.avatar_url,
        },
      };
    } catch {}
  }
  return null;
}

export async function findAppByAppId(appId: number): Promise<GithubApp | null> {
  const rows = await getDb()
    .select()
    .from(githubAppsTable)
    .where(eq(githubAppsTable.appId, appId))
    .limit(1);
  return rows[0] ? assembleGithubApp(rows[0]) : null;
}

// An installation's token spends the installation's own budget.
async function githubFetch(
  path: string,
  init: RequestInit & {
    token: string;
    installationId: string;
    githubPriority?: GithubPriority;
  },
): Promise<Response> {
  const { token, installationId, ...rest } = init;
  return githubRequest(`${API}${path}`, {
    ...rest,
    bucket: installBucket(installationId),
    headers: { ...headersFor(token), ...(rest.headers ?? {}) },
    signal: rest.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

// One cached token per installation and request shape; `body` narrows what it can do.
async function mintToken(
  installationId: string,
  key: string,
  marginMs: number,
  body?: Record<string, unknown>,
): Promise<string> {
  // Read before the cache: a removed App's token stays good on GitHub for up to an hour.
  const found = await findInstallation(installationId);
  if (!found) throw userError("integrations.github.installationNotFound");
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt - marginMs > Date.now()) return cached.token;
  const res = await asApp(
    found.app,
    `/app/installations/${found.install.installationId}/access_tokens`,
    { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) },
  );
  if (res.status === 422)
    throw new GithubPermissionError("integrations.github.accessMissing", {
      account: found.install.accountLogin,
    });
  if (!res.ok)
    throw userError("integrations.github.tokenFailed", {
      status: String(res.status),
    });
  const json = (await res.json()) as { token: string; expires_at: string };
  tokenCache.set(key, {
    token: json.token,
    expiresAt: new Date(json.expires_at).getTime(),
  });
  return json.token;
}

export function getInstallationToken(installationId: string): Promise<string> {
  return mintToken(installationId, installationId, 60_000);
}

// A token narrowed to what one job needs: GitHub refuses it outright if the app was never granted that much.
export function scopedInstallationToken(
  installationId: string,
  permissions: Record<string, string>,
  repositories?: string[],
): Promise<string> {
  return mintToken(
    installationId,
    `scoped:${installationId}:${JSON.stringify(permissions)}:${(repositories ?? []).join(",")}`,
    5 * 60_000,
    { permissions, ...(repositories ? { repositories } : {}) },
  );
}

export class GithubPermissionError extends UserError {}

// For a builder's version lookups on public repos: scoped to metadata, a leaked copy reads nothing private.
export async function buildMetadataToken(
  teamId: string,
  installationId?: string | null,
): Promise<string | null> {
  return (await metadataAuth(teamId, installationId))?.token ?? null;
}

/** The same token, with the installation whose budget it spends. */
export async function metadataAuth(
  teamId: string,
  installationId?: string | null,
): Promise<{ token: string; installationId: string } | null> {
  try {
    const id = installationId || (await firstTeamInstallationId(teamId));
    if (!id) return null;
    const token = await mintToken(id, `metadata:${id}`, 5 * 60_000, {
      permissions: { metadata: "read" },
    });
    return { token, installationId: id };
  } catch {
    return null;
  }
}

async function firstTeamInstallationId(teamId: string): Promise<string | null> {
  const rows = await getDb()
    .select({ id: githubInstallationTable.id })
    .from(githubInstallationTable)
    .innerJoin(
      githubAppsTable,
      eq(githubAppsTable.id, githubInstallationTable.appId),
    )
    .where(eq(githubAppsTable.teamId, teamId))
    .limit(1);
  return rows[0]?.id ?? null;
}

export interface GithubRepoSummary {
  fullName: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  url: string;
  updatedAt: string;
  createdAt: string;
}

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
): Promise<GithubRepoSummary[]> {
  await assertInstallationInActiveTeam(installationId);
  const token = await getInstallationToken(installationId);
  const out: GithubRepoSummary[] = [];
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

/** A read as the installation when there is one, otherwise from this instance's own address. */
export async function githubGet(
  path: string,
  installationId: string | null,
  opts: { signal?: AbortSignal; priority?: GithubPriority } = {},
): Promise<Response> {
  const token = installationId
    ? await getInstallationToken(installationId)
    : null;
  return githubRequest(`${API}${path}`, {
    bucket: installationId ? installBucket(installationId) : ANON,
    githubPriority: opts.priority,
    signal: opts.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: headersFor(token),
  });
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

export interface RepoTreeBlob {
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

export interface GithubAppAccess {
  missingCore: AccessRequirement[];
  missingPreviews: AccessRequirement[];
  missingClone: AccessRequirement[];
  previewReady: boolean;
  settingsUrl: string;
  ownerLogin: string;
}

interface CachedAccess {
  value: GithubAppAccess;
  expiresAt: number;
}
const accessCache = new Map<string, CachedAccess>();
const ACCESS_TTL_MS = 60_000;

export async function readAppAccess(
  appDbId: string,
  priority: GithubPriority = "person",
): Promise<GithubAppAccess | null> {
  const cached = accessCache.get(appDbId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const rows = await getDb()
      .select()
      .from(githubAppsTable)
      .where(eq(githubAppsTable.id, appDbId))
      .limit(1);
    if (!rows[0]) return null;
    const app = assembleGithubApp(rows[0]);
    const res = await asApp(app, "/app", { githubPriority: priority });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      slug?: string;
      events?: string[];
      permissions?: Record<string, string>;
      owner?: { login?: string; type?: string };
    };
    const events = json.events ?? [];
    const permissions = json.permissions ?? {};
    const ownerLogin = json.owner?.login ?? "";
    const slug = json.slug ?? app.slug;
    const settingsUrl =
      json.owner?.type === "Organization" && ownerLogin
        ? `https://github.com/organizations/${ownerLogin}/settings/apps/${slug}/permissions`
        : `https://github.com/settings/apps/${slug}/permissions`;
    const granted = githubGranted(permissions, events);
    const missingCore = missingAccess("github", granted);
    const missingPreviews = missingAccess("github", granted, {
      previews: true,
    }).filter((r) => r.feature === "previews");
    const missingClone = missingAccess("github", granted, {
      clone: true,
    }).filter((r) => r.feature === "clone");
    const value: GithubAppAccess = {
      missingCore,
      missingPreviews,
      missingClone,
      previewReady: missingCore.length === 0 && missingPreviews.length === 0,
      settingsUrl,
      ownerLogin,
    };
    accessCache.set(appDbId, {
      value,
      expiresAt: Date.now() + ACCESS_TTL_MS,
    });
    return value;
  } catch {
    return null;
  }
}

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
    console.warn(
      `[deplo-pr-comment] ${fullName}#${prNumber}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}

// Takes a Deplo app off one account, once removed or replaced there. It never touches a repository.
export async function uninstallFromAccount(
  app: GithubApp,
  numericInstallationId: number,
): Promise<void> {
  try {
    await asApp(app, `/app/installations/${numericInstallationId}`, {
      method: "DELETE",
    });
  } catch {
    // Best effort: the App only loses an account Deplo no longer uses.
  }
}
