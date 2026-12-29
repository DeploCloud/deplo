import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  appGrants as appGrantsTable,
  folderGrants as folderGrantsTable,
  projectGrants as projectGrantsTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { permissionName } from "../../membership";
import { userError } from "../../i18n/user-error";
import {
  NODE_GRANTABLE_CAPABILITIES,
  boundedBy,
} from "../../membership-shared";
import { nodeCapabilitiesFor } from "../node-access";
import { withView } from "../node-access/resolve";
import type { Capability } from "../../types/identity";

export interface AccessNodeGrant {
  kind: "project" | "folder" | "app";
  nodeId: string;
  name: string;
  capabilities: Capability[];
}

export interface NodeGrantInput {
  projectIds?: string[];
  folderIds?: string[];
  appIds?: string[];
  capabilities: Capability[];
}

export async function nodeGrantsFor(
  userId: string,
): Promise<Map<string, AccessNodeGrant[]>> {
  const db = getDb();
  const [projectRows, folderRows, appRows] = await Promise.all([
    db
      .select({
        nodeId: projectGrantsTable.projectId,
        capability: projectGrantsTable.capability,
        teamId: projectsTable.teamId,
        name: projectsTable.name,
      })
      .from(projectGrantsTable)
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, projectGrantsTable.projectId),
      )
      .where(eq(projectGrantsTable.userId, userId)),
    db
      .select({
        nodeId: folderGrantsTable.folderId,
        capability: folderGrantsTable.capability,
        teamId: foldersTable.teamId,
        name: foldersTable.name,
      })
      .from(folderGrantsTable)
      .innerJoin(foldersTable, eq(foldersTable.id, folderGrantsTable.folderId))
      .where(eq(folderGrantsTable.userId, userId)),
    db
      .select({
        nodeId: appGrantsTable.appId,
        capability: appGrantsTable.capability,
        teamId: appsTable.teamId,
        name: appsTable.name,
      })
      .from(appGrantsTable)
      .innerJoin(appsTable, eq(appsTable.id, appGrantsTable.appId))
      .where(eq(appGrantsTable.userId, userId)),
  ]);

  const byTeam = new Map<string, Map<string, AccessNodeGrant>>();
  const add = (
    kind: AccessNodeGrant["kind"],
    r: { nodeId: string; capability: string; teamId: string; name: string },
  ) => {
    const team = byTeam.get(r.teamId) ?? new Map<string, AccessNodeGrant>();
    const key = `${kind}:${r.nodeId}`;
    const node = team.get(key) ?? {
      kind,
      nodeId: r.nodeId,
      name: r.name,
      capabilities: [],
    };
    node.capabilities = [...node.capabilities, r.capability as Capability];
    team.set(key, node);
    byTeam.set(r.teamId, team);
  };
  for (const r of projectRows) add("project", r);
  for (const r of folderRows) add("folder", r);
  for (const r of appRows) add("app", r);

  const out = new Map<string, AccessNodeGrant[]>();
  for (const [teamId, nodes] of byTeam) {
    out.set(
      teamId,
      [...nodes.values()].map((n) => ({
        ...n,
        capabilities: withView(n.capabilities),
      })),
    );
  }
  return out;
}

export type Tx = Parameters<
  Parameters<ReturnType<typeof getDb>["transaction"]>[0]
>[0];

interface ResolvedGrant {
  kind: "project" | "folder" | "app";
  nodeId: string;
  capabilities: Capability[];
}

export async function resolveGrants(
  teamId: string,
  actingUserId: string,
  grants: NodeGrantInput[],
): Promise<ResolvedGrant[]> {
  const db = getDb();
  const out: ResolvedGrant[] = [];
  for (const g of grants) {
    const caps = withView(g.capabilities);
    const beyond = caps.filter((c) => !NODE_GRANTABLE_CAPABILITIES.includes(c));
    if (beyond.length > 0)
      throw userError("teams.access.teamWideOnly", {
        permission: permissionName(beyond[0], beyond[0]),
      });
    const wanted = boundedBy(caps, NODE_GRANTABLE_CAPABILITIES);
    for (const [kind, ids] of [
      ["project", g.projectIds ?? []],
      ["folder", g.folderIds ?? []],
      ["app", g.appIds ?? []],
    ] as const) {
      if (ids.length === 0) continue;
      const table =
        kind === "project"
          ? projectsTable
          : kind === "folder"
            ? foldersTable
            : appsTable;
      const found = await db
        .select({ id: table.id })
        .from(table)
        .where(and(inArray(table.id, ids), eq(table.teamId, teamId)));
      if (found.length !== new Set(ids).size)
        throw userError("teams.access.gone");
      for (const id of new Set(ids)) {
        const mine = await nodeCapabilitiesFor(actingUserId, teamId, {
          kind,
          id,
        });
        if (mine.length === 0) throw userError("teams.access.gone");
        const bounded = boundedBy(wanted, mine);
        const over = wanted.filter((c) => !bounded.includes(c));
        if (over.length > 0)
          throw userError("teams.access.notThereYourself", {
            permission: permissionName(over[0]),
          });
        out.push({ kind, nodeId: id, capabilities: bounded });
      }
    }
  }
  return out;
}

export async function writeNodeGrants(
  tx: Tx,
  userId: string,
  grants: ResolvedGrant[],
): Promise<void> {
  for (const g of grants) {
    const caps = g.capabilities;
    if (g.kind === "project") {
      await tx
        .insert(projectGrantsTable)
        .values(
          caps.map((c) => ({ projectId: g.nodeId, userId, capability: c })),
        )
        .onConflictDoNothing();
    } else if (g.kind === "folder") {
      await tx
        .insert(folderGrantsTable)
        .values(
          caps.map((c) => ({ folderId: g.nodeId, userId, capability: c })),
        )
        .onConflictDoNothing();
    } else {
      await tx
        .insert(appGrantsTable)
        .values(caps.map((c) => ({ appId: g.nodeId, userId, capability: c })))
        .onConflictDoNothing();
    }
  }
}
