import "server-only";

import {
  and,
  desc,
  eq,
  inArray,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { assertUser } from "../../auth/current-user";
import { avatarUrlFor, teamAvatarUrl } from "../../avatar";
import {
  isInstanceAdmin,
  requireActiveTeamId,
  requireCapability,
} from "../../membership";

export interface UserSearchResult {
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
  teamName: string | null;
  teamAvatarUrl: string | null;
}

const MAX_RESULTS = 50;

export async function searchUsers(query: string): Promise<UserSearchResult[]> {
  const teamId = await requireActiveTeamId();
  await requireCapability("manage_members");
  const q = query.trim().toLowerCase();
  const db = getDb();
  const admin = await isInstanceAdmin();

  const inTeam = db
    .select({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .where(eq(membershipsTable.teamId, teamId));
  // A stranger is offered only by exact username; colleagues are everyone sharing a team with the actor.
  let reachable: SQL | undefined;
  // Nor the name of a team the actor is not in.
  let visibleTeam: SQL | undefined;
  if (!admin) {
    const me = await assertUser();
    const myTeams = db
      .select({ teamId: membershipsTable.teamId })
      .from(membershipsTable)
      .where(eq(membershipsTable.userId, me.id));
    const colleagues = db
      .selectDistinct({ userId: membershipsTable.userId })
      .from(membershipsTable)
      .where(inArray(membershipsTable.teamId, myTeams));
    visibleTeam = inArray(membershipsTable.teamId, myTeams);
    reachable = or(
      inArray(usersTable.id, colleagues),
      q ? eq(sql`lower(${usersTable.username})`, q) : undefined,
    );
  }
  const filtered = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      name: usersTable.name,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
    })
    .from(usersTable)
    .where(
      and(
        notInArray(usersTable.id, inTeam),
        reachable,
        q
          ? or(
              sql`strpos(lower(${usersTable.username}), ${q}) > 0`,
              sql`strpos(lower(${usersTable.name}), ${q}) > 0`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(usersTable.createdAt))
    .limit(MAX_RESULTS);
  if (filtered.length === 0) return [];

  const candidateIds = filtered.map((u) => u.id);
  const mine = await db
    .select({
      userId: membershipsTable.userId,
      role: membershipsTable.role,
      teamName: teamsTable.name,
      teamImage: teamsTable.image,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(and(inArray(membershipsTable.userId, candidateIds), visibleTeam));
  const homeByUser = new Map<string, { name: string; image: string | null }>();
  const ownedSet = new Set<string>();
  for (const m of mine) {
    const home = { name: m.teamName, image: m.teamImage };
    if (m.role === "owner" && !ownedSet.has(m.userId)) {
      homeByUser.set(m.userId, home);
      ownedSet.add(m.userId);
    } else if (!homeByUser.has(m.userId)) {
      homeByUser.set(m.userId, home);
    }
  }
  return filtered.map((u) => ({
    userId: u.id,
    username: u.username,
    name: u.name,
    avatarColor: u.avatarColor,
    avatarUrl: avatarUrlFor(u),
    teamName: homeByUser.get(u.id)?.name ?? null,
    teamAvatarUrl: teamAvatarUrl(homeByUser.get(u.id)?.image),
  }));
}
