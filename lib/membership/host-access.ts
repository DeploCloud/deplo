import "server-only";

import { eq } from "drizzle-orm";
import { assertUser, getCurrentUser } from "../auth/current-user";
import { currentIdentity, narrowedScope } from "../auth/request-context";
import { staffNeedsTwoFactor } from "../auth/staff-two-factor";
import { isOriginProfile } from "../data/origin/profile";
import {
  addressesOfApp,
  heldOn,
  portsNeedAddress,
  teamAddresses,
} from "../data/ip-pool/binding";
import { getDb } from "../db/client";
import { users as usersTable } from "../db/schema/control-plane/identity";
import { type ErrorKey, type ErrorParams, userError } from "../i18n/user-error";
import { getActiveTeamId } from "./active-team";
import { extensionAlone, tokenHoldsInstanceAdmin } from "./token-clamp";

// Re-reads the stored user because the grant flags are server-enforced only and never ride on PublicUser.
// For the caller, a token counts its user's admin only when minted with it, and a narrowed token holds neither.
async function hasGrant(
  user: { id: string } | null,
  flag: "canExposePorts" | "canMountHostVolumes",
  caller = true,
): Promise<boolean> {
  if (!user) return false;
  // The per-user flags stay on the person (ADR-0053 §4): an extension never reaches the host through them.
  if (caller && (narrowedScope() || currentIdentity()?.extension)) return false;
  const rows = await getDb()
    .select({
      isInstanceAdmin: usersTable.isInstanceAdmin,
      canExposePorts: usersTable.canExposePorts,
      canMountHostVolumes: usersTable.canMountHostVolumes,
    })
    .from(usersTable)
    .where(eq(usersTable.id, user.id))
    .limit(1);
  const raw = rows[0];
  const admin =
    raw?.isInstanceAdmin &&
    (!caller || tokenHoldsInstanceAdmin()) &&
    !(await staffNeedsTwoFactor(user.id));
  return Boolean(raw && (admin || raw[flag]));
}

/** The App or database (by id, "" for a new one) whose port it is, on its server. */
export type PortHome = { serverId: string; id: string };

export async function canExposePorts(on?: PortHome): Promise<boolean> {
  // Origin: the team's dedicated IP replaces the person's grant (decision 2026-12-25).
  if (await isOriginProfile()) return activeTeamHoldsAddress(on);
  return (
    (await hasGrant(await getCurrentUser(), "canExposePorts")) &&
    !(await closedToActiveTeam(on))
  );
}

async function closedToActiveTeam(on?: PortHome): Promise<boolean> {
  const teamId = on && (await getActiveTeamId());
  return Boolean(teamId) && portsNeedAddress({ ...on!, teamId: teamId! });
}

async function activeTeamHoldsAddress(on?: PortHome): Promise<boolean> {
  const teamId = await getActiveTeamId();
  if (!teamId) return false;
  if (!on) return (await teamAddresses(teamId)).length > 0;
  return (
    addressesOfApp(await heldOn(on.serverId), { id: on.id, teamId }).length > 0
  );
}

export async function userMayConfigureTraefik(
  userId: string,
  allowAdmin = true,
): Promise<boolean> {
  const [row] = await getDb()
    .select({
      admin: usersTable.isInstanceAdmin,
      granted: usersTable.canConfigureTraefik,
      suspended: usersTable.suspended,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!row || row.suspended) return false;
  if (row.granted) return true;
  return allowAdmin && row.admin && !(await staffNeedsTwoFactor(userId));
}

export async function canConfigureTraefik(): Promise<boolean> {
  if (narrowedScope() || currentIdentity()?.extension) return false;
  const user = await getCurrentUser();
  return Boolean(
    user && (await userMayConfigureTraefik(user.id, tokenHoldsInstanceAdmin())),
  );
}

export async function requireConfigureTraefik(): Promise<{ userId: string }> {
  const user = await assertUser();
  if (!(await canConfigureTraefik()))
    throw userError("access.configureTraefik");
  return { userId: user.id };
}

export async function requireExposePorts(
  on?: PortHome,
  needsAddress: ErrorKey = "apps.ports.needsDedicatedIp",
): Promise<void> {
  const hasOrigin = await isOriginProfile();
  // On a Deplo with Origin the address alone decides, so an extension acting alone passes with it too.
  const user = hasOrigin && extensionAlone() ? null : await assertUser();
  if (hasOrigin) {
    if (!(await activeTeamHoldsAddress(on))) throw userError(needsAddress);
  } else if (!(await hasGrant(user, "canExposePorts")))
    throw userError("access.publishPorts");
  else if (await closedToActiveTeam(on)) throw userError(needsAddress);
}

export async function canMountHostVolumes(): Promise<boolean> {
  return hasGrant(await getCurrentUser(), "canMountHostVolumes");
}

export async function userMayReachHost(userId: string): Promise<boolean> {
  return hasGrant({ id: userId }, "canMountHostVolumes", false);
}

export async function requireMountHostVolumes(
  reach?: ErrorParams[string],
): Promise<{ userId: string }> {
  const user = await assertUser();
  if (!(await hasGrant(user, "canMountHostVolumes")))
    throw reach
      ? userError("access.hostFolders.reach", { reach })
      : userError("access.hostFolders.add");
  return { userId: user.id };
}
