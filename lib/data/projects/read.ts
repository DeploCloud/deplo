import "server-only";

import { cache } from "@/lib/request-cache";
import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { teamProjectOrder } from "../../db/schema/control-plane/display-order";
import { projects as projectsTable } from "../../db/schema/control-plane/projects";
import { currentMemberScope, requireActiveTeamId } from "../../membership";
import { inProjectScope } from "../../auth/request-context";
import { projectInScope } from "../node-access/scope";
import { assembleProject, counts, summarize } from "./rows";
import type { ProjectSummary } from "./rows";
import type { Project } from "../../types/team";

async function projectOrderRank(teamId: string): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({
      projectId: teamProjectOrder.projectId,
      position: teamProjectOrder.position,
    })
    .from(teamProjectOrder)
    .where(eq(teamProjectOrder.teamId, teamId));
  return new Map(rows.map((r) => [r.projectId, r.position] as const));
}

export const listProjects = cache(async function listProjects(): Promise<
  ProjectSummary[]
> {
  const teamId = await requireActiveTeamId();
  const roleScope = await currentMemberScope();
  const rows = (
    await getDb()
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.teamId, teamId))
  ).filter((p) => inProjectScope(p.id) && projectInScope(roleScope, p.id));
  const rank = await projectOrderRank(teamId);
  const { folders, apps, environments } = await counts(teamId);
  return rows
    .map(assembleProject)
    .map((p) => summarize(p, folders, apps, environments))
    .sort((a, b) => {
      const ra = rank.get(a.id) ?? Infinity;
      const rb = rank.get(b.id) ?? Infinity;
      if (ra !== rb) return ra - rb;
      return a.createdAt < b.createdAt ? 1 : -1;
    });
});

export async function getProjectBySlug(slug: string): Promise<Project | null> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select()
    .from(projectsTable)
    .where(and(eq(projectsTable.teamId, teamId), eq(projectsTable.slug, slug)))
    .limit(1);
  return rows[0] &&
    inProjectScope(rows[0].id) &&
    projectInScope(await currentMemberScope(), rows[0].id)
    ? assembleProject(rows[0])
    : null;
}
