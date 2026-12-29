import "server-only";

import { cache } from "@/lib/request-cache";
import { cookies } from "next/headers";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import { prepared } from "./db/prepared";
import {
  appGrants as appGrantsTable,
  folderGrants as folderGrantsTable,
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  projectGrants as projectGrantsTable,
} from "./db/schema/control-plane/access-control";
import { apps as appsTable } from "./db/schema/control-plane/apps";
import {
  teams as teamsTable,
  users as usersTable,
} from "./db/schema/control-plane/identity";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "./db/schema/control-plane/projects";
import { assertUser, getCurrentUser } from "./auth/current-user";
import {
  adminAwaitingTwoFactor,
  staffNeedsTwoFactor,
} from "./auth/staff-two-factor";
import {
  ALL_CAPABILITIES,
  type Capability,
  type Membership,
} from "./types/identity";
import { currentIdentity, narrowedScope } from "./auth/request-context";
import { requestIsHttps } from "./public-url";
import {
  ACTIVE_TEAM_COOKIE,
  ACTIVE_TEAM_TTL_SECONDS,
  TEAM_HEADER,
  pickActiveTeam,
} from "./team-path";
import { memberScopeFor, type NodeScope } from "./data/node-access/scope";
import { databases as databasesTable } from "./db/schema/control-plane/databases";
import { userError } from "./i18n/user-error";
import { teamBounds, withinBounds } from "./data/team-lifecycle/bounds";
import { getActiveTeamId } from "./membership/active-team";
import { assertMemberGates } from "./membership/member-gates";
import { missingCapability, permissionName } from "./membership/refusals";
import {
  aloneHeld,
  clampCapabilitiesToToken,
  extensionAlone,
  refuseNarrowedToken,
  tokenHoldsInstanceAdmin,
} from "./membership/token-clamp";

export { teamsWhereUserHolds, teamsForUser } from "./membership/teams";
export {
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
  twoFactorMandateForCurrentUser,
} from "./membership/member-gates";
export {
  clampCapabilitiesToToken,
  refuseNarrowedToken,
  extensionAlone,
  aloneCapabilities,
  aloneHeld,
} from "./membership/token-clamp";
export { getActiveTeamId } from "./membership/active-team";
export { missingCapability, permissionName } from "./membership/refusals";
export {
  memberExtensionGrants,
  userInstanceGrants,
} from "./membership/extension-grants";
export {
  canExposePorts,
  userMayConfigureTraefik,
  canConfigureTraefik,
  requireConfigureTraefik,
  requireExposePorts,
  canMountHostVolumes,
  userMayReachHost,
  requireMountHostVolumes,
  type PortHome,
} from "./membership/host-access";

export { capabilitiesForRole } from "./membership-shared";

export const membershipFor = cache(async function membershipFor(
  userId: string,
  teamId: string,
): Promise<Membership | null> {
  await assertMemberGates(userId, teamId);
  return ungatedMembership(userId, teamId);
});

/** Only to read someone else's access: their own sign-in gates are not the viewer's. */
export const ungatedMembership = cache(async function ungatedMembership(
  userId: string,
  teamId: string,
): Promise<Membership | null> {
  const rows = await prepared("membership-row", (db) =>
    db
      .select({
        id: membershipsTable.id,
        userId: membershipsTable.userId,
        teamId: membershipsTable.teamId,
        role: membershipsTable.role,
        createdAt: membershipsTable.createdAt,
      })
      .from(membershipsTable)
      .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
      .where(
        and(
          eq(membershipsTable.userId, sql.placeholder("userId")),
          eq(membershipsTable.teamId, sql.placeholder("teamId")),
          isNull(teamsTable.terminateAfter),
        ),
      )
      .limit(1),
  ).execute({ userId, teamId });
  const m = rows[0];
  if (!m) return null;
  const caps = (
    await prepared("membership-capabilities", (db) =>
      db
        .select({ capability: membershipCapabilitiesTable.capability })
        .from(membershipCapabilitiesTable)
        .where(
          eq(membershipCapabilitiesTable.membershipId, sql.placeholder("id")),
        ),
    ).execute({ id: m.id })
  )
    .map((r) => r.capability)
    .filter(isCapability);
  const bounds = await teamBounds(teamId);
  const held = clampCapabilitiesToToken(caps, userId, teamId);
  return {
    id: m.id,
    userId: m.userId,
    teamId: m.teamId,
    role: m.role as Membership["role"],
    // Bounded after the clamp: an extension's badge, which the clamp hands back, stays inside the team's bounds too.
    capabilities: withinBounds(held, bounds),
    ...(bounds.ceiling && {
      outsidePlan: held.filter((c) => !bounds.ceiling!.has(c)),
    }),
    createdAt: m.createdAt,
  };
});

