import "server-only";

import { and, desc, eq, inArray, or } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  ipPortsLeft,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { isPausedForMove } from "../deplo-move/source-guard";
import { hasPendingLock, withKeyedLock } from "../keyed-mutex";
import { destroyStackOn } from "../volume-migration";
import { stopWaiting } from "./binding";

// What was deleted or moved away holds the address only until its containers are gone from there.
export async function portsStillOn(
  serverId: string,
  address: string,
): Promise<string[]> {
  const db = getDb();
  const given = and(
    eq(ipAssignments.serverId, serverId),
    eq(ipAssignments.address, address),
  );
  const [marks, [last]] = await Promise.all([
    db
      .select({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId })
      .from(ipPortsLeft)
      .innerJoin(ipAssignments, eq(ipAssignments.id, ipPortsLeft.assignmentId))
      .where(given),
    db
      .select({ teamId: ipAssignments.teamId, appId: ipAssignments.appId })
      .from(ipAssignments)
      .where(given)
      .orderBy(desc(ipAssignments.releasedAt))
      .limit(1),
  ]);
  const of = (kind: PortsKind) =>
    marks.filter((m) => m.kind === kind).map((m) => m.id);
  const [apps, dbs, removals] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        slug: appsTable.slug,
      })
      .from(appsTable)
      .where(inArray(appsTable.id, of("app"))),
    db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        status: databasesTable.status,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.id, of("database"))),
    db
      .select({
        id: pendingTeardowns.projectLabel,
        name: pendingTeardowns.label,
      })
      .from(pendingTeardowns)
      .where(
        and(
          eq(pendingTeardowns.serverId, serverId),
          or(
            inArray(
              pendingTeardowns.projectLabel,
              marks.map((m) => m.id),
            ),
            last &&
              and(
                eq(pendingTeardowns.teamId, last.teamId),
                last.appId
                  ? eq(pendingTeardowns.projectLabel, last.appId)
                  : undefined,
              ),
          ),
        ),
      ),
  ]);
  const names = removals.map((w) => w.name);
  // Every Start renders a database again, so past a change in progress only its containers hold the address, and the server names those.
  for (const d of dbs)
    if (
      d.status === "provisioning" ||
      hasPendingLock(d.id) ||
      (await isPausedForMove("database", d.id))
    )
      names.push(d.name);
  for (const app of apps) {
    if (removals.some((r) => r.id === app.id)) continue;
    if (!(await removeLeftStack(serverId, app))) names.push(app.name);
  }
  return [...new Set(names)];
}

/** The stack of an App that lives on another server now: its move could not remove it, so it goes here, its volumes kept. */
async function removeLeftStack(
  serverId: string,
  app: { id: string; slug: string },
): Promise<boolean> {
  const key = `app-lifecycle:${app.id}`;
  // A deploy, a move or a restore has it: the next try finds out where it ended up.
  if (hasPendingLock(key)) return false;
  return withKeyedLock(key, async () => {
    const [now] = await getDb()
      .select({
        on: appsTable.serverId,
        from: appsTable.migrateFromServerId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, app.id));
    // Read again under the lock: one that came back meanwhile lives there.
    if (!now || now.on === serverId || now.from === serverId) return false;
    try {
      await destroyStackOn(serverId, app.slug, false);
    } catch (e) {
      console.warn(`[deplo] ${app.slug} is still on ${serverId}:`, e);
      return false;
    }
    await stopWaiting("app", app.id, eq(ipAssignments.serverId, serverId));
    return true;
  });
}
