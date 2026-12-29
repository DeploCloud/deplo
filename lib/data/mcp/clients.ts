import "server-only";

import { and, desc, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { apiTokens } from "../../db/schema/control-plane/api-tokens";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { oauthClient, oauthConsent } from "../../db/schema/auth";
import {
  membershipFor,
  requireActiveTeamId,
  requireTeamWide,
  teamsWhereUserHolds,
} from "../../membership";
import { assertUser, currentSessionId } from "../../auth/current-user";
import type { Capability } from "../../types/identity";
import { createToken } from "../tokens/mint";
import { tokensReaching } from "../tokens/reach";
import type { TokenScopeInput } from "../tokens/scope";
import { listScopeTree, type ScopeTreeTeam } from "../tokens/scope-tree";
import { memberScopeFor } from "../node-access/scope";
import { recordActivity } from "../activity";
import { listMyTeams } from "../teams";
import {
  requirePersonalSession,
  runWithIdentity,
} from "../../auth/request-context";
import {
  agentFromRedirect,
  isMcpAgentId,
  type McpAgentId,
} from "../../mcp/agent-ids";
import { UserError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export interface ConsentClientDTO {
  clientId: string;
  name: string;
  redirectOrigin: string | null;
  uri: string | null;
  icon: string | null;
}

const MAX_CLIENT_NAME = 40;

const CONSENT_FRESHNESS_MS = 5 * 60 * 1000;

async function assertFreshConsent(
  clientId: string,
  userId: string,
): Promise<void> {
  const row = (
    await getDb()
      .select({
        createdAt: oauthConsent.createdAt,
        updatedAt: oauthConsent.updatedAt,
      })
      .from(oauthConsent)
      .where(
        and(
          eq(oauthConsent.clientId, clientId),
          eq(oauthConsent.userId, userId),
        ),
      )
      .limit(1)
  )[0];
  const at = row?.updatedAt ?? row?.createdAt;
  if (!at || Date.now() - new Date(at).getTime() > CONSENT_FRESHNESS_MS)
    throw userError("tokens.mcp.approvalStale");
}

async function teamsOfNodes(input: TokenScopeInput): Promise<string[]> {
  const named = new Set([
    ...(input.projectIds ?? []),
    ...(input.folderIds ?? []),
    ...(input.appIds ?? []),
  ]);
  if (named.size === 0) return [];

  const db = getDb();
  const [projectRows, folderRows, appRows] = await Promise.all([
    input.projectIds?.length
      ? db
          .select({ teamId: projectsTable.teamId })
          .from(projectsTable)
          .where(inArray(projectsTable.id, input.projectIds))
      : [],
    input.folderIds?.length
      ? db
          .select({ teamId: foldersTable.teamId })
          .from(foldersTable)
          .where(inArray(foldersTable.id, input.folderIds))
      : [],
    input.appIds?.length
      ? db
          .select({ teamId: appsTable.teamId })
          .from(appsTable)
          .where(inArray(appsTable.id, input.appIds))
      : [],
  ]);
  const found = [...projectRows, ...folderRows, ...appRows];
  if (found.length !== named.size) throw userError("tokens.mcp.nodesGone");
  return [...new Set(found.map((r) => r.teamId))];
}

async function assertMayConnect(teamId: string, userId: string): Promise<void> {
  const membership = await membershipFor(userId, teamId);
  if (!membership || !membership.capabilities.includes("manage_mcp"))
    throw userError("tokens.mcp.teamForbidden");
  const row = (
    await getDb()
      .select({ enabled: teamsTable.mcpEnabled })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1)
  )[0];
  if (!row?.enabled) throw userError("tokens.mcp.teamOff");
}

export async function listConnectableTeamIds(): Promise<string[]> {
  const user = await assertUser();
  const rows = await getDb()
    .select({ id: teamsTable.id, enabled: teamsTable.mcpEnabled })
    .from(teamsTable)
    .innerJoin(
      membershipsTable,
      and(
        eq(membershipsTable.teamId, teamsTable.id),
        eq(membershipsTable.userId, user.id),
      ),
    );
  const ids = await Promise.all(
    rows.map(async (t) => {
      if (!t.enabled) return null;
      const m = await membershipFor(user.id, t.id).catch(() => null);
      return m?.capabilities.includes("manage_mcp") ? t.id : null;
    }),
  );
  return ids.filter((id): id is string => id !== null);
}

/** What the consent screen shows: the active team, or another connectable one when that is closed to the person. */
export async function consentScope(
  connectableTeamIds: string[],
): Promise<{ activeTeamId: string; tree: ScopeTreeTeam[] }> {
  const here = async () => ({
    activeTeamId: await requireActiveTeamId(),
    tree: await listScopeTree(),
  });
  try {
    return await here();
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    const { id: userId } = await assertUser();
    for (const teamId of connectableTeamIds) {
      if ((await memberScopeFor(userId, teamId)) != null) continue;
      const sessionId = (await currentSessionId()) ?? undefined;
      return runWithIdentity({ userId, teamId, sessionId }, here);
    }
    throw e;
  }
}

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export async function getOAuthClientForConsent(
  clientId: string,
  redirectUri?: string | null,
): Promise<ConsentClientDTO | null> {
  await assertUser();
  const row = (
    await getDb()
      .select({
        clientId: oauthClient.clientId,
        name: oauthClient.name,
        uri: oauthClient.uri,
        icon: oauthClient.icon,
        disabled: oauthClient.disabled,
        redirectUris: oauthClient.redirectUris,
      })
      .from(oauthClient)
      .where(eq(oauthClient.clientId, clientId))
      .limit(1)
  )[0];
  if (!row || row.disabled) return null;
  return {
    clientId: row.clientId,
    name: (row.name ?? "This app").slice(0, 80),
    // A client may register several origins: name the one THIS request returns to (the signed query binds it).
    redirectOrigin: originOf(
      redirectUri === undefined ? row.redirectUris?.[0] : redirectUri,
    ),
    uri: row.uri ?? null,
    icon: row.icon ?? null,
  };
}

interface AuthorizeMcpClientInput extends TokenScopeInput {
  clientId: string;
  capabilities?: Capability[];
  expectedTeamId?: string;
}

export async function mintMcpConnection(
  input: AuthorizeMcpClientInput,
): Promise<{ tokenId: string }> {
  requirePersonalSession("connecting an AI client");
  const { id: userId } = await assertUser();
  const teamId = await requireActiveTeamId();
  await requireTeamWide("connecting an AI client");

  if (input.expectedTeamId && input.expectedTeamId !== teamId)
    throw userError("tokens.mcp.teamChanged");

  const client = await getOAuthClientForConsent(input.clientId);
  if (!client) throw userError("tokens.mcp.unknownClient");

  await assertFreshConsent(input.clientId, userId);

  const nodeTeams = await teamsOfNodes(input);
  const named = [...new Set([...(input.teamIds ?? []), ...nodeTeams])];
  for (const t of named) await assertMayConnect(t, userId);
  const granted = named.length ? named : await listConnectableTeamIds();
  if (granted.length === 0) throw userError("tokens.mcp.noTeams");

  const { token } = await createToken({
    name: client.name.slice(0, MAX_CLIENT_NAME),
    capabilities: input.capabilities,
    teamIds: input.teamIds,
    projectIds: input.projectIds,
    folderIds: input.folderIds,
    appIds: input.appIds,
  });

  // The old connection goes only once the new one is valid, and in the same step it takes over.
  await getDb().transaction(async (tx) => {
    await tx
      .delete(apiTokens)
      .where(
        and(
          eq(apiTokens.oauthClientId, input.clientId),
          eq(apiTokens.userId, userId),
          ne(apiTokens.id, token.id),
        ),
      );
    await tx
      .update(apiTokens)
      .set({
        oauthClientId: input.clientId,
        mcpAgent: agentFromRedirect(client.redirectOrigin),
      })
      .where(eq(apiTokens.id, token.id));
  });

  const actor = (await assertUser()).name;
  for (const t of granted)
    await recordActivity(
      "mcp",
      activityText("tokens.mcpConnected", { name: client.name }),
      actor,
      null,
      t,
    );

  return { tokenId: token.id };
}

export interface McpTeamDTO {
  id: string;
  name: string;
  slug: string;
  mcpEnabled: boolean;
  canConnect: boolean;
}

export async function listMcpTeams(): Promise<McpTeamDTO[]> {
  const user = await assertUser();
  const mine = await listMyTeams();
  if (mine.length === 0) return [];
  const [allowed, switches] = await Promise.all([
    teamsWhereUserHolds(user.id, "manage_mcp"),
    getDb()
      .select({ id: teamsTable.id, enabled: teamsTable.mcpEnabled })
      .from(teamsTable)
      .where(
        inArray(
          teamsTable.id,
          mine.map((t) => t.id),
        ),
      ),
  ]);
  const enabled = new Map(switches.map((r) => [r.id, r.enabled]));
  return mine.map((t) => ({
    id: t.id,
    name: t.name,
    slug: t.slug,
    mcpEnabled: enabled.get(t.id) ?? false,
    canConnect: allowed.has(t.id),
  }));
}

export interface MyMcpAgentDTO {
  id: string;
  name: string;
  agent: McpAgentId | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  viaSignIn: boolean;
}

// The caller's own agents that reach the active team: tokens are personal, so never anyone else's.
export async function listMyMcpAgents(): Promise<MyMcpAgentDTO[]> {
  const teamId = await requireActiveTeamId();
  const { id: userId } = await assertUser();
  const ids = (await tokensReaching(teamId))
    .filter((t) => t.mcp && t.userId === userId)
    .map((t) => t.id);
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select(AGENT_COLUMNS)
    .from(apiTokens)
    .where(and(inArray(apiTokens.id, ids), eq(apiTokens.userId, userId)))
    .orderBy(desc(apiTokens.createdAt));
  return rows.map(toAgentDTO);
}

// Every agent the caller connected, whatever teams it reaches: the account page belongs to no team.
export async function listAllMyMcpAgents(): Promise<MyMcpAgentDTO[]> {
  const { id: userId } = await assertUser();
  const rows = await getDb()
    .select(AGENT_COLUMNS)
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        or(
          isNotNull(apiTokens.oauthClientId),
          isNotNull(apiTokens.mcpLastUsedAt),
        ),
      ),
    )
    .orderBy(desc(apiTokens.createdAt));
  const now = Date.now();
  return rows
    .filter((r) => !(r.expiresAt && Date.parse(r.expiresAt) <= now))
    .map(toAgentDTO);
}