export async function requireActiveTeamId(): Promise<string> {
  const teamId = await getActiveTeamId();
  if (!teamId) throw userError("access.noActiveTeam");
  const user = await getCurrentUser();
  // The twin of the guard in membershipFor, and both are needed: reads never go through membershipFor.
  if (user) await assertMemberGates(user.id, teamId);
  return teamId;
}

export interface ActiveMembership {
  // Null for an extension acting alone: a row's author is then its `*Extension` column (ADR-0053).
  userId: string | null;
  teamId: string;
  membership: Pick<Membership, "teamId" | "role" | "capabilities">;
}

interface PersonMembership extends ActiveMembership {
  userId: string;
  membership: Membership;
}

export async function requireMembership(): Promise<ActiveMembership> {
  const alone = extensionAlone();
  if (!alone) return requirePersonMembership();
  const teamId = await requireActiveTeamId();
  return {
    userId: null,
    teamId,
    membership: {
      teamId,
      role: "member",
      capabilities: (await aloneHeld(teamId)) ?? [],
    },
  };
}

/** The twin for what only a person does: an extension alone is refused, whatever its badge. */
export async function requirePersonMembership(): Promise<PersonMembership> {
  const user = await assertUser();
  const teamId = await requireActiveTeamId();
  const membership = await membershipFor(user.id, teamId);
  if (!membership) throw userError("access.notMember");
  return { userId: user.id, teamId, membership };
}

export async function hasCapability(cap: Capability): Promise<boolean> {
  return (await currentCapabilities()).includes(cap);
}

export async function currentCapabilities(): Promise<Capability[]> {
  const user = await getCurrentUser();
  const teamId = await getActiveTeamId();
  if (!teamId) return [];
  if (!user) return (await aloneHeld(teamId)) ?? [];
  return (await membershipFor(user.id, teamId))?.capabilities ?? [];
}

export const reachableCapabilities = cache(async (): Promise<Capability[]> => {
  const user = await getCurrentUser();
  const teamId = await getActiveTeamId();
  if (!teamId) return [];
  if (!user) return (await aloneHeld(teamId)) ?? [];
  const own = (await membershipFor(user.id, teamId))?.capabilities ?? [];
  if (own.length === 0) return [];

  const db = getDb();
  const [fromApps, fromFolders, fromProjects] = await Promise.all([
    db
      .selectDistinct({ capability: appGrantsTable.capability })
      .from(appGrantsTable)
      .innerJoin(appsTable, eq(appsTable.id, appGrantsTable.appId))
      .where(
        and(eq(appGrantsTable.userId, user.id), eq(appsTable.teamId, teamId)),
      ),
    db
      .selectDistinct({ capability: folderGrantsTable.capability })
      .from(folderGrantsTable)
      .innerJoin(foldersTable, eq(foldersTable.id, folderGrantsTable.folderId))
      .where(
        and(
          eq(folderGrantsTable.userId, user.id),
          eq(foldersTable.teamId, teamId),
        ),
      ),
    db
      .selectDistinct({ capability: projectGrantsTable.capability })
      .from(projectGrantsTable)
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, projectGrantsTable.projectId),
      )
      .where(
        and(
          eq(projectGrantsTable.userId, user.id),
          eq(projectsTable.teamId, teamId),
        ),
      ),
  ]);
  const granted = withinBounds(
    [...fromApps, ...fromFolders, ...fromProjects].map(
      (r) => r.capability as Capability,
    ),
    await teamBounds(teamId),
  );
  if (granted.length === 0) return own;
  const union = new Set<Capability>([
    ...own,
    // A node grant bypasses membershipFor, so the token clamp has to be applied here too.
    ...clampCapabilitiesToToken(granted, user.id, teamId),
  ]);
  return ALL_CAPABILITIES.filter((c) => union.has(c));
});

export async function hasCapabilityAnywhere(cap: Capability): Promise<boolean> {
  return (await reachableCapabilities()).includes(cap);
}

export async function requireCapability(
  cap: Capability,
): Promise<ActiveMembership> {
  return holding(await requireMembership(), cap);
}

export async function requirePersonCapability(
  cap: Capability,
): Promise<PersonMembership> {
  return holding(await requirePersonMembership(), cap);
}

