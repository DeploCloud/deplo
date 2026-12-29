import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";
import { cache } from "@/lib/request-cache";
import { teamAvatarUrl } from "../avatar";
import { heldWithinBounds } from "../data/team-lifecycle/bounds";
import { prepared } from "../db/prepared";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
} from "../db/schema/control-plane/access-control";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import type { Capability } from "../types/identity";
import type { Team } from "../types/team";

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
