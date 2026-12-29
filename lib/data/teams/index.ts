import "server-only";

import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { heldWithinBounds } from "../team-lifecycle/bounds";
import {
  currentIdentity,
  requirePersonalSession,
} from "../../auth/request-context";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { newId, nowIso } from "../../ids";
import { assertUser, getCurrentUser } from "../../auth/current-user";
import {
  requireActiveTeamId,
  requirePersonCapability,
  isInstanceAdmin,
  requireInstanceAdmin,
  setActiveTeam,
  teamsForUser,
  capabilitiesForRole,
  requireTeamWide,
  teamsWhereUserHolds,
  permissionName,
} from "../../membership";
import { recordActivity } from "../activity";
import { holdsAPasskey, meetsTwoFactorMandate } from "../../passkey-policy";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { isHostingProfile } from "../hosting/profile";
import { teamAvatarUrl } from "../../avatar";
import { isValidTeamAvatarValue } from "../../apps/avatar-shared";
import type { Team } from "../../types/team";
import { pickTeamSlug } from "../../team-path";

function rowToTeam(t: {
  id: string;
  name: string;
  slug: string;
  plan: string;
  founderUserId?: string | null;
  requireTwoFactor?: boolean;
  image?: string | null;
  createdAt: string;
}): Team {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    plan: t.plan as Team["plan"],
    founderUserId: t.founderUserId ?? null,
    requireTwoFactor: t.requireTwoFactor ?? false,
    avatarUrl: teamAvatarUrl(t.image),
    createdAt: t.createdAt,
  };
}

export async function getTeamIdentity(): Promise<
  Pick<Team, "id" | "name" | "slug" | "avatarUrl">
> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({
      id: teamsTable.id,
      name: teamsTable.name,
      slug: teamsTable.slug,
      image: teamsTable.image,
    })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  const t = rows[0];
  if (!t) throw new Error("No team");
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    avatarUrl: teamAvatarUrl(t.image),
  };
}

export async function myTeamSlugOwning(
  what: "app" | "database",
  key: string,
): Promise<string | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const rows =
    what === "app"
      ? await getDb()
          .select({ teamId: appsTable.teamId })
          .from(appsTable)
          .where(eq(appsTable.slug, key))
          .limit(1)
      : await getDb()
          .select({ teamId: databasesTable.teamId })
          .from(databasesTable)
          .where(eq(databasesTable.id, key))
          .limit(1);
  const owner = rows[0]?.teamId;
  if (!owner) return null;
  return (
    (await teamsForUser(user.id)).find((t) => t.id === owner)?.slug ?? null
  );
}

export async function teamSlugById(teamId: string): Promise<string | null> {
  const rows = await getDb()
    .select({ slug: teamsTable.slug })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  return rows[0]?.slug ?? null;
}

export async function getTeam(): Promise<Team> {
  await requireTeamWide("team settings");
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select()
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  const t = rows[0];
  if (!t) throw new Error("No team");
  return rowToTeam(t);
}

const TEAM_SETTINGS_CAPS = [
  "manage_team",
  "manage_members",
  "manage_roles",
  "delete_team",
];

export async function listMyTeams(): Promise<
  (Team & { role: string; memberCount: number; canManage: boolean })[]
