import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apiTokens } from "../../db/schema/control-plane/api-tokens";
import { membershipFor } from "../../membership";
import { withinActor } from "../roles/member-capabilities";
import { boundedBy } from "../../membership-shared";
import type { Capability, Membership } from "../../types/identity";
import { currentIdentity } from "../../auth/request-context";
import { type ResolvedScope } from "./scope";
import { userError } from "../../i18n/user-error";

export function assertScopeWithinActingToken(
  scope: ResolvedScope,
  scoped: boolean,
): void {
  const actingScope = currentIdentity()?.token?.scope;
  if (!actingScope) return;
  if (!scoped) throw userError("tokens.acting.unscoped");
  const outside = scope.teamsReached.filter(
    (t) => !actingScope.teamIds.includes(t),
  );
  if (outside.length > 0) throw userError("tokens.acting.teamOutside");
}

export async function ownerCeiling(
  userId: string,
  caps: Capability[] | undefined,
  reach: string[],
): Promise<Capability[]> {
  if (reach.length === 0) throw userError("tokens.noTeams");
  const held = new Set<Capability>();
  for (const teamId of reach) {
    const m = await membershipFor(userId, teamId).catch(() => null);
    if (m) for (const c of m.capabilities) held.add(c);
  }
  const acting = currentIdentity()?.token;
  const ceiling = acting
    ? boundedBy([...held], acting.capabilities)
    : [...held];
  return withinActor(caps, { capabilities: ceiling } as Membership, "token");
}

// listTokens already hides its owner's other credentials, and a write must not reach what a read may not name.
export function requireOwnOrSession(tokenId: string): void {
  const acting = currentIdentity()?.token;
  if (acting && acting.id !== tokenId) throw userError("tokens.notFound");
}

// A connected client dies with its revoke and the team MCP switch; a token it minted would outlive both.
export async function refuseConnectedClient(): Promise<void> {
  const acting = currentIdentity()?.token;
  if (!acting) return;
  const row = (
    await getDb()
      .select({ oauthClientId: apiTokens.oauthClientId })
      .from(apiTokens)
      .where(eq(apiTokens.id, acting.id))
      .limit(1)
  )[0];
  if (row?.oauthClientId) throw userError("tokens.acting.connectedClient");
}

export async function assertExpiryWithinActingToken(
  expiresAt: string | null | undefined,
): Promise<void> {
  if (expiresAt === undefined) return;
  const own = await actingTokenExpiry();
  if (!own) return;
  if (expiresAt === null || Date.parse(expiresAt) > Date.parse(own))
    throw userError("tokens.acting.expiry");
}

export async function actingTokenExpiry(): Promise<string | null> {
  const acting = currentIdentity()?.token;
  if (!acting) return null;
  return (
    (
      await getDb()
        .select({ expiresAt: apiTokens.expiresAt })
        .from(apiTokens)
        .where(eq(apiTokens.id, acting.id))
        .limit(1)
    )[0]?.expiresAt ?? null
  );
}