async function holding<T extends ActiveMembership>(
  ctx: T,
  cap: Capability,
): Promise<T> {
  if (!ctx.membership.capabilities.includes(cap))
    throw await missingCapability(ctx.teamId, cap, () =>
      userError("access.permissionMissing", {
        permission: permissionName(cap),
      }),
    );
  return ctx;
}

export async function isInstanceAdmin(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user?.isInstanceAdmin) return false;
  return tokenHoldsInstanceAdmin();
}

export async function requireInstanceAdmin(): Promise<{ userId: string }> {
  const user = await assertUser();
  if (!user.isInstanceAdmin || !tokenHoldsInstanceAdmin()) {
    if (tokenHoldsInstanceAdmin() && (await adminAwaitingTwoFactor(user.id)))
      throw userError("access.staffTwoFactor");
    throw userError("access.instanceAdminOnly");
  }
  return { userId: user.id };
}

export async function requireTeamWide(what: string): Promise<void> {
  refuseNarrowedToken(what);
  if (!(await reachesWholeTeam()))
    throw userError("access.partOfTeam", { what });
}

export async function holdsTeamWideCapability(
  teamId: string,
  cap: Capability,
): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  const id = currentIdentity();
  if (id?.extension && id.teamId !== teamId) return false;
  const token = id?.token;
  if (token && !token.capabilities.includes(cap)) return false;
  const scope = token?.scope ?? id?.extension?.scope;
  if (scope && !scope.wholeTeamIds.includes(teamId)) return false;
  if ((await memberScopeFor(user.id, teamId)) != null) return false;
  try {
    const m = await membershipFor(user.id, teamId);
    return Boolean(m?.capabilities.includes(cap));
  } catch {
    return false;
  }
}

// The cookie-free twin, for a live stream re-checking the member who opened it long after the request.
export async function memberHoldsTeamWide(
  userId: string,
  teamId: string,
  cap: Capability,
): Promise<boolean> {
  try {
    const m = await membershipFor(userId, teamId);
    // `view` is the floor every member holds, stored or not.
    if (!m || (cap !== "view" && !m.capabilities.includes(cap))) return false;
    return (await memberScopeFor(userId, teamId)) == null;
  } catch {
    return false;
  }
}

const CAPABILITY_NAMES = new Set<string>(ALL_CAPABILITIES);
// membership_capabilities also holds the member's function permissions (ext.*), which are never a Capability.
const isCapability = (name: string): name is Capability =>
  CAPABILITY_NAMES.has(name);

export async function storedInstanceAdmin(userId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ isInstanceAdmin: usersTable.isInstanceAdmin })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return (
    Boolean(rows[0]?.isInstanceAdmin) && !(await staffNeedsTwoFactor(userId))
  );
}

type ResourceKind = "app" | "database" | "project";

/** Whether the member sees one resource of the team, by the same rules Deplo shows it to them with. */
export async function memberReachesResource(
  userId: string,
  teamId: string,
  kind: ResourceKind,
  id: string,
): Promise<boolean> {
  if (kind === "database") {
    // As loadDatabase reads it: a database is seen only with whole-team reach.
    const [row] = await getDb()
      .select({ id: databasesTable.id })
      .from(databasesTable)
      .where(and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)))
      .limit(1);
    return Boolean(row) && (await memberHoldsTeamWide(userId, teamId, "view"));
  }
  // Loaded late: node-access imports this module.
  const { nodeCapabilitiesFor } = await import("./data/node-access");
  return (await nodeCapabilitiesFor(userId, teamId, { kind, id })).length > 0;
}

export async function currentMemberScope(): Promise<NodeScope | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const teamId = await getActiveTeamId();
  if (!teamId) return null;
  if (await isInstanceAdmin()) return null;
  return memberScopeFor(user.id, teamId);
}

export async function reachesWholeTeam(): Promise<boolean> {
  if (narrowedScope()) return false;
  const user = await getCurrentUser();
  // Fail closed: the next caller will not prove a session first. Alone, the extension's reach is its team.
  if (!user) return extensionAlone() !== null;
  const teamId = await getActiveTeamId();
  if (!teamId) return false;
  return (await memberScopeFor(user.id, teamId)) == null;
}

export async function setActiveTeam(teamId: string): Promise<void> {
  const user = await assertUser();
  if (!(await membershipFor(user.id, teamId)))
    throw userError("access.notMember");
  const store = await cookies();
  store.set(ACTIVE_TEAM_COOKIE, teamId, {
    httpOnly: true,
    secure: await requestIsHttps(),
    sameSite: "lax",
    path: "/",
    maxAge: ACTIVE_TEAM_TTL_SECONDS,
  });
}
