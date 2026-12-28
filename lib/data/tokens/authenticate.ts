import "server-only";

import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { prepared } from "../../db/prepared";
import {
  apiTokens,
  apiTokenCapabilities,
} from "../../db/schema/control-plane/api-tokens";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { oauthAccessToken, oauthClient } from "../../db/schema/auth";
import { OAUTH_ACCESS_TOKEN_PREFIX } from "../../auth/oauth-metadata";
import { nowIso } from "../../ids";
import {
  membershipFor,
  teamsForUser,
  teamsWhereUserHolds,
} from "../../membership";
import { TeamUnavailableError } from "../../team-path";
import { sha256Hex } from "../../crypto";
import { sweepStale } from "../../stale-sweep";
import type { Capability } from "../../types/identity";
import { type RequestIdentity } from "../../auth/request-context";
import { inCatalogOrder } from "./listing";
import { loadScope } from "./scope";
import { tokenReach } from "./reach";
import type { McpAgentId } from "../../mcp/agent-ids";

interface TokenRow {
  id: string;
  userId: string;
  instanceAdmin: boolean;
  scoped: boolean;
  expiresAt: string | null;
  oauthClientId: string | null;
  suspended: boolean;
}

const TOKEN_ROW_COLUMNS = {
  id: apiTokens.id,
  userId: apiTokens.userId,
  instanceAdmin: apiTokens.instanceAdmin,
  scoped: apiTokens.scoped,
  expiresAt: apiTokens.expiresAt,
  oauthClientId: apiTokens.oauthClientId,
  suspended: usersTable.suspended,
} as const;

export async function authenticateToken(
  raw: string,
  teamHint?: string | null,
  // An OAuth access token is issued for /api/mcp, so every other door refuses it.
  { oauth = false }: { oauth?: boolean } = {},
): Promise<RequestIdentity | null> {
  if (!oauth && raw.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) return null;
  const row = await tokenRowFor(raw);
  return row ? identityForTokenRow(row, teamHint) : null;
}

async function tokenRowFor(raw: string): Promise<TokenRow | null> {
  if (raw.startsWith("deplo_")) {
    const rows = await prepared("token-by-hash", (db) =>
      db
        .select(TOKEN_ROW_COLUMNS)
        .from(apiTokens)
        .innerJoin(usersTable, eq(usersTable.id, apiTokens.userId))
        .where(eq(apiTokens.tokenHash, sql.placeholder("hash")))
        .limit(1),
    ).execute({ hash: sha256Hex(raw) });
    return rows[0] ?? null;
  }
  if (raw.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) return oauthTokenRow(raw);
  return null;
}

/** The suspended or closing team a live token's owner belongs to, named by `teamHint` when given; null when none. */
export async function suspendedTeamOfToken(
  raw: string,
  teamHint?: string | null,
): Promise<string | null> {
  const row = await tokenRowFor(raw);
  if (!row || row.suspended) return null;
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return null;
  const scope = row.scoped ? await loadScope(row.id) : null;
  const [hit] = await getDb()
    .select({ id: teamsTable.id })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(
      and(
        eq(membershipsTable.userId, row.userId),
        isNotNull(teamsTable.suspendedAt),
        scope ? inArray(teamsTable.id, scope.teamIds) : undefined,
        teamHint
          ? or(eq(teamsTable.id, teamHint), eq(teamsTable.slug, teamHint))
          : undefined,
      ),
    )
    .limit(1);
  return hit?.id ?? null;
}

// A background job started by a token re-resolves it each pass, so revoking or narrowing it stops the job.
export async function identityForTokenId(
  tokenId: string,
  teamId: string,
): Promise<RequestIdentity | null> {
  const [row] = await getDb()
    .select(TOKEN_ROW_COLUMNS)
    .from(apiTokens)
    .innerJoin(usersTable, eq(usersTable.id, apiTokens.userId))
    .where(eq(apiTokens.id, tokenId))
    .limit(1);
  const identity = row
    ? await identityForTokenRow(row, teamId).catch((e: unknown) => {
        if (e instanceof TeamUnavailableError) return null;
        throw e;
      })
    : null;
  return identity?.teamId === teamId ? identity : null;
}

