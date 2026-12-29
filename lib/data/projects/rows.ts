import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  projects as projectsTable,
  folders as foldersTable,
  environments as environmentsTable,
} from "../../db/schema/control-plane/projects";
import { newId } from "../../ids";
import { currentMemberScope } from "../../membership";
import { inProjectScope, narrowedScope } from "../../auth/request-context";
import {
  environmentInScope,
  projectFullyInScope,
  projectInScope,
} from "../node-access/scope";
import { appScopeWhere } from "../app-graph-load";
import type { Project } from "../../types/team";
import { userError } from "../../i18n/user-error";

export interface ProjectSummary extends Project {
  folderCount: number;
  appCount: number;
  environmentCount: number;
}

const MAX_NAME = 60;

export function cleanName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw userError("projects.name.required");
  if (trimmed.length > MAX_NAME) {
    throw userError("projects.name.tooLong", { max: MAX_NAME });
  }
  return trimmed;
}

export function assembleProject(r: typeof projectsTable.$inferSelect): Project {
  return {
    id: r.id,
    teamId: r.teamId,
    name: r.name,
    slug: r.slug,
    color: r.color ?? null,
    ownerUserId: r.ownerUserId ?? null,
    migrationRunId: r.migrationRunId ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function uniqueProjectSlug(
  teamId: string,
  name: string,
): Promise<string> {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `project-${newId("").slice(1, 6)}`;
  const taken = new Set(
    (
      await getDb()
        .select({ slug: projectsTable.slug })
        .from(projectsTable)
        .where(eq(projectsTable.teamId, teamId))
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export async function counts(teamId: string): Promise<{
  folders: Map<string, number>;
  apps: Map<string, number>;
  environments: Map<string, number>;
}> {
  const folderRows = await getDb()
    .select({
      id: foldersTable.id,
      parentId: foldersTable.parentId,
      projectId: foldersTable.projectId,
    })
    .from(foldersTable)
    .where(eq(foldersTable.teamId, teamId));
  const folders = new Map<string, number>();
  for (const r of folderRows)
    if (r.projectId)
      folders.set(r.projectId, (folders.get(r.projectId) ?? 0) + 1);
  const folderById = new Map(folderRows.map((r) => [r.id, r] as const));
  const projectOfFolder = (folderId: string): string | null => {
    const seen = new Set<string>();
    let cur = folderById.get(folderId);
    while (cur && !seen.has(cur.id)) {
      if (cur.projectId) return cur.projectId;
      seen.add(cur.id);
      cur = cur.parentId ? folderById.get(cur.parentId) : undefined;
    }
    return null;
  };
  const apps = new Map<string, number>();
  for (const r of await getDb()
    .select({
      projectId: appsTable.projectId,
      folderId: appsTable.folderId,
    })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        isNull(appsTable.deletingAt),
        appScopeWhere(),
      ),
    )) {
    const pid =
      r.projectId ?? (r.folderId ? projectOfFolder(r.folderId) : null);
    if (pid) apps.set(pid, (apps.get(pid) ?? 0) + 1);
  }
  const environments = new Map<string, number>();
  for (const r of await getDb()
    .select({ projectId: environmentsTable.projectId })
    .from(environmentsTable)
    .innerJoin(projectsTable, eq(environmentsTable.projectId, projectsTable.id))
    .where(eq(projectsTable.teamId, teamId)))
    environments.set(r.projectId, (environments.get(r.projectId) ?? 0) + 1);
  return { folders, apps, environments };
}

export function summarize(
  p: Project,
  folders: Map<string, number>,
  apps: Map<string, number>,
  environments: Map<string, number>,
): ProjectSummary {
  return {
    ...p,
    folderCount: folders.get(p.id) ?? 0,
    appCount: apps.get(p.id) ?? 0,
    environmentCount: environments.get(p.id) ?? 0,
  };
}

export async function projectInTeam(
  id: string,
  teamId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ teamId: projectsTable.teamId })
    .from(projectsTable)
    .where(eq(projectsTable.id, id))
    .limit(1);
  return rows[0]?.teamId === teamId && inProjectScope(id);
}

// A write gate: an environmentId lets a member scoped to just that environment through.
export async function requireReachableProject(
  id: string,
  teamId: string,
  environmentId: string | null = null,
): Promise<void> {
  const scope = await currentMemberScope();
  if (!(await projectInTeam(id, teamId)) || !projectInScope(scope, id))
    throw userError("projects.notFound");
  const covered =
    projectFullyInScope(scope, id) ||
    (environmentId != null && environmentInScope(scope, environmentId));
  if (!projectFullyInScope(narrowedScope(), id) || !covered)
    throw userError("projects.partialAccess");
}
