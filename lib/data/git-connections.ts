import "server-only";

import { and, count, eq, sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  gitConnections as gitConnectionsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import { getCurrentUser, actorName } from "../auth/current-user";
import { decryptSecretOrThrow, encryptSecret } from "../crypto";
import { newId, nowIso } from "../ids";
import {
  requireActiveTeamId,
  requireCapability,
  requireInstanceAdmin,
  refuseNarrowedToken,
  requireTeamWide,
} from "../membership";
import { assertSafeOutboundUrl } from "../outbound-url";
import { PUBLIC_URL_PLACEHOLDER, resolveManifestBaseUrl } from "../public-url";
import { providerFor, KNOWN_PROVIDERS } from "../git/providers/registry";
import type { GitCredential, RepoSummary } from "../git/providers/types";
import {
  ensureWebhook,
  hasWebhook,
  removeWebhook,
} from "../git/providers/webhooks";
import {
  grantedFromScopes,
  missingAccess,
  type AccessRequirement,
} from "../git/provider-access";
import { recordActivity } from "./activity";
import type { GitRepo } from "../types/build";
import type { GitConnection, GitProviderId } from "../types/git";
import { randomBytes } from "node:crypto";
import { UserError, userError } from "../i18n/user-error";
import { activityText } from "../i18n/activity-text";
import { listInstallationRepos, listRepoBranches } from "../github/repos";

export interface GitConnectionDTO extends GitConnection {
  appCount: number;
  hasApi: boolean;
  missingAccess: AccessRequirement[];
}

function toDTO(
  row: typeof gitConnectionsTable.$inferSelect,
  appCount: number,
): GitConnectionDTO {
  return {
    id: row.id,
    teamId: row.teamId,
    provider: row.provider as GitProviderId,
    label: row.label,
    baseUrl: row.baseUrl,
    allowPrivateEndpoint: row.allowPrivateEndpoint,
    username: row.username,
    accountLogin: row.accountLogin,
    avatarUrl: row.avatarUrl,
    health: row.health === "failing" ? "failing" : "ok",
    healthError: row.healthError,
    tokenExpiresAt: row.tokenExpiresAt,
    lastCheckedAt: row.lastCheckedAt,
    createdAt: row.createdAt,
    appCount,
    hasApi: providerFor(row.provider).api != null,
    missingAccess: missingAccess(
      row.provider as GitProviderId,
      grantedFromScopes(row.provider as GitProviderId, row.tokenScopes),
      { previews: false },
    ),
  };
}

export async function listGitConnections(): Promise<GitConnectionDTO[]> {
  refuseNarrowedToken("Git connections");
  const teamId = await requireActiveTeamId();
  const db = getDb();
  const rows = await db
    .select()
    .from(gitConnectionsTable)
    .where(eq(gitConnectionsTable.teamId, teamId));
  const usage = await db
    .select({ id: appsTable.repoConnectionId, n: count() })
    .from(appsTable)
    .where(eq(appsTable.teamId, teamId))
    .groupBy(appsTable.repoConnectionId);
  const byId = new Map(usage.map((u) => [u.id, Number(u.n)]));
  return rows
    .map((r) => toDTO(r, byId.get(r.id) ?? 0))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function readGitCredential(
  connectionId: string,
): Promise<(GitCredential & { webhookSecret: string; teamId: string }) | null> {
  const row = (
    await getDb()
      .select()
      .from(gitConnectionsTable)
      .where(eq(gitConnectionsTable.id, connectionId))
      .limit(1)
  )[0];
  if (!row) return null;
  return {
    provider: row.provider as GitProviderId,
    baseUrl: row.baseUrl,
    username: row.username,
    token: decryptSecretOrThrow(row.tokenEnc, "This git connection's token"),
    allowPrivate: row.allowPrivateEndpoint,
    webhookSecret: decryptSecretOrThrow(
      row.webhookSecretEnc,
      "This git connection's webhook secret",
    ),
    teamId: row.teamId,
  };
}

// The connection's host, or null when the connection is not this team's.
export async function gitConnectionHostInTeam(
  connectionId: string,
  teamId: string,
): Promise<string | null> {
  const rows = await getDb()
    .select({ baseUrl: gitConnectionsTable.baseUrl })
    .from(gitConnectionsTable)
    .where(
      and(
        eq(gitConnectionsTable.id, connectionId),
        eq(gitConnectionsTable.teamId, teamId),
      ),
    )
    .limit(1);
  return rows.length > 0 ? urlHost(rows[0].baseUrl) : null;
}

export function urlHost(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

async function requireOwnCredential(
  connectionId: string,
): Promise<GitCredential & { webhookSecret: string; teamId: string }> {
  const teamId = await requireActiveTeamId();
  const cred = await readGitCredential(connectionId);
  if (!cred || cred.teamId !== teamId)
    throw userError("integrations.git.notFound");
  return cred;
}

export function gitWebhookUrl(webhookToken: string): string {
  const base = resolveManifestBaseUrl();
  if (base === PUBLIC_URL_PLACEHOLDER) return "";
  return `${base}/api/git/webhook/${webhookToken}`;
}

async function webhookTokenFor(connectionId: string): Promise<string> {
  const row = (
    await getDb()
      .select({ token: gitConnectionsTable.webhookToken })
      .from(gitConnectionsTable)
      .where(eq(gitConnectionsTable.id, connectionId))
      .limit(1)
  )[0];
  return row?.token ?? "";
}

export interface ConnectGitProviderInput {
  provider: string;
  label: string;
  baseUrl: string;
  username: string;
  token: string;
  allowPrivateEndpoint?: boolean | null;
}

async function cleanBaseUrl(
  raw: string,
  allowPrivate: boolean,
): Promise<string> {
  const trimmed = raw.trim();
  if (!trimmed) throw userError("integrations.git.addressRequired");
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw userError("integrations.git.addressInvalid", { address: raw });
  }
  if (u.username || u.password) {
    throw userError("integrations.git.tokenInAddress");
  }
  if (!allowPrivate)
    await assertSafeOutboundUrl(u.origin, "Address", { allowHttp: true });
  return u.origin;
}

export async function connectGitProvider(
  input: ConnectGitProviderInput,
): Promise<GitConnectionDTO> {
  const { teamId } = await requireCapability("manage_git");
  const user = (await getCurrentUser())!;
  const provider: GitProviderId = KNOWN_PROVIDERS.has(
    input.provider as GitProviderId,
  )
    ? (input.provider as GitProviderId)
    : "git";
  const adapter = providerFor(provider);

  const allowPrivateEndpoint = Boolean(input.allowPrivateEndpoint);
  if (allowPrivateEndpoint) await requireInstanceAdmin();

  const baseUrl = await cleanBaseUrl(
    input.baseUrl || adapter.defaultBaseUrl || "",
    allowPrivateEndpoint,
  );
  const token = input.token.trim();
  if (!token) throw userError("integrations.git.tokenRequired");
  const username = (input.username.trim() || adapter.defaultUsername).trim();
  if (!username) throw userError("integrations.git.usernameRequired");

  const cred: GitCredential = {
    provider,
    baseUrl,
    username,
    token,
    allowPrivate: allowPrivateEndpoint,
  };
  const account = adapter.api ? await adapter.api.whoami(cred) : null;

  const row = {
    id: newId("gitc"),
    teamId,
    provider,
    label: input.label.trim() || adapter.label,
    baseUrl,
    allowPrivateEndpoint,
    username,
    tokenEnc: encryptSecret(token),
    webhookSecretEnc: encryptSecret(randomBytes(32).toString("hex")),
    webhookToken: randomBytes(24).toString("hex"),
    accountLogin: account?.login ?? "",
    avatarUrl: account?.avatarUrl ?? "",
    health: "ok",
    healthError: "",
    tokenExpiresAt: account?.expiresAt ?? null,
    tokenScopes: (account?.scopes ?? []).join(" "),
    lastCheckedAt: nowIso(),
    createdAt: nowIso(),
    createdBy: user.id,
  };
  await getDb().insert(gitConnectionsTable).values(row);
  await recordActivity(
    "integration",
    activityText("integrations.gitConnected", {
      provider: row.provider,
      login: row.accountLogin || "none",
    }),
    user.name,
    null,
    teamId,
  );
  return toDTO(row, 0);
}

export interface UpdateGitConnectionInput {
  label?: string | null;
  username?: string | null;
  token?: string | null;
}

export async function updateGitConnection(
  id: string,
  input: UpdateGitConnectionInput,
): Promise<GitConnectionDTO> {
  const { teamId } = await requireCapability("manage_git");
  const current = await requireOwnCredential(id);
  const adapter = providerFor(current.provider);

  const username = input.username?.trim() || current.username;
  const token = input.token?.trim() || current.token;
  const account =
    adapter.api && (token !== current.token || username !== current.username)
      ? await adapter.api.whoami({ ...current, username, token })
      : null;
  const patch: Partial<typeof gitConnectionsTable.$inferInsert> = {
    username,
    // A new name alone says nothing about the token: a failing one stays failing.
    ...(token !== current.token || account
      ? { health: "ok", healthError: "", lastCheckedAt: nowIso() }
      : {}),
    ...(account
      ? {
          accountLogin: account.login,
          avatarUrl: account.avatarUrl,
          tokenExpiresAt: account.expiresAt,
          tokenScopes: (account.scopes ?? []).join(" "),
        }
      : {}),
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
    ...(token !== current.token ? { tokenEnc: encryptSecret(token) } : {}),
  };
  const updated = await getDb()
    .update(gitConnectionsTable)
    .set(patch)
    .where(
      and(
        eq(gitConnectionsTable.id, id),
        eq(gitConnectionsTable.teamId, teamId),
      ),
    )
    .returning();
  if (updated.length === 0) throw userError("integrations.git.notFound");
  const actor = await actorName();
  await recordActivity(
    "integration",
    activityText("integrations.gitUpdated", { name: updated[0].label }),
    actor,
    null,
    teamId,
  );
  return toDTO(updated[0], await appCountFor(id, teamId));
}

async function appCountFor(id: string, teamId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(appsTable)
    .where(
      and(eq(appsTable.repoConnectionId, id), eq(appsTable.teamId, teamId)),
    );
  return Number(row?.n ?? 0);
}

export async function removeGitConnection(id: string): Promise<number> {
  const { teamId } = await requireCapability("manage_git");
  const db = getDb();
  const row = (
    await db
      .select()
      .from(gitConnectionsTable)
      .where(
        and(
          eq(gitConnectionsTable.id, id),
          eq(gitConnectionsTable.teamId, teamId),
        ),
      )
      .limit(1)
  )[0];
  if (!row) throw userError("integrations.git.notFound");

  const unlinked = await db.transaction(async (tx) => {
    const affected = await tx
      .update(appsTable)
      .set({ repoConnectionId: null, autoDeploy: false, updatedAt: nowIso() })
      .where(
        and(eq(appsTable.repoConnectionId, id), eq(appsTable.teamId, teamId)),
      )
      .returning({ id: appsTable.id });
    await tx
      .delete(gitConnectionsTable)
      .where(
        and(
          eq(gitConnectionsTable.id, id),
          eq(gitConnectionsTable.teamId, teamId),
        ),
      );
    return affected.length;
  });

  const actor = await actorName();
  await recordActivity(
    "integration",
    activityText("integrations.gitDisconnected", { name: row.label }),
    actor,
    null,
    teamId,
  );
  return unlinked;
}

export async function testGitConnection(id: string): Promise<GitConnectionDTO> {
  await requireCapability("manage_git");
  const teamId = await requireActiveTeamId();
  const cred = await requireOwnCredential(id);
  const adapter = providerFor(cred.provider);
  const patch = await probeCredential(cred).catch((e) => {
    throw e instanceof UserError
      ? e
      : userError("integrations.clone.unreachable", {
          host: new URL(cred.baseUrl).host,
        });
  });
  const updated = await getDb()
    .update(gitConnectionsTable)
    .set(patch)
    .where(
      and(
        eq(gitConnectionsTable.id, id),
        eq(gitConnectionsTable.teamId, teamId),
      ),
    )
    .returning();
  if (updated.length === 0) throw userError("integrations.git.notFound");
  if (patch.health === "failing") {
    throw userError("integrations.git.tokenRejected", {
      provider: adapter.label,
      error: patch.healthError ?? "",
    });
  }
  return toDTO(updated[0], await appCountFor(id, teamId));
}

/** Throws when the host said nothing about the token: only a refusal makes it failing. */
export async function probeCredential(
  cred: GitCredential,
): Promise<Partial<typeof gitConnectionsTable.$inferInsert>> {
  const adapter = providerFor(cred.provider);
  if (!adapter.api) {
    return { health: "ok", healthError: "", lastCheckedAt: nowIso() };
  }
  try {
    const account = await adapter.api.whoami(cred);
    return {
      health: "ok",
      healthError: "",
      accountLogin: account.login,
      avatarUrl: account.avatarUrl,
      tokenExpiresAt: account.expiresAt,
      tokenScopes: (account.scopes ?? []).join(" "),
      lastCheckedAt: nowIso(),
    };
  } catch (e) {
    if (
      !(e instanceof UserError) ||
      !["401", "403"].includes(String(e.params?.status))
    )
      throw e;
    return {
      health: "failing",
      healthError: e.message.slice(0, 300),
      lastCheckedAt: nowIso(),
    };
  }
}

// A GitHub installation is a git connection too: its own app token lists it.
async function isGithubInstallation(id: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: githubInstallationTable.id })
    .from(githubInstallationTable)
    .where(eq(githubInstallationTable.id, id))
    .limit(1);
  return rows.length > 0;
}