> {
  const user = await assertUser();
  const db = getDb();
  const id = currentIdentity();
  const token = id?.token;
  const allowed = token
    ? await teamsWhereUserHolds(user.id, "manage_tokens")
    : null;
  const teams = (await teamsForUser(user.id)).filter(
    (t) =>
      (!id?.extension || t.id === id.teamId) &&
      (!token ||
        ((!token.scope || token.scope.teamIds.includes(t.id)) &&
          allowed!.has(t.id))),
  );
  if (teams.length === 0) return [];

  const mine = await db
    .select({
      teamId: membershipsTable.teamId,
      role: membershipsTable.role,
      switcherPosition: membershipsTable.switcherPosition,
    })
    .from(membershipsTable)
    .where(eq(membershipsTable.userId, user.id));
  const roleByTeam = new Map(mine.map((m) => [m.teamId, m.role]));
  const positionByTeam = new Map(
    mine.map((m) => [m.teamId, m.switcherPosition]),
  );

  const manageable = await db
    .select({ teamId: membershipsTable.teamId })
    .from(membershipCapabilitiesTable)
    .innerJoin(
      membershipsTable,
      eq(membershipsTable.id, membershipCapabilitiesTable.membershipId),
    )
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        inArray(membershipCapabilitiesTable.capability, TEAM_SETTINGS_CAPS),
        heldWithinBounds(
          membershipsTable.teamId,
          membershipCapabilitiesTable.capability,
        ),
      ),
    );
  const canManageTeam = new Set(manageable.map((m) => m.teamId));

  const counts = await db
    .select({ teamId: membershipsTable.teamId, n: count() })
    .from(membershipsTable)
    .where(
      inArray(
        membershipsTable.teamId,
        teams.map((t) => t.id),
      ),
    )
    .groupBy(membershipsTable.teamId);
  const countByTeam = new Map(counts.map((c) => [c.teamId, Number(c.n)]));

  return teams
    .map((t) => ({
      ...t,
      role: roleByTeam.get(t.id) ?? "member",
      memberCount: countByTeam.get(t.id) ?? 0,
      canManage: canManageTeam.has(t.id),
    }))
    .sort((a, b) => {
      const pa = positionByTeam.get(a.id);
      const pb = positionByTeam.get(b.id);
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return pa - pb;
    });
}

export async function listAllTeamsForAdmin(): Promise<Team[]> {
  await requireInstanceAdmin();
  const rows = await getDb()
    .select()
    .from(teamsTable)
    .orderBy(asc(teamsTable.name));
  return rows.map(rowToTeam);
}

export async function updateTeam(input: {
  name?: string;
  requireTwoFactor?: boolean;
}): Promise<Team> {
  const { teamId, userId } = await requirePersonCapability("manage_team");
  const name = input.name?.trim();
  if (name !== undefined && !name) throw userError("teams.nameRequired");
  if (input.requireTwoFactor && !(await meetsTwoFactorMandate(userId)))
    throw userError("teams.twoFactorSelfFirst");
  const updated = await getDb().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1);
    const t = rows[0];
    if (!t) throw new Error("No team");
    const nextName = name ?? t.name;
    const requireTwoFactor = input.requireTwoFactor ?? t.requireTwoFactor;
    await tx
      .update(teamsTable)
      .set({ name: nextName, requireTwoFactor })
      .where(eq(teamsTable.id, t.id));
    return {
      team: rowToTeam({ ...t, name: nextName, requireTwoFactor }),
      policyChanged: requireTwoFactor !== t.requireTwoFactor,
    };
  });
  if (updated.policyChanged)
    await recordActivity(
      "security",
      activityText(
        updated.team.requireTwoFactor
          ? "teams.twoFactorRequired"
          : "teams.twoFactorOptional",
      ),
      (await assertUser()).name,
      null,
      teamId,
      "two_factor_policy_changed",
    );
  return updated.team;
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function renameTeam(
  teamId: string,
  rawName: string,
  opts: { actor: string },
): Promise<void> {
  const name = rawName.trim();
  if (!name) throw userError("teams.nameRequired");
  const from = await getDb().transaction(async (tx) => {
    const [team] = await tx
      .select({ name: teamsTable.name })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .for("update");
    if (!team) throw userError("teams.notFound");
    await tx.update(teamsTable).set({ name }).where(eq(teamsTable.id, teamId));
    return team.name;
  });
  if (from === name) return;
  await recordActivity(
    "instance",
    activityText("teams.renamed", { from, to: name }),
    opts.actor,
    null,
    teamId,
  );
}

export async function updateTeamAvatar(image: string | null): Promise<Team> {
  const { teamId } = await requirePersonCapability("manage_team");
  const next = image?.trim() || null;
  if (next && !isValidTeamAvatarValue(next))
    throw userError("account.pictureUnsupported");

  const rows = await getDb()
    .update(teamsTable)
    .set({ image: next })
    .where(
      and(
        eq(teamsTable.id, teamId),
        sql`${teamsTable.image} is distinct from ${next}`,
      ),
    )
    .returning();

  if (rows[0])
    await recordActivity(
      "member",
      activityText(next ? "teams.pictureChanged" : "teams.pictureRemoved"),
      (await assertUser()).name,
      null,
      teamId,
    );

  if (rows[0]) return rowToTeam(rows[0]);
  const current = await getDb()
    .select()
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (!current[0]) throw new Error("No team");
  return rowToTeam(current[0]);
}

