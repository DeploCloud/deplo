import "server-only";

import { cache } from "@/lib/request-cache";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  appGrants as appGrantsTable,
  environmentGrants as environmentGrantsTable,
  folderGrants as folderGrantsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
  projectGrants as projectGrantsTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  environments as environmentsTable,
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { membershipFor } from "../../membership";
import { memberScopeFor, type NodeScope } from "./scope";
import { type Capability } from "../../types/identity";
import {
  heldWithinBounds,
  teamBounds,
  type TeamBounds,
} from "../team-lifecycle/bounds";

export interface GrantIndex {
  teamId: string;
  userId: string;
  base: Capability[];
  bounds: TeamBounds;
  superUser: boolean;
  instanceAdmin: boolean;
  roleScope: NodeScope | null;
  folders: Map<
    string,
    {
      parentId: string | null;
      projectId: string | null;
      ownerUserId: string | null;
    }
  >;
  projectOwners: Map<string, string | null>;
  environmentProjects: Map<string, string>;
  folderGrants: Map<string, Capability[]>;
  environmentGrants: Map<string, Capability[]>;
  projectGrants: Map<string, Capability[]>;
  appGrants: Map<string, Capability[]>;
}

function groupCaps<T extends { key: string; capability: string }>(
  rows: T[],
): Map<string, Capability[]> {
  const out = new Map<string, Capability[]>();
  for (const r of rows) {
    const list = out.get(r.key) ?? [];
    list.push(r.capability as Capability);
    out.set(r.key, list);
  }
  return out;
}

export const buildIndex = cache(async function buildIndex(
  userId: string,
  teamId: string,
  admin: boolean,
): Promise<GrantIndex | null> {
  // THE gate, first and always: membership existence carries the two-factor policy, and nothing below survives it.
  const membership = await membershipFor(userId, teamId);
  const base = membership?.capabilities ?? [];
  if (!admin && base.length === 0) return null;

  const db = getDb();
  const [
    folderRows,
    projectRows,
    fGrants,
    pGrants,
    aGrants,
    superUser,
    roleScope,
    envRows,
    eGrants,
    bounds,
  ] = await Promise.all([
    db
      .select({
        id: foldersTable.id,
        parentId: foldersTable.parentId,
        projectId: foldersTable.projectId,
        ownerUserId: foldersTable.ownerUserId,
      })
      .from(foldersTable)
      .where(eq(foldersTable.teamId, teamId)),
    db
      .select({ id: projectsTable.id, ownerUserId: projectsTable.ownerUserId })
      .from(projectsTable)
      .where(eq(projectsTable.teamId, teamId)),
    db
      .select({
        key: folderGrantsTable.folderId,
        capability: folderGrantsTable.capability,
      })
      .from(folderGrantsTable)
      .innerJoin(foldersTable, eq(foldersTable.id, folderGrantsTable.folderId))
      .where(
        and(
          eq(folderGrantsTable.userId, userId),
          eq(foldersTable.teamId, teamId),
        ),
      ),
    db
      .select({
        key: projectGrantsTable.projectId,
        capability: projectGrantsTable.capability,
      })
      .from(projectGrantsTable)
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, projectGrantsTable.projectId),
      )
      .where(
        and(
          eq(projectGrantsTable.userId, userId),
          eq(projectsTable.teamId, teamId),
        ),
      ),
    db
      .select({
        key: appGrantsTable.appId,
        capability: appGrantsTable.capability,
      })
      .from(appGrantsTable)
      .innerJoin(appsTable, eq(appsTable.id, appGrantsTable.appId))
      .where(
        and(eq(appGrantsTable.userId, userId), eq(appsTable.teamId, teamId)),
      ),
    holdsManageTeam(userId, teamId),
    memberScopeFor(userId, teamId),
    db
      .select({
        id: environmentsTable.id,
        projectId: environmentsTable.projectId,
      })
      .from(environmentsTable)
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, environmentsTable.projectId),
      )
      .where(eq(projectsTable.teamId, teamId)),
    db
      .select({
        key: environmentGrantsTable.environmentId,
        capability: environmentGrantsTable.capability,
      })
      .from(environmentGrantsTable)
      .innerJoin(
        environmentsTable,
        eq(environmentsTable.id, environmentGrantsTable.environmentId),
      )
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, environmentsTable.projectId),
      )
      .where(
        and(
          eq(environmentGrantsTable.userId, userId),
          eq(projectsTable.teamId, teamId),
        ),
      ),
    teamBounds(teamId),
  ]);

  return {
    teamId,
    userId,
    base,
    bounds,
    superUser: admin || superUser,
    instanceAdmin: admin,
    roleScope,
    folders: new Map(
      folderRows.map((f) => [
        f.id,
        {
          parentId: f.parentId ?? null,
          projectId: f.projectId ?? null,
          ownerUserId: f.ownerUserId ?? null,
        },
      ]),
    ),
    projectOwners: new Map(
      projectRows.map((p) => [p.id, p.ownerUserId ?? null]),
    ),
    environmentProjects: new Map(envRows.map((e) => [e.id, e.projectId])),
    folderGrants: groupCaps(fGrants),
    environmentGrants: groupCaps(eGrants),
    projectGrants: groupCaps(pGrants),
    appGrants: groupCaps(aGrants),
  };
});

export async function holdsManageTeam(
  userId: string,
  teamId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ capability: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .innerJoin(
      membershipsTable,
      eq(membershipsTable.id, membershipCapabilitiesTable.membershipId),
    )
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.teamId, teamId),
        eq(membershipCapabilitiesTable.capability, "manage_team"),
        heldWithinBounds(
          membershipsTable.teamId,
          membershipCapabilitiesTable.capability,
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