export async function listGitRepos(
  connectionId: string,
): Promise<RepoSummary[]> {
  await requireTeamWide("the team's git repositories");
  if (await isGithubInstallation(connectionId))
    return listInstallationRepos(connectionId);
  const cred = await requireOwnCredential(connectionId);
  const api = providerFor(cred.provider).api;
  if (!api) return [];
  return api.listRepos(cred);
}

export async function listGitBranches(
  connectionId: string,
  fullName: string,
): Promise<string[]> {
  await requireTeamWide("the team's git repositories");
  if (await isGithubInstallation(connectionId))
    return listRepoBranches(connectionId, fullName);
  const cred = await requireOwnCredential(connectionId);
  const api = providerFor(cred.provider).api;
  if (!api) return [];
  return api.listBranches(cred, fullName);
}

export interface GitWebhookStatus {
  applicable: boolean;
  installed: boolean;
  url: string;
  error: string;
}

const NOT_APPLICABLE: GitWebhookStatus = {
  applicable: false,
  installed: false,
  url: "",
  error: "",
};

export async function syncAppWebhook(
  repo: GitRepo | null,
): Promise<GitWebhookStatus> {
  if (!repo?.connectionId || !repo.repo) return NOT_APPLICABLE;
  const cred = await readGitCredential(repo.connectionId);
  if (!cred || !providerFor(cred.provider).api) return NOT_APPLICABLE;
  const url = gitWebhookUrl(await webhookTokenFor(repo.connectionId));
  if (!url) {
    return {
      applicable: true,
      installed: false,
      url: "",
      error:
        "Set DEPLO_PUBLIC_URL to a public address so your git provider can reach this instance.",
    };
  }
  try {
    await ensureWebhook(cred, repo.repo, url, cred.webhookSecret);
    return { applicable: true, installed: true, url, error: "" };
  } catch (e) {
    return {
      applicable: true,
      installed: false,
      url,
      error: (e as Error).message.slice(0, 300),
    };
  }
}

