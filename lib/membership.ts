import "server-only";

import { cache } from "@/lib/request-cache";
import { cookies, headers } from "next/headers";
import { and, eq, isNull, like, sql } from "drizzle-orm";
import { getDb, type DbTx } from "./db/client";
import { prepared } from "./db/prepared";
import { holdsAPasskey, passkeyCountsForThisRequest } from "./passkey-policy";
import { teamAvatarUrl } from "./avatar";
import {
  appGrants as appGrantsTable,
  folderGrants as folderGrantsTable,
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  projectGrants as projectGrantsTable,
  teamRoles as teamRolesTable,
} from "./db/schema/control-plane/access-control";
import { apps as appsTable } from "./db/schema/control-plane/apps";
import { extensionUserGrants } from "./db/schema/control-plane/extensions";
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
import type { Team } from "./types/team";
import {
  CAPABILITY_META,
  PROJECT_SCOPED_CAPABILITIES,
  boundedBy,
} from "./membership-shared";
import {
  currentIdentity,
  narrowedScope,
  type ExtensionBadge,
} from "./auth/request-context";
import { requestIsHttps } from "./public-url";
import {
  ACTIVE_TEAM_COOKIE,
  ACTIVE_TEAM_TTL_SECONDS,
  TEAM_HEADER,
  pickActiveTeam,
} from "./team-path";
import { memberScopeFor, type NodeScope } from "./data/node-scope";
import { databases as databasesTable } from "./db/schema/control-plane/databases";
import { messagesFor } from "./i18n/catalog";
import { DEFAULT_LOCALE, type Locale } from "./i18n/locales";
import {
  translateError,
  UserError,
  userError,
  type ErrorKey,
} from "./i18n/user-error";
import {
  boundsRefusal,
  heldWithinBounds,
  teamBounds,
  withinBounds,
} from "./data/team-lifecycle/bounds";
import { isHostingProfile } from "./data/hosting/profile";
import {
  addressesOfApp,
  heldOn,
  portsNeedAddress,
  teamAddresses,
} from "./data/ip-pool/binding";

export {
  CAPABILITY_PRESETS,
  CAPABILITY_META,
  capabilitiesForRole,
  roleLabelForCapabilities,
} from "./membership-shared";

export const teamsWhereUserHolds = cache(async function teamsWhereUserHolds(
  userId: string,
  cap: Capability,
): Promise<Set<string>> {
  const rows = await prepared("teams-where-user-holds", (db) =>
    db
      .select({ teamId: membershipsTable.teamId })
      .from(membershipsTable)
      .innerJoin(
        membershipCapabilitiesTable,
        eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
      )
      .where(
        and(
          eq(membershipsTable.userId, sql.placeholder("userId")),
          eq(membershipCapabilitiesTable.capability, sql.placeholder("cap")),
          heldWithinBounds(
            membershipsTable.teamId,
            membershipCapabilitiesTable.capability,
          ),
        ),
      ),
  ).execute({ userId, cap });
  return new Set(rows.map((r) => r.teamId));
});

export const teamsForUser = cache(async (userId: string): Promise<Team[]> => {
  const rows = await prepared("teams-for-user", (db) =>
    db
      .select({
        id: teamsTable.id,
        name: teamsTable.name,
        slug: teamsTable.slug,
        plan: teamsTable.plan,
        founderUserId: teamsTable.founderUserId,
        image: teamsTable.image,
        createdAt: teamsTable.createdAt,
      })
      .from(teamsTable)
      .innerJoin(membershipsTable, eq(membershipsTable.teamId, teamsTable.id))
      .where(
        and(
          eq(membershipsTable.userId, sql.placeholder("userId")),
          // DEP-279: a team in closure is gone for its members, like one they are not in.
          isNull(teamsTable.terminateAfter),
        ),
      )
      .orderBy(teamsTable.createdAt, teamsTable.id),
  ).execute({ userId });
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    slug: t.slug,
    plan: t.plan as Team["plan"],
    founderUserId: t.founderUserId ?? null,
    avatarUrl: teamAvatarUrl(t.image),
    createdAt: t.createdAt,
  }));
});

export class PasswordChangeRequiredError extends UserError {
  constructor() {
    super("auth.setup.finishFirst");
    this.name = "PasswordChangeRequiredError";
  }
}

// Who asks for a second factor: a team, or one of its roles.
export type TwoFactorMandate = { team: string; role?: string | null };

function mandateName(m: TwoFactorMandate, inTeam = false) {
  return (locale: Locale): string =>
    m.role
      ? translateError(
          locale,
          inTeam
            ? "auth.twoFactor.mandate.roleInTeam"
            : "auth.twoFactor.mandate.role",
          { role: m.role, team: m.team },
        )
      : m.team;
}

