import "server-only";

import { and, eq, inArray, ne, or } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  ipPortsLeft,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import {
  readStackImageFromYaml,
  stackComesBackAlone,
  stackPublishesOn,
} from "../../deploy/build/stack-yaml";
import { stackName } from "../../deploy/deploy-key";
import type { AppStatus } from "../../types/app";
import { usesComposeStack } from "../../utils";
import { loadAppGraph } from "../app-graph-load";
import { isPausedForMove } from "../deplo-move/source-guard";
import { hasPendingLock } from "../keyed-mutex";
import { stopWaiting, waitsOn } from "./binding";
import { readStack } from "./foreign";

// What they bring up may have been rendered before the release, whatever the stack says now.
const MID_CHANGE = new Set<AppStatus>(["queued", "building", "restoring"]);

/** Whether an App that was not rendered again may still publish on the address: it runs, or can come back as it was. */
export async function mayPublishOn(
  appId: string,
  row: { serverId: string; address: string },
  stopFailed: boolean,
  marked: boolean,
): Promise<boolean> {
  const app = await loadAppGraph(appId);
  if (!app) return false;
  const moving = app.serverId !== row.serverId;
  if (!moving && MID_CHANGE.has(app.status)) return true;
  const stack = await readStack(row.serverId, app.slug);
  if (!stack.exists) return false;
  // A file without the address may be one whose apply failed: the old container still has it, unless the App never had ports.
  if (!stackPublishesOn(stack.yaml, row.address))
    return (
      (marked || moving || stopFailed || stackComesBackAlone(stack.yaml)) &&
      Boolean(app.ports?.length || app.compose?.trim())
    );
  if (moving || stopFailed || app.status !== "idle") return true;
  if (await isPausedForMove("app", appId)) return true;
  const renderable =
    (usesComposeStack(app) && Boolean(app.compose?.trim())) ||
    readStackImageFromYaml(stack.yaml, stackName(app.slug)) !== null;
  return !renderable || stackComesBackAlone(stack.yaml);
}

/** A suspended App its server stopped at last: the addresses it can no longer publish on stop waiting for it. */
export async function freeAfterStop(appId: string): Promise<void> {
  const rows = await getDb()
    .select({
      id: ipAssignments.id,
      serverId: ipAssignments.serverId,
      address: ipAssignments.address,
    })
    .from(ipAssignments)
    .where(waitsOn("app", appId));
  for (const row of rows)
    try {
      if (!(await mayPublishOn(appId, row, false, true)))
        await stopWaiting("app", appId, eq(ipAssignments.id, row.id));
    } catch (e) {
      console.warn(`[deplo] ${appId} still holds ${row.address}:`, e);
    }
}

export type Released = Pick<
  typeof ipAssignments.$inferSelect,
  "id" | "serverId" | "teamId" | "appId" | "address"
>;

const appsOf = (row: Released) =>
  and(
    or(
      eq(appsTable.serverId, row.serverId),
      eq(appsTable.migrateFromServerId, row.serverId),
    ),
    eq(appsTable.teamId, row.teamId),
    row.appId ? eq(appsTable.id, row.appId) : undefined,
  );

/** Deleted stacks whose containers may still publish on the address: their teardown has not gone through. */
export async function deletedStillOn(row: Released): Promise<string[]> {
  const pending = await getDb()
    .select({
      deployKey: pendingTeardowns.deployKey,
      id: pendingTeardowns.projectLabel,
    })
    .from(pendingTeardowns)
    .where(eq(pendingTeardowns.serverId, row.serverId));
  const still: string[] = [];
  for (const p of pending) {
    const stack = await readStack(row.serverId, p.deployKey).catch(() => null);
    if (
      p.id === row.appId ||
      !stack ||
      (stack.exists && stackPublishesOn(stack.yaml, row.address))
    )
      still.push(p.id);
  }
  return still;
}

/** What a release re-applies, or finds to hold nothing: the team's, and what a transfer or a restore left on the address. */
export async function mayHavePorts(row: Released) {
  const db = getDb();
  const marked = await db
    .select({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId })
    .from(ipPortsLeft)
    .where(eq(ipPortsLeft.assignmentId, row.id));
  const of = (kind: PortsKind) =>
    marked.filter((m) => m.kind === kind).map((m) => m.id);
  const [apps, dbs] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        teamId: appsTable.teamId,
        slug: appsTable.slug,
        serverId: appsTable.serverId,
        source: appsTable.source,
        compose: appsTable.compose,
        dockerImage: appsTable.dockerImage,
      })
      .from(appsTable)
      .where(or(appsOf(row), inArray(appsTable.id, of("app")))),
    db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        teamId: databasesTable.teamId,
        host: databasesTable.host,
      })
      .from(databasesTable)
      .where(
        or(
          inArray(databasesTable.id, of("database")),
          row.appId
            ? undefined
            : and(
                eq(databasesTable.serverId, row.serverId),
                eq(databasesTable.teamId, row.teamId),
                eq(databasesTable.exposedPublicly, true),
                // A stopped one publishes nothing, and Start renders it again.
                ne(databasesTable.status, "stopped"),
              ),
        ),
      ),
  ]);
  return {
    apps: apps.map((a) => ({ ...a, marked: of("app").includes(a.id) })),
    dbs: dbs.map((d) => ({ ...d, marked: of("database").includes(d.id) })),
  };
}

/** The team's other databases something is changing right now, on any server: it may bring them up with a file rendered before the release. */
export async function busyDatabases(
  row: Released,
  known: { id: string }[],
): Promise<{ kind: "database"; id: string }[]> {
  const db = getDb();
  const all = await db
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(eq(databasesTable.teamId, row.teamId));
  const busy = all.filter(
    ({ id }) => hasPendingLock(id) && !known.some((k) => k.id === id),
  );
  if (busy.length > 0)
    await db
      .insert(ipPortsLeft)
      .values(
        busy.map(({ id }) => ({
          assignmentId: row.id,
          kind: "database" as const,
          workloadId: id,
        })),
      )
      .onConflictDoNothing();
  return busy.map(({ id }) => ({ kind: "database", id }));
}
