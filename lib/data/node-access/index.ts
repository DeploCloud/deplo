import "server-only";

import { cache } from "@/lib/request-cache";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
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
  getActiveTeamId,
  isInstanceAdmin,
  missingCapability,
  permissionName,
  requireMembership,
  storedInstanceAdmin,
  type ActiveMembership,
} from "../../membership";
import { inAppScope } from "../../auth/request-context";
import { assertNotMigrating } from "../migration-guard";
import {
  assertCapabilityDuringUpdate,
  storeHold,
  type StoreHold,
} from "../app-store/guard";
import { type Capability } from "../../types/identity";
import { userError } from "../../i18n/user-error";
import { type NodeRef, resolveFrom, withView } from "./resolve";
import { buildIndex } from "./grant-index";

interface AppPlacement {
  id: string;
  folderId: string | null;
  projectId: string | null;
  environmentId?: string | null;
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
  /** Allowed too while its last update's data is still to be put back. */
  { whileStuck = false } = {},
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
  assertCapabilityDuringUpdate({ id: appId, ...gate }, cap, whileStuck);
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
  hold: StoreHold | null;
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
      hold: storeHold,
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
    hold: app.hold,
  };
}