export class TwoFactorRequiredError extends UserError {
  readonly reason: string;
  constructor(
    readonly teamId: string,
    mandate: TwoFactorMandate,
  ) {
    super("auth.twoFactor.required", { mandate: mandateName(mandate) });
    this.name = "TwoFactorRequiredError";
    this.reason = mandateName(mandate)(DEFAULT_LOCALE);
  }
}

const memberGates = cache(
  async (
    userId: string,
    teamId: string,
  ): Promise<{
    satisfied: boolean;
    mandate?: TwoFactorMandate;
    mustChangePassword?: boolean;
  }> => {
    const rows = await getDb()
      .select({
        mustChangePassword: usersTable.mustChangePassword,
        enrolled: usersTable.twoFactorEnabled,
        hasPasskey: holdsAPasskey(usersTable.id),
        teamRequires: teamsTable.requireTwoFactor,
        teamName: teamsTable.name,
        roleRequires: teamRolesTable.requireTwoFactor,
        roleName: teamRolesTable.name,
      })
      .from(membershipsTable)
      .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
      .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
      .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
      .where(
        and(
          eq(membershipsTable.userId, userId),
          eq(membershipsTable.teamId, teamId),
          isNull(teamsTable.terminateAfter),
        ),
      )
      .limit(1);
    const r = rows[0];
    if (!r) return { satisfied: true };
    if (r.mustChangePassword)
      return { satisfied: false, mustChangePassword: true };
    if (r.enrolled) return { satisfied: true };
    if (r.hasPasskey && (await passkeyCountsForThisRequest()))
      return { satisfied: true };
    if (r.roleRequires)
      return {
        satisfied: false,
        mandate: { team: r.teamName, role: r.roleName },
      };
    if (r.teamRequires)
      return { satisfied: false, mandate: { team: r.teamName } };
    return { satisfied: true };
  },
);

async function assertMemberGates(
  userId: string,
  teamId: string,
): Promise<void> {
  const { satisfied, mandate, mustChangePassword } = await memberGates(
    userId,
    teamId,
  );
  if (mustChangePassword) throw new PasswordChangeRequiredError();
  if (!satisfied) throw new TwoFactorRequiredError(teamId, mandate!);
}

export async function twoFactorMandateForCurrentUser(): Promise<
  ((locale: Locale) => string) | null
> {
  const user = await getCurrentUser();
  if (!user) return null;
  const rows = await getDb()
    .select({
      teamRequires: teamsTable.requireTwoFactor,
      teamName: teamsTable.name,
      roleRequires: teamRolesTable.requireTwoFactor,
      roleName: teamRolesTable.name,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        isNull(teamsTable.terminateAfter),
      ),
    );
  for (const r of rows) {
    if (r.roleRequires)
      return mandateName({ team: r.teamName, role: r.roleName }, true);
    if (r.teamRequires) return mandateName({ team: r.teamName });
  }
  return null;
}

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
  return {
    id: m.id,
    userId: m.userId,
    teamId: m.teamId,
    role: m.role as Membership["role"],
    // Bounded after the clamp: an extension's badge, which the clamp hands back, stays inside the team's bounds too.
    capabilities: withinBounds(clampToToken(caps, userId, teamId), bounds),
    ...(bounds.ceiling && {
      outsidePlan: ALL_CAPABILITIES.filter((c) => !bounds.ceiling!.has(c)),
    }),
    createdAt: m.createdAt,
  };
});

function clampToToken(
  caps: Capability[],
  userId: string,
  teamId: string,
): Capability[] {
  const id = currentIdentity();
  if (!id || id.userId !== userId) return caps;
  // On a click the badge decides, never the person's role (ADR-0053 §3, §6).
  if (id.extension) return badgeCapabilities(id.extension, id.teamId, teamId);
  if (!id.token || id.teamId !== teamId) return caps;
  const own = boundedBy(caps, id.token.capabilities);
  // Depth strips, breadth does not: a token holding this team WHOLLY keeps every capability it was given.
  return narrowedScope() ? boundedBy(own, PROJECT_SCOPED_CAPABILITIES) : own;
}

export const clampCapabilitiesToToken = clampToToken;

// A badge holds its one capability in the extension's own team, and nothing anywhere else.
function badgeCapabilities(
  badge: ExtensionBadge,
  badgeTeamId: string,
  teamId: string,
): Capability[] {
  if (badgeTeamId !== teamId || !badge.capability) return [];
  const own = [badge.capability];
  return narrowedScope() ? boundedBy(own, PROJECT_SCOPED_CAPABILITIES) : own;
}

/** An extension with nobody on the request: a cron, an event, a webhook. Its badge answers every gate. */
export function extensionAlone(): {
  teamId: string;
  badge: ExtensionBadge;
} | null {
  const id = currentIdentity();
  if (!id?.extension || id.userId !== undefined) return null;
  return { teamId: id.teamId, badge: id.extension };
}

/** What the extension's badge names in `teamId`, or null when a person is on the request. Its reach, not what it may do: see aloneHeld. */
export function aloneCapabilities(teamId: string): Capability[] | null {
  const alone = extensionAlone();
  return alone && badgeCapabilities(alone.badge, alone.teamId, teamId);
}

