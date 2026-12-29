import "server-only";

import { createSign } from "node:crypto";
import { eq } from "drizzle-orm";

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
import type { GithubApp, GithubInstallation } from "../types/git";
import {
  ANON,
  appBucket,
  githubRequest,
  installBucket,
  type GithubPriority,
} from "./limit";
import { UserError, userError } from "../i18n/user-error";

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

interface InstallationAccount {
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
export async function githubFetch(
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

interface GithubAppAccess {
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