export async function appWebhookStatus(
  repo: GitRepo | null,
): Promise<GitWebhookStatus> {
  if (!repo?.connectionId || !repo.repo) return NOT_APPLICABLE;
  const cred = await readGitCredential(repo.connectionId);
  if (!cred || !providerFor(cred.provider).api) return NOT_APPLICABLE;
  const url = gitWebhookUrl(await webhookTokenFor(repo.connectionId));
  if (!url) {
    return {
      applicable: true,
      installed: false,
      url: "",
      error:
        "Set DEPLO_PUBLIC_URL to a public address so your git provider can reach this instance.",
    };
  }
  try {
    return {
      applicable: true,
      installed: await hasWebhook(cred, repo.repo, url),
      url,
      error: "",
    };
  } catch (e) {
    return {
      applicable: true,
      installed: false,
      url,
      error: (e as Error).message.slice(0, 300),
    };
  }
}

export async function dropAppWebhook(repo: GitRepo | null): Promise<void> {
  if (!repo?.connectionId || !repo.repo) return;
  const cred = await readGitCredential(repo.connectionId);
  if (!cred) return;
  const url = gitWebhookUrl(await webhookTokenFor(repo.connectionId));
  if (!url) return;
  const [still] = await getDb()
    .select({ n: count() })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.repoConnectionId, repo.connectionId),
        eq(sql`lower(${appsTable.repoRepo})`, repo.repo.toLowerCase()),
      ),
    );
  if (Number(still?.n ?? 0) > 0) return;
  await removeWebhook(cred, repo.repo, url).catch(() => {});
}
