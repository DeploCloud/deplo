import "server-only";

import { asc, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  teamCeilingCapabilities,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { requireInstanceAdmin } from "../../membership";
import { teamAvatarUrl } from "../../avatar";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";

export interface InstanceTeamDTO {
  id: string;
  name: string;
  slug: string;
  avatarUrl: string | null;
  memberCount: number;
  appCount: number;
  databaseCount: number;
  suspendedAt: string | null;
  suspendedReason: string | null;
  closesAt: string | null;
  /** Null when the team has no ceiling. */
  ceiling: Capability[] | null;
}

/** Every team on the instance with its state, for staff who see, suspend or limit teams. */
export async function listInstanceTeams(): Promise<InstanceTeamDTO[]> {
  await requireInstanceAdmin();
  const db = getDb();
  const rows = await db
    .select({
      id: teamsTable.id,
      name: teamsTable.name,
      slug: teamsTable.slug,
      image: teamsTable.image,
      suspendedAt: teamsTable.suspendedAt,
      suspendedReason: teamsTable.suspendedReason,
      closesAt: teamsTable.terminateAfter,
      memberCount: sql<number>`(select count(*)::int from memberships m where m.team_id = "teams"."id")`,
      appCount: sql<number>`(select count(*)::int from apps a where a.team_id = "teams"."id")`,
      databaseCount: sql<number>`(select count(*)::int from databases d where d.team_id = "teams"."id")`,
      limited: sql<boolean>`exists (select 1 from team_ceilings c where c.team_id = "teams"."id")`,
    })
    .from(teamsTable)
    .orderBy(asc(teamsTable.name));
  const caps = await db
    .select({
      teamId: teamCeilingCapabilities.teamId,
      capability: teamCeilingCapabilities.capability,
    })
    .from(teamCeilingCapabilities);
  const byTeam = new Map<string, Set<string>>();
  for (const c of caps)
    byTeam.set(c.teamId, (byTeam.get(c.teamId) ?? new Set()).add(c.capability));
  return rows.map(({ image, limited, ...r }) => ({
    ...r,
    avatarUrl: teamAvatarUrl(image),
    ceiling: limited
      ? ALL_CAPABILITIES.filter((c) => c === "view" || byTeam.get(r.id)?.has(c))
      : null,
  }));
}