/** What the extension may do alone in `teamId`, or on one of its Apps: a suspended or closing team or App leaves it reading, like people; the ceiling does not bound it (decision 2026-12-25). */
export async function aloneHeld(
  teamId: string,
  appId?: string | null,
): Promise<Capability[] | null> {
  const caps = aloneCapabilities(teamId);
  if (!caps) return null;
  const bounds = await teamBounds(teamId);
  return withinBounds(caps, { ...bounds, ceiling: null }, appId);
}

export const getActiveTeamId = cache(async (): Promise<string | null> => {
  const user = await getCurrentUser();
  if (!user) {
    const alone = extensionAlone();
    // A badge with no Capability is in no team: many reads ask only for one.
    return alone?.badge.capability ? alone.teamId || null : null;
  }
  const teams = await teamsForUser(user.id);
  if (teams.length === 0) return null;
  const override = currentIdentity();
  if (override) {
    if (!teams.some((t) => t.id === override.teamId))
      throw new Error(
        "This request is scoped to a team the user no longer belongs to.",
      );
    return override.teamId;
  }
  const store = await cookies();
  return pickActiveTeam(
    teams,
    (await headers()).get(TEAM_HEADER),
    store.get(ACTIVE_TEAM_COOKIE)?.value,
  ).id;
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

export interface PersonMembership extends ActiveMembership {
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
    ...clampToToken(granted, user.id, teamId),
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

/** The refusal for a capability a member lacks: the team's or App's suspension or plan first, else `otherwise`. */
export async function missingCapability(
  teamId: string,
  cap: Capability,
  otherwise: () => UserError,
  appId?: string,
): Promise<UserError> {
  const why = await boundsRefusal(teamId, cap, appId);
  if (why === "suspended") return userError("teams.suspended.readOnly");
  if (why === "appSuspended") return userError("apps.suspended.readOnly");
  if (why === "notInPlan")
    return userError("access.notInPlan", { permission: permissionName(cap) });
  return otherwise();
}

// English names a permission inside its sentence; a translation quotes the label its picker shows.
export function permissionName(
  cap: Capability,
  english = CAPABILITY_META[cap].label.toLowerCase(),
) {
  return (locale: Locale): string =>
    locale === DEFAULT_LOCALE
      ? english
      : ((
          messagesFor(locale).permissions.caps as Record<
            string,
            { label: string } | undefined
          >
        )[cap]?.label ?? CAPABILITY_META[cap].label);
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

// Instance-admin is opt-in PER TOKEN, never inherited from the person holding it; an extension never holds it.
function tokenHoldsInstanceAdmin(): boolean {
  const id = currentIdentity();
  if (id?.extension) return false;
  return !id?.token || id.token.instanceAdmin;
}

/** Turns away only a token narrowed to part of the team, never a member who is. */
export function refuseNarrowedToken(what: string): void {
  if (narrowedScope())
    throw new Error(
      `This API token is limited to specific projects and can't access ${what}.`,
    );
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

/** The function permissions (ext.*) the member holds: their effective set, as a role edit or their own set wrote it. */
export async function memberExtensionGrants(
  userId: string,
  teamId: string,
  db: ReturnType<typeof getDb> | DbTx = getDb(),
): Promise<string[]> {
  const rows = await db
    .select({ name: membershipCapabilitiesTable.capability })
    .from(membershipsTable)
    .innerJoin(
      membershipCapabilitiesTable,
      eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
    )
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.teamId, teamId),
        like(membershipCapabilitiesTable.capability, "ext.%"),
        heldWithinBounds(
          membershipsTable.teamId,
          membershipCapabilitiesTable.capability,
        ),
      ),
    );
  return rows.map((r) => r.name);
}

/** The instance-reach function permissions given to this person, for every team. */
export async function userInstanceGrants(
  userId: string,
  tx?: DbTx,
): Promise<string[]> {
  const rows = await (tx ?? getDb())
    .select({ name: extensionUserGrants.permission })
    .from(extensionUserGrants)
    .where(eq(extensionUserGrants.userId, userId));
  return rows.map((r) => r.name);
}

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

export type ResourceKind = "app" | "database" | "project";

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
  // Hosting: the team's dedicated IP replaces the person's grant (decision 2026-12-25).
  if (await isHostingProfile()) return activeTeamHoldsAddress(on);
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
  const hosting = await isHostingProfile();
  // On a hosting Deplo the address alone decides, so an extension acting alone passes with it too.
  const user = hosting && extensionAlone() ? null : await assertUser();
  if (hosting) {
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
  reach?: string,
): Promise<{ userId: string }> {
  const user = await assertUser();
  if (!(await hasGrant(user, "canMountHostVolumes")))
    throw reach
      ? userError("access.hostFolders.reach", { reach })
      : userError("access.hostFolders.add");
  return { userId: user.id };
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