async function oauthTokenRow(raw: string): Promise<TokenRow | null> {
  const hash = sha256Hex(raw.slice(OAUTH_ACCESS_TOKEN_PREFIX.length));
  const rows = await getDb()
    .select(TOKEN_ROW_COLUMNS)
    .from(oauthAccessToken)
    .innerJoin(
      apiTokens,
      and(
        eq(apiTokens.oauthClientId, oauthAccessToken.clientId),
        eq(apiTokens.userId, oauthAccessToken.userId),
      ),
    )
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthAccessToken.clientId))
    .innerJoin(usersTable, eq(usersTable.id, apiTokens.userId))
    .where(
      and(
        eq(oauthAccessToken.token, hash),
        gt(oauthAccessToken.expiresAt, new Date()),
        // RFC 7009 revocation stamps the row rather than deleting it.
        isNull(oauthAccessToken.revoked),
        // The plugin's own token lookup skips this, so a disabled client's credential would keep resolving.
        or(isNull(oauthClient.disabled), eq(oauthClient.disabled, false)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

const STAMP_EVERY_MS = 60_000;
/** ponytail: process-local; a second control plane stamps on its own clock, which is fine. */
const stampedAt = new Map<string, number>();

async function identityForTokenRow(
  match: TokenRow,
  teamHint?: string | null,
): Promise<RequestIdentity | null> {
  // Expiry before the team is picked, before the membership read, before the usage stamp: that order is the guarantee.
  if (match.expiresAt && Date.parse(match.expiresAt) <= Date.now()) return null;
  // Suspending revokes sessions only, so a suspended owner's token must stop here.
  if (match.suspended) return null;
  const scope = match.scoped ? await loadScope(match.id) : null;

  // Fail closed: the token acts only in teams where its owner is still a member holding manage_tokens.
  const mine = await tokenReach(match.userId);
  let reachable = scope
    ? mine.filter((t) => scope.teamIds.includes(t.id))
    : mine;
  // A team's MCP switch and its owner's manage_mcp bind the credentials minted through it on every door, not only /api/mcp.
  if (match.oauthClientId && reachable.length > 0) {
    const [offRows, connectable] = await Promise.all([
      getDb()
        .select({ id: teamsTable.id })
        .from(teamsTable)
        .where(
          and(
            inArray(
              teamsTable.id,
              reachable.map((t) => t.id),
            ),
            eq(teamsTable.mcpEnabled, false),
          ),
        ),
      teamsWhereUserHolds(match.userId, "manage_mcp"),
    ]);
    const off = new Set(offRows.map((r) => r.id));
    reachable = reachable.filter(
      (t) => !off.has(t.id) && connectable.has(t.id),
    );
  }
  if (reachable.length === 0) return null;
  const named = (t: { id: string; slug: string }) =>
    t.id === teamHint || t.slug === teamHint;
  const picked = teamHint ? reachable.find(named) : reachable[0];
  if (!picked)
    throw new TeamUnavailableError(
      (await teamsForUser(match.userId)).some(named)
        ? `This token cannot act in team "${teamHint}": it was not given that team, its user cannot manage API tokens or connect AI agents there, or the team turned AI agents off.`
        : `This token's user is not a member of team "${teamHint}". Ask an admin of that team to add them, or leave the team out to act in the token's own team.`,
    );

  if (!(await membershipFor(match.userId, picked.id))) return null;

  const caps = await prepared("token-capabilities", (db) =>
    db
      .select({ capability: apiTokenCapabilities.capability })
      .from(apiTokenCapabilities)
      .where(eq(apiTokenCapabilities.tokenId, sql.placeholder("id"))),
  ).execute({ id: match.id });

  const now = Date.now();
  if ((stampedAt.get(match.id) ?? 0) < now - STAMP_EVERY_MS) {
    stampedAt.set(match.id, now);
    sweepStale(stampedAt, (t) => t, STAMP_EVERY_MS, now);
    void getDb()
      .update(apiTokens)
      .set({ lastUsedAt: nowIso() })
      .where(eq(apiTokens.id, match.id))
      .catch(() => {});
  }

  return {
    userId: match.userId,
    teamId: picked.id,
    token: {
      id: match.id,
      capabilities: inCatalogOrder(caps.map((c) => c.capability as Capability)),
      scope,
      instanceAdmin: match.instanceAdmin && !match.scoped,
      ...(match.oauthClientId && { mcp: true }),
    },
  };
}

// `agent` only fills a blank: what the wizard recorded is exact, a client's own name is a guess.
export function stampMcpUse(
  tokenId: string,
  agent?: McpAgentId | null,
): Promise<void> {
  return getDb()
    .update(apiTokens)
    .set({
      mcpLastUsedAt: nowIso(),
      ...(agent && {
        mcpAgent: sql`coalesce(${apiTokens.mcpAgent}, ${agent})`,
      }),
    })
    .where(eq(apiTokens.id, tokenId))
    .then(() => {})
    .catch(() => {});
}
