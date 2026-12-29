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
import { getCurrentUser } from "../../auth/current-user";
import {
  aloneCapabilities,
  aloneHeld,
  clampCapabilitiesToToken,
  getActiveTeamId,
  isInstanceAdmin,
  membershipFor,
  missingCapability,
  permissionName,
  requireMembership,
  storedInstanceAdmin,
  type ActiveMembership,
} from "../../membership";
import { inAppScope } from "../../auth/request-context";
import {
  appInScope,
  environmentInScope,
  folderInScope,
  projectInScope,
  memberScopeFor,
  type NodeScope,
} from "./scope";
import { assertNotMigrating } from "../migration-guard";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";
import { userError } from "../../i18n/user-error";
import {
  heldWithinBounds,
  teamBounds,
  withinBounds,
  type TeamBounds,
} from "../team-lifecycle/bounds";

type NodeRef =
  | { kind: "app"; id: string }
  | { kind: "folder"; id: string }
  | { kind: "environment"; id: string }
  | { kind: "project"; id: string };

interface AppPlacement {
  id: string;
  folderId: string | null;
  projectId: string | null;
  environmentId?: string | null;
}

interface GrantIndex {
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

export function withView(caps: Capability[]): Capability[] {
  const set = new Set<Capability>(caps);
  set.add("view");
  return ALL_CAPABILITIES.filter((c) => set.has(c));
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

const buildIndex = cache(async function buildIndex(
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

async function teamOf(node: NodeRef): Promise<string | null> {
  const db = getDb();
  if (node.kind === "environment") {
    const rows = await db
      .select({ teamId: projectsTable.teamId })
      .from(environmentsTable)
      .innerJoin(
        projectsTable,
        eq(projectsTable.id, environmentsTable.projectId),
      )
      .where(eq(environmentsTable.id, node.id))
      .limit(1);
    return rows[0]?.teamId ?? null;
  }
  const table =
    node.kind === "app"
      ? appsTable
      : node.kind === "folder"
        ? foldersTable
        : projectsTable;
  const rows = await db
    .select({ teamId: table.teamId })
    .from(table)
    .where(eq(table.id, node.id))
    .limit(1);
  return rows[0]?.teamId ?? null;
}

function ladder(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): {
  kind: NodeRef["kind"];
  id: string;
  owner: boolean;
  grants: Capability[];
}[] {
  const rungs: {
    kind: NodeRef["kind"];
    id: string;
    owner: boolean;
    grants: Capability[];
  }[] = [];
  let projectId = node.projectId ?? null;

  if (node.kind === "app") {
    rungs.push({
      kind: "app",
      id: node.id,
      owner: false,
      grants: index.appGrants.get(node.id) ?? [],
    });
  }

  const environmentId =
    node.kind === "environment" ? node.id : (node.environmentId ?? null);
  if (environmentId && node.kind !== "folder") {
    rungs.push({
      kind: "environment",
      id: environmentId,
      owner: false,
      grants: index.environmentGrants.get(environmentId) ?? [],
    });
    projectId = index.environmentProjects.get(environmentId) ?? projectId;
  }

  const start = node.kind === "folder" ? node.id : (node.folderId ?? null);
  const seen = new Set<string>();
  let cursor: string | null = start;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const f = index.folders.get(cursor);
    if (!f) break;
    rungs.push({
      kind: "folder",
      id: cursor,
      owner: f.ownerUserId === index.userId,
      grants: index.folderGrants.get(cursor) ?? [],
    });
    if (!projectId && f.projectId) projectId = f.projectId;
    cursor = f.parentId;
  }

  if (node.kind === "project") projectId = node.id;
  if (projectId && index.projectOwners.has(projectId)) {
    rungs.push({
      kind: "project",
      id: projectId,
      owner: index.projectOwners.get(projectId) === index.userId,
      grants: index.projectGrants.get(projectId) ?? [],
    });
  }
  return rungs;
}

function hasOwnGrant(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): boolean {
  return ladder(index, node).some((r) => r.owner || r.grants.length > 0);
}

function reachesNode(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): boolean {
  if (index.instanceAdmin || !index.roleScope) return true;
  if (node.kind === "app")
    return appInScope(index.roleScope, {
      id: node.id,
      folderId: node.folderId ?? null,
      projectId: node.projectId ?? null,
      environmentId: node.environmentId ?? null,
    });
  if (node.kind === "folder") return folderInScope(index.roleScope, node.id);
  if (node.kind === "environment")
    return (
      environmentInScope(index.roleScope, node.id) ||
      projectInScope(
        index.roleScope,
        index.environmentProjects.get(node.id) ?? null,
      )
    );
  return projectInScope(index.roleScope, node.id);
}

function resolveFrom(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): Capability[] {
  // Bounded after the clamp: an extension's badge, which the clamp hands back, stays inside the team's bounds too.
  const clamp = (caps: Capability[]) =>
    withView(
      withinBounds(
        clampCapabilitiesToToken(caps, index.userId, index.teamId),
        index.bounds,
        node.kind === "app" ? node.id : null,
      ),
    );

  // DEP-279: an App in closure is gone for everyone in its team; staff keep it in Settings > Teams.
  if (node.kind === "app" && index.bounds.closingApps.has(node.id)) return [];
  if (!reachesNode(index, node) && !hasOwnGrant(index, node)) return [];

  if (index.superUser) {
    return clamp(index.base.length === 0 ? [...ALL_CAPABILITIES] : index.base);
  }

  const rungs = ladder(index, node);

  const folders = rungs.filter((r) => r.kind === "folder");
  if (
    folders.length > 0 &&
    !folders.some(
      (r) =>
        r.owner ||
        r.grants.length > 0 ||
        // Not folderInScope: a null scope means unrestricted, which must not dissolve folder privacy.
        Boolean(index.roleScope?.folderIds.includes(r.id)),
    )
  ) {
    return [];
  }

  // Most specific wins, and a node's grants REPLACE the team role's set inside it rather than adding to it (ADR-0016).
  for (const rung of rungs) {
    if (rung.owner) return clamp(index.base);
    if (rung.grants.length > 0) return clamp(rung.grants);
  }
  return clamp(index.base);
}

export { storedInstanceAdmin };

async function resolveOne(
  userId: string,
  node: NodeRef,
  admin: boolean,
  activeTeamId: string,
): Promise<Capability[]> {
  const teamId = await teamOf(node);
  if (!teamId || teamId !== activeTeamId) return [];
  const index = await buildIndex(userId, teamId, admin);
  if (!index) return [];

  if (node.kind !== "app") return resolveFrom(index, node);
  const rows = await getDb()
    .select({
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
    })
    .from(appsTable)
    .where(eq(appsTable.id, node.id))
    .limit(1);
  return resolveFrom(index, {
    kind: "app",
    id: node.id,
    folderId: rows[0]?.folderId ?? null,
    projectId: rows[0]?.projectId ?? null,
    environmentId: rows[0]?.environmentId ?? null,
  });
}

export async function nodeCapabilities(node: NodeRef): Promise<Capability[]> {
  const user = await getCurrentUser();
  const activeTeamId = await getActiveTeamId();
  if (!activeTeamId) return [];
  if (!user)
    return (await teamOf(node)) === activeTeamId
      ? withView(
          (await aloneHeld(
            activeTeamId,
            node.kind === "app" ? node.id : null,
          )) ?? [],
        )
      : [];
  return resolveOne(user.id, node, await isInstanceAdmin(), activeTeamId);
}

// Kept apart from nodeCapabilities on purpose: a nullable userId meaning skip-the-check is how the hole comes back.
export async function nodeCapabilitiesFor(
  userId: string,
  teamId: string,
  node: NodeRef,
): Promise<Capability[]> {
  return resolveOne(userId, node, await storedInstanceAdmin(userId), teamId);
}

export async function memberHoldsAppCapability(
  userId: string,
  teamId: string,
  appId: string,
  cap: Capability,
): Promise<boolean> {
  const caps = await nodeCapabilitiesFor(userId, teamId, {
    kind: "app",
    id: appId,
  });
  return caps.includes(cap);
}

export async function appCapabilitiesForTeam(
  teamId: string,
  apps: AppPlacement[],
): Promise<Map<string, Capability[]>> {
  const out = new Map<string, Capability[]>();
  const user = await getCurrentUser();
  if (apps.length === 0) return out;
  if (!user) {
    // Alone the extension reaches every app of its team, with no person's grants or folder shares (EXT-29).
    if (aloneCapabilities(teamId)?.length) {
      for (const app of apps)
        out.set(app.id, withView((await aloneHeld(teamId, app.id)) ?? []));
    }
    return out;
  }
  const index = await buildIndex(user.id, teamId, await isInstanceAdmin());
  if (!index) return out;
  // Equal sets are one array: a page names the list once, not once per App.
  const shared = new Map<string, Capability[]>();
  for (const app of apps) {
    const caps = resolveFrom(index, { kind: "app", ...app });
    const key = caps.join();
    if (!shared.has(key)) shared.set(key, caps);
    out.set(app.id, shared.get(key)!);
  }
  return out;
}

/** appCapabilitiesForTeam for a named member, outside their own request. */
export async function memberAppCapabilities(
  userId: string,
  teamId: string,
  apps: AppPlacement[],
): Promise<Map<string, Capability[]>> {
  const out = new Map<string, Capability[]>();
  if (apps.length === 0) return out;
  const index = await buildIndex(
    userId,
    teamId,
    await storedInstanceAdmin(userId),
  );
  if (!index) return out;
  for (const app of apps)
    out.set(app.id, resolveFrom(index, { kind: "app", ...app }));
  return out;
}

export async function requireNodeCapability(
  node: NodeRef,
  cap: Capability,
): Promise<void> {
  const caps = await nodeCapabilities(node);
  if (caps.length === 0)
    throw userError(
      node.kind === "app"
        ? "apps.notFound"
        : node.kind === "folder"
          ? "folders.notFound"
          : "projects.notFound",
    );
  if (!caps.includes(cap)) {
    const teamId = await teamOf(node);
    throw await missingCapability(
      teamId ?? "",
      cap,
      () =>
        userError("folders.access.permissionHere", {
          permission: permissionName(cap),
        }),
      node.kind === "app" ? node.id : undefined,
    );
  }
}

export async function requireAppCapability(
  appId: string,
  cap: Capability,
): Promise<ActiveMembership> {
  const gate = await appGate(appId);
  if (!gate || gate.caps.length === 0) throw userError("apps.notFound");
  if (gate.deleting) throw userError("apps.beingDeleted");
  assertNotMigrating("app", gate.name, gate.migrationRunId);
  if (!gate.caps.includes(cap)) {
    throw await missingCapability(
      gate.ctx.teamId,
      cap,
      () =>
        userError(
          gate.folderId
            ? "folders.access.permissionInFolder"
            : "access.permissionMissing",
          { permission: permissionName(cap) },
        ),
      appId,
    );
  }
  return gate.ctx;
}

// Only "you are not in this team" reads as no Capabilities; a database error is an error, not "App not found".
export const appCapabilities = cache(async function appCapabilities(
  appId: string,
): Promise<Capability[]> {
  let teamId: string;
  try {
    ({ teamId } = await requireMembership());
  } catch {
    return [];
  }
  return (await appReach(appId, teamId))?.caps ?? [];
});

export async function hasAppCapability(
  appId: string,
  cap: Capability,
): Promise<boolean> {
  return (await appCapabilities(appId)).includes(cap);
}

async function appGate(appId: string) {
  const ctx = await requireMembership();
  const reach = await appReach(appId, ctx.teamId);
  return reach && { ctx, ...reach };
}

async function appReach(
  appId: string,
  teamId: string,
): Promise<{
  folderId: string | null;
  caps: Capability[];
  deleting: boolean;
  name: string;
  migrationRunId: string | null;
} | null> {
  const rows = await getDb()
    .select({
      teamId: appsTable.teamId,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      deletingAt: appsTable.deletingAt,
      name: appsTable.name,
      migrationRunId: appsTable.migrationRunId,
      environmentId: appsTable.environmentId,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  const app = rows[0];
  if (
    !app ||
    app.teamId !== teamId ||
    !inAppScope({ id: appId, folderId: app.folderId, projectId: app.projectId })
  ) {
    return null;
  }
  const caps = await appCapabilitiesForTeam(teamId, [
    {
      id: appId,
      folderId: app.folderId ?? null,
      projectId: app.projectId ?? null,
      environmentId: app.environmentId ?? null,
    },
  ]);
  return {
    folderId: app.folderId ?? null,
    caps: caps.get(appId) ?? [],
    deleting: app.deletingAt != null,
    name: app.name,
    migrationRunId: app.migrationRunId ?? null,
  };
}