// How many agents, everyone's, reach the active team: a number, never whose.
export async function countTeamMcpAgents(): Promise<number> {
  const teamId = await requireActiveTeamId();
  return (await tokensReaching(teamId)).filter((t) => t.mcp).length;
}

const AGENT_COLUMNS = {
  id: apiTokens.id,
  name: apiTokens.name,
  agent: apiTokens.mcpAgent,
  lastUsedAt: apiTokens.lastUsedAt,
  mcpLastUsedAt: apiTokens.mcpLastUsedAt,
  expiresAt: apiTokens.expiresAt,
  oauthClientId: apiTokens.oauthClientId,
};

function toAgentDTO(r: {
  id: string;
  name: string;
  agent: string | null;
  lastUsedAt: string | null;
  mcpLastUsedAt: string | null;
  expiresAt: string | null;
  oauthClientId: string | null;
}): MyMcpAgentDTO {
  return {
    id: r.id,
    name: r.name,
    agent: isMcpAgentId(r.agent) ? r.agent : null,
    lastUsedAt: r.mcpLastUsedAt ?? r.lastUsedAt,
    expiresAt: r.expiresAt,
    viaSignIn: r.oauthClientId !== null,
  };
}

export async function countMcpAgents(): Promise<number> {
  return (await listMyMcpAgents()).length;
}

export async function mcpTokenConnected(tokenId: string): Promise<boolean> {
  const user = await assertUser();
  const rows = await getDb()
    .select({ mcpLastUsedAt: apiTokens.mcpLastUsedAt })
    .from(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, user.id)))
    .limit(1);
  return !!rows[0]?.mcpLastUsedAt;
}