export async function reorderMyTeams(orderedIds: string[]): Promise<void> {
  const user = await assertUser();
  requirePersonalSession("your team order");

  await getDb().transaction(async (tx) => {
    const mine = await tx
      .select({ id: membershipsTable.id, teamId: membershipsTable.teamId })
      .from(membershipsTable)
      .where(eq(membershipsTable.userId, user.id));
    const idByTeam = new Map(mine.map((m) => [m.teamId, m.id]));

    const seen = new Set<string>();
    const next: string[] = [];
    for (const teamId of orderedIds) {
      if (idByTeam.has(teamId) && !seen.has(teamId)) {
        seen.add(teamId);
        next.push(teamId);
      }
    }
    for (const m of mine) if (!seen.has(m.teamId)) next.push(m.teamId);

    for (const [position, teamId] of next.entries()) {
      await tx
        .update(membershipsTable)
        .set({ switcherPosition: position })
        .where(eq(membershipsTable.id, idByTeam.get(teamId)!));
    }
  });
}

export async function membersWithoutTwoFactor(): Promise<{
  without: number;
  total: number;
}> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({
      enabled: usersTable.twoFactorEnabled,
      hasPasskey: holdsAPasskey(usersTable.id),
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(eq(membershipsTable.teamId, teamId));
  return {
    without: rows.filter((r) => !r.enabled && !r.hasPasskey).length,
    total: rows.length,
  };
}

/** EXT-4: in hosting a team is the billing's or staff's to create, never a customer's. */
export async function mayCreateTeams(): Promise<boolean> {
  return !(await isHostingProfile()) || isInstanceAdmin();
}

export async function createTeam(input: {
  name: string;
  image?: string | null;
}): Promise<Team> {
  const user = await assertUser();
  const { extension, token } = currentIdentity() ?? {};
  if (extension) throw userError("auth.unauthorized");
  if (token?.scope) throw userError("teams.scopedToken");
  // A person may always start a team; a token only does what it was given.
  if (token && !token.capabilities.includes("manage_team"))
    throw userError("access.permissionMissing", {
      permission: permissionName("manage_team"),
    });
  if (!(await mayCreateTeams())) throw userError("teams.fromProvider");
  const team = await getDb().transaction((tx) =>
    insertTeam(tx, { ...input, ownerUserId: user.id }),
  );
  await setActiveTeam(team.id);
  await recordActivity(
    "member",
    activityText("teams.createdNamed", { name: team.name }),
    user.name,
    null,
    team.id,
  );
  return team;
}

/** Ungated, for the hosting engine too: the caller holds its own gate, and writes the Activity. */
export async function insertTeam(
  tx: DbTx,
  input: { name: string; image?: string | null; ownerUserId: string },
): Promise<Team> {
  const name = input.name.trim();
  if (!name) throw userError("teams.nameRequired");
  const image = input.image?.trim() || null;
  if (image && !isValidTeamAvatarValue(image))
    throw userError("account.pictureUnsupported");
  const now = nowIso();
  const slug = pickTeamSlug(
    name,
    (await tx.select({ slug: teamsTable.slug }).from(teamsTable)).map(
      (r) => r.slug,
    ),
  );
  const team: Team = {
    id: newId("team"),
    name,
    slug,
    plan: "pro",
    founderUserId: input.ownerUserId,
    avatarUrl: teamAvatarUrl(image),
    createdAt: now,
  };
  const membershipId = newId("mbr");
  await tx.insert(teamsTable).values({
    id: team.id,
    name: team.name,
    slug: team.slug,
    plan: team.plan,
    founderUserId: team.founderUserId,
    image,
    createdAt: team.createdAt,
  });
  await tx.insert(membershipsTable).values({
    id: membershipId,
    userId: input.ownerUserId,
    teamId: team.id,
    role: "owner",
    createdAt: now,
  });
  await tx.insert(membershipCapabilitiesTable).values(
    capabilitiesForRole("owner").map((c) => ({
      membershipId,
      capability: c,
    })),
  );
  return team;
}

export async function switchTeam(teamId: string): Promise<void> {
  await setActiveTeam(teamId);
}
