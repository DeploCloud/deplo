import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  apiTokens,
  apiTokenCapabilities,
  apiTokenTeams,
  apiTokenProjects,
  apiTokenFolders,
  apiTokenApps,
} from "../../db/schema/control-plane/api-tokens";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { assertUser } from "../../auth/current-user";
import { sha256Hex, randomToken } from "../../crypto";
import type { Capability } from "../../types/identity";
import { type ApiTokenDTO } from "./listing";
import { namedTeams, tokenReach } from "./reach";
import {
  resolveScopeInput,
  validateScope,
  writeScope,
  type ResolvedScope,
  type TokenScopeInput,
} from "./scope";
import {
  actingTokenExpiry,
  assertExpiryWithinActingToken,
  assertScopeWithinActingToken,
  ownerCeiling,
  refuseConnectedClient,
  requireOwnOrSession,
} from "./acting-token";
import { trail } from "./activity-trail";
import { isMcpAgentId } from "../../mcp/agent-ids";
import { getMcpSettings } from "../mcp-settings";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

const MAX_NAME = 40;

function cleanTokenName(raw: string): string {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!name) throw userError("tokens.nameRequired");
  if (name.length > MAX_NAME)
    throw userError("tokens.nameTooLong", { max: MAX_NAME });
  return name;
}

async function reachOf(
  scope: ResolvedScope,
  userId: string,
): Promise<string[]> {
  return scope.teamsReached.length > 0
    ? scope.teamsReached
    : (await tokenReach(userId)).map((t) => t.id);
}

export const DEFAULT_TOKEN_DAYS = 90;

/** A fresh `deplo_` secret, its display prefix and the hash that authenticates it. */
export function mintSecret(): {
  raw: string;
  prefix: string;
  tokenHash: string;
} {
  const raw = `deplo_${randomToken(24)}`;
  return { raw, prefix: raw.slice(0, 12), tokenHash: sha256Hex(raw) };
}

export async function defaultExpiry(): Promise<string> {
  const ninety = Date.now() + DEFAULT_TOKEN_DAYS * 24 * 60 * 60 * 1000;
  // A token minted by a token never outlives it, so the default is the sooner of the two.
  const parent = await actingTokenExpiry();
  const at = parent ? Math.min(ninety, Date.parse(parent)) : ninety;
  return new Date(at).toISOString();
}

export function cleanExpiry(raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  const at = Date.parse(value);
  if (Number.isNaN(at)) throw userError("tokens.expiry.invalid");
  if (at <= Date.now()) throw userError("tokens.expiry.past");
  return new Date(at).toISOString();
}

export async function createToken(
  input: {
    name: string;
    capabilities?: Capability[];
    instanceAdmin?: boolean;
    expiresAt?: string | null;
    mcpAgent?: string;
  } & TokenScopeInput,
): Promise<{ raw: string; token: ApiTokenDTO }> {
  const { id: userId } = await assertUser();
  await refuseConnectedClient();
  const name = cleanTokenName(input.name);
  if (input.mcpAgent !== undefined && !isMcpAgentId(input.mcpAgent))
    throw userError("tokens.mcp.unknownAgent");
  // The connect wizard's order, held here too: an agent's token waits for the team's MCP switch.
  if (input.mcpAgent !== undefined && !(await getMcpSettings()).enabled)
    throw userError("tokens.mcp.off");
  const { scoped, instanceAdmin } = await validateScope(input);
  const expiresAt =
    input.expiresAt === undefined
      ? await defaultExpiry()
      : cleanExpiry(input.expiresAt);
  await assertExpiryWithinActingToken(expiresAt);
  const scope = await resolveScopeInput(input, userId);
  assertScopeWithinActingToken(scope, scoped);
  const reach = await reachOf(scope, userId);
  const capabilities = await ownerCeiling(userId, input.capabilities, reach);

  const { raw, prefix, tokenHash } = mintSecret();
  const id = newId("tok");
  const createdAt = nowIso();
  await getDb().transaction(async (tx) => {
    await tx.insert(apiTokens).values({
      id,
      userId,
      name,
      prefix,
      tokenHash,
      instanceAdmin,
      scoped,
      expiresAt,
      mcpAgent: input.mcpAgent ?? null,
      lastUsedAt: null,
      createdAt,
    });
    await tx
      .insert(apiTokenCapabilities)
      .values(capabilities.map((c) => ({ tokenId: id, capability: c })));
    await writeScope(tx, id, scope);
  });

  await trail(reach, activityText("tokens.created", { name }), "token_created");
  return {
    raw,
    token: {
      id,
      name,
      prefix,
      capabilities,
      scoped,
      teamIds: scope.teamIds,
      projectIds: scope.projectIds,
      folderIds: scope.folderIds,
      appIds: scope.appIds,
      teamsReached: await namedTeams(reach),
      instanceAdmin,
      oauthClientName: null,
      mcp: false,
      expiresAt,
      expired: false,
      lastUsedAt: null,
      createdAt,
    },
  };
}

export async function updateToken(
  input: {
    id: string;
    name: string;
    capabilities?: Capability[];
    instanceAdmin?: boolean;
    expiresAt?: string | null;
  } & TokenScopeInput,
): Promise<void> {
  const { id: userId } = await assertUser();
  requireOwnOrSession(input.id);
  await refuseConnectedClient();
  const name = cleanTokenName(input.name);
  const { scoped, instanceAdmin } = await validateScope(input);
  const expiresAt =
    input.expiresAt === undefined ? undefined : cleanExpiry(input.expiresAt);
  await assertExpiryWithinActingToken(expiresAt);
  const scope = await resolveScopeInput(input, userId);
  assertScopeWithinActingToken(scope, scoped);

  const db = getDb();
  // Read and gate before the transaction: these helpers query on their own connection, and pglite deadlocks inside one.
  const existing = (
    await db
      .select({ instanceAdmin: apiTokens.instanceAdmin })
      .from(apiTokens)
      .where(and(eq(apiTokens.id, input.id), eq(apiTokens.userId, userId)))
      .limit(1)
  )[0];
  if (!existing) throw userError("tokens.notFound");

  const reach = await reachOf(scope, userId);
  const capabilities = await ownerCeiling(userId, input.capabilities, reach);

  // Keeping the instance-admin bit alive is itself an instance-admin action.
  if (existing.instanceAdmin) await requireInstanceAdmin();

  await db.transaction(async (tx) => {
    await tx
      .update(apiTokens)
      .set({
        name,
        instanceAdmin,
        scoped,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      })
      .where(and(eq(apiTokens.id, input.id), eq(apiTokens.userId, userId)));
    await tx
      .delete(apiTokenCapabilities)
      .where(eq(apiTokenCapabilities.tokenId, input.id));
    await tx
      .insert(apiTokenCapabilities)
      .values(capabilities.map((c) => ({ tokenId: input.id, capability: c })));
    await tx.delete(apiTokenTeams).where(eq(apiTokenTeams.tokenId, input.id));
    await tx
      .delete(apiTokenProjects)
      .where(eq(apiTokenProjects.tokenId, input.id));
    await tx
      .delete(apiTokenFolders)
      .where(eq(apiTokenFolders.tokenId, input.id));
    await tx.delete(apiTokenApps).where(eq(apiTokenApps.tokenId, input.id));
    await writeScope(tx, input.id, scope);
  });

  await trail(reach, activityText("tokens.updated", { name }));
}
