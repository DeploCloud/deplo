import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  ipAssignments,
  ipPortsLeft,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { stackPublishesOn } from "../../deploy/build/stack-yaml";
import {
  publishAppChanged,
  publishDatabaseChanged,
} from "../../graphql/pubsub";
import { activityText } from "../../i18n/activity-text";
import { connectAgent } from "../../infra/agent-client/connect";
import { recordActivity } from "../activity";
import { isPausedForMove } from "../deplo-move/source-guard";
import { withKeyedLock } from "../keyed-mutex";
import { alertPortsNotMoved } from "./reapply-ports";
import { heldOn, usableBy, type BindingApp } from "./binding";

type Assignment = { id: string; serverId: string; address: string };

const columns = {
  id: ipAssignments.id,
  serverId: ipAssignments.serverId,
  address: ipAssignments.address,
};

/** What a team holds on those servers: what a workload leaves behind when it goes to another team. */
export async function heldByTeamOn(
  teamId: string,
  serverIds: (string | null)[],
): Promise<Assignment[]> {
  return getDb()
    .select(columns)
    .from(ipAssignments)
    .where(
      and(
        eq(ipAssignments.teamId, teamId),
        inArray(
          ipAssignments.serverId,
          serverIds.filter((s) => s !== null),
        ),
        isNull(ipAssignments.releasedAt),
      ),
    );
}

/** The addresses given out on the App's server that it may not use, one row each: the holder's, else the last. */
export async function notItsOwn(app: BindingApp): Promise<Assignment[]> {
  const usable = usableBy(await heldOn(app.serverId), app).map(
    (h) => h.address,
  );
  const rows = await getDb()
    .select(columns)
    .from(ipAssignments)
    .where(eq(ipAssignments.serverId, app.serverId))
    .orderBy(
      sql`${ipAssignments.releasedAt} is not null`,
      desc(ipAssignments.releasedAt),
    );
  return rows.filter(
    (r, i) =>
      !usable.includes(r.address) &&
      rows.findIndex((x) => x.address === r.address) === i,
  );
}

/** Those an App's stack publishes on now; every one when its server does not say. */
export async function publishedAmong(
  slug: string,
  rows: Assignment[],
): Promise<Assignment[]> {
  const on: Assignment[] = [];
  for (const row of rows) {
    const stack = await readStack(row.serverId, slug).catch(() => null);
    if (!stack || (stack.exists && stackPublishesOn(stack.yaml, row.address)))
      on.push(row);
  }
  return on;
}

export async function readStack(serverId: string, slug: string) {
  const conn = await connectAgent(serverId);
  try {
    return await conn.readStack(slug);
  } finally {
    conn.close();
  }
}

/** Those addresses wait on the workload until its next render, as after a release. */
export async function waitFor(
  kind: PortsKind,
  id: string,
  rows: Assignment[],
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(ipPortsLeft)
    .values(rows.map((r) => ({ assignmentId: r.id, kind, workloadId: id })))
    .onConflictDoNothing();
}

/** After the render that should have moved it: a workload still on an address somebody else holds is stopped (operator, 2026-12-25). */
export async function stopIfStillOn(
  kind: PortsKind,
  id: string,
  rows: Assignment[],
): Promise<void> {
  if (rows.length === 0) return;
  await withKeyedLock(kind === "app" ? `app-lifecycle:${id}` : id, async () => {
    const db = getDb();
    const waiting = await db
      .select(columns)
      .from(ipAssignments)
      .innerJoin(ipPortsLeft, eq(ipPortsLeft.assignmentId, ipAssignments.id))
      .where(
        and(
          eq(ipPortsLeft.kind, kind),
          eq(ipPortsLeft.workloadId, id),
          inArray(
            ipPortsLeft.assignmentId,
            rows.map((r) => r.id),
          ),
        ),
      );
    if (waiting.length === 0 || (await isPausedForMove(kind, id))) return;
    const w = await workload(kind, id);
    if (!w || !w.up) return;
    for (const row of waiting) {
      const held = await heldOn(row.serverId);
      const theirs = held.some((h) => h.address === row.address);
      const usable = usableBy(held, w).some((h) => h.address === row.address);
      if (!theirs || usable) continue;
      try {
        const conn = await connectAgent(row.serverId);
        try {
          const r = await conn.stopStack(w.slug);
          if (!r.ok) throw new Error(r.error);
        } finally {
          conn.close();
        }
      } catch (e) {
        console.warn(`[deplo] ${w.name} is still on ${row.address}:`, e);
        await alertPortsNotMoved(row);
        continue;
      }
      if (row.serverId === w.serverId) await w.setError();
      await recordActivity(
        kind,
        activityText("teams.stoppedOffIp", {
          name: w.name,
          address: row.address,
        }),
        "Deplo",
        kind === "app" ? id : null,
        w.teamId,
        null,
        kind === "database" ? id : null,
      );
    }
  });
}

// Stopped already, or in the hands of a deploy or a restore that renders it when it ends.
const NOT_UP = new Set([
  "idle",
  "stopping",
  "queued",
  "building",
  "restoring",
  "stopped",
  "provisioning",
]);

async function workload(kind: PortsKind, id: string) {
  const db = getDb();
  if (kind === "app") {
    const [a] = await db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        slug: appsTable.slug,
        teamId: appsTable.teamId,
        serverId: appsTable.serverId,
        status: appsTable.status,
      })
      .from(appsTable)
      .where(eq(appsTable.id, id));
    return (
      a && {
        ...a,
        up: !NOT_UP.has(a.status),
        setError: async () => {
          await db
            .update(appsTable)
            .set({ status: "error" })
            .where(eq(appsTable.id, id));
          publishAppChanged(id);
        },
      }
    );
  }
  const [d] = await db
    .select({
      id: databasesTable.id,
      name: databasesTable.name,
      slug: databasesTable.host,
      teamId: databasesTable.teamId,
      serverId: databasesTable.serverId,
      status: databasesTable.status,
    })
    .from(databasesTable)
    .where(eq(databasesTable.id, id));
  return (
    d && {
      ...d,
      up: !NOT_UP.has(d.status),
      setError: async () => {
        await db
          .update(databasesTable)
          .set({ status: "error" })
          .where(eq(databasesTable.id, id));
        publishDatabaseChanged(id);
      },
    }
  );
}
