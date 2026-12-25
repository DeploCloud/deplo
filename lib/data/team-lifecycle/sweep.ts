import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  acquireLease,
  releaseLease,
  TEAM_LIFECYCLE_LEASE,
} from "../../scheduler/lease";
import { hasPendingLock, withKeyedLock } from "../keyed-mutex";
import { instanceFrozen } from "../deplo-move/freeze";
import { noDeployInFlight } from "../restart-loop-guard";
import { runDueAppClosures } from "./app-suspension";
import { runDueTeamClosures } from "./closure";
import {
  byOrder,
  rowsTo,
  startRows,
  stopLate,
  stopRows,
  type Running,
  type Silent,
} from "./running";
import { lifecycleLock } from "./suspension";

// Often enough that a closure lands within the hour of its date.
const TICK_MS = 15 * 60 * 1000;

// The lock is taken for one workload at a time: a suspension or a reactivation waits for that one only.
async function finish(what: "stop" | "start"): Promise<number> {
  const [run, dir] =
    what === "stop" ? ([stopRows, -1] as const) : ([startRows, 1] as const);
  const silent: Silent = new Map();
  let done = 0;
  for (const row of byOrder(await rowsTo(what), dir))
    done += await withKeyedLock(lifecycleLock(row.teamId), async () => {
      // Read again under the lock: a suspension or a reactivation since the list wins.
      const rows = await rowsTo(what, { row });
      return rows.length - (await run(rows, silent)).failed.length;
    });
  return done;
}

/** Stops what a suspension could not, its server not answering or this panel restarting halfway. */
export const retryPendingStops = () => finish("stop");

/** Starts what a reactivation could not, for the same reasons. */
export const retryPendingStarts = () => finish("start");

async function nothingSuspended(): Promise<boolean> {
  const [row] = await getDb()
    .select({
      any: sql<boolean>`exists (select 1 from ${teamsTable} where suspended_at is not null)
        or exists (select 1 from ${appsTable} where suspended_at is not null)`,
    })
    .from(sql`(select 1) as one`);
  return !row?.any;
}

// A deploy, or the copy that ends a move, stops the App itself when it is done.
async function suspendedAmong(
  serverId: string,
  ids: string[],
): Promise<(Running & { teamId: string })[]> {
  const db = getDb();
  const off = and(
    or(isNotNull(teamsTable.suspendedAt), isNotNull(appsTable.suspendedAt)),
    isNull(appsTable.deletingAt),
    noDeployInFlight(),
  );
  const [apps, dbs, previews] = await Promise.all([
    db
      .select({ id: appsTable.id, teamId: appsTable.teamId })
      .from(appsTable)
      .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId))
      .where(
        and(
          inArray(appsTable.id, ids),
          or(
            eq(appsTable.serverId, serverId),
            eq(appsTable.migrateFromServerId, serverId),
          ),
          off,
        ),
      ),
    db
      .select({ id: databasesTable.id, teamId: databasesTable.teamId })
      .from(databasesTable)
      .innerJoin(teamsTable, eq(teamsTable.id, databasesTable.teamId))
      .where(
        and(
          inArray(databasesTable.id, ids),
          eq(databasesTable.serverId, serverId),
          isNotNull(teamsTable.suspendedAt),
          ne(databasesTable.status, "provisioning"),
        ),
      ),
    db
      .select({ id: appPreviewsTable.id, teamId: appsTable.teamId })
      .from(appPreviewsTable)
      .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
      .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId))
      .where(
        and(
          inArray(appPreviewsTable.id, ids),
          sql`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId}) = ${serverId}`,
          isNull(appPreviewsTable.tornDownAt),
          off,
        ),
      ),
  ]);
  return [
    ...apps
      .filter((a) => !hasPendingLock(`app-lifecycle:${a.id}`))
      .map((a) => ({ kind: "app" as const, ...a })),
    ...dbs.map((d) => ({ kind: "database" as const, ...d })),
    ...previews.map((p) => ({ kind: "preview" as const, ...p })),
  ];
}

/** Stops what a server says is running though it is suspended: Docker brings a `restart: always` container back when it restarts. */
export async function stopWhatCameBack(
  serverId: string,
  running: string[],
): Promise<void> {
  if (await nothingSuspended()) return;
  const found = await suspendedAmong(serverId, running);
  if (!found.length || (await instanceFrozen())) return;
  // Being suspended or reactivated right now: the server's next report asks again.
  const free = found.filter((r) => !hasPendingLock(lifecycleLock(r.teamId)));
  for (const { id, teamId } of byOrder(free, -1))
    await withKeyedLock(lifecycleLock(teamId), async () => {
      const still = await suspendedAmong(serverId, [id]);
      const { failed } = await stopLate(teamId, still);
      for (const f of failed)
        console.warn(`[deplo] ${f.name} is suspended but runs: ${f.error}`);
    });
}

const held = globalThis as { __deploLifecycleLease?: string };

/** On shutdown: a lease left behind keeps the next panel from finishing what this one was doing. */
export async function releaseLifecycleLease(): Promise<void> {
  if (held.__deploLifecycleLease)
    await releaseLease(TEAM_LIFECYCLE_LEASE, held.__deploLifecycleLease);
}

export async function runLifecycleSweep(now = new Date()): Promise<void> {
  if (await instanceFrozen()) return;
  const owner = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  if (!(await acquireLease(TEAM_LIFECYCLE_LEASE, owner))) return;
  held.__deploLifecycleLease = owner;
  try {
    for (const [what, step] of [
      ["pending starts", () => retryPendingStarts()],
      ["pending stops", () => retryPendingStops()],
      ["team closures", () => runDueTeamClosures(now)],
      ["App closures", () => runDueAppClosures(now)],
    ] as const)
      await step().catch((e) =>
        console.error(`[deplo] lifecycle sweep (${what}) failed:`, e),
      );
  } finally {
    await releaseLease(TEAM_LIFECYCLE_LEASE, owner);
  }
}

export function startLifecycleSweep(): void {
  const g = globalThis as { __deploLifecycleSweep?: boolean };
  if (g.__deploLifecycleSweep) return;
  g.__deploLifecycleSweep = true;
  const run = () =>
    void runLifecycleSweep().catch((e) =>
      console.error("[deplo] lifecycle sweep failed:", e),
    );
  setInterval(run, TICK_MS).unref?.();
  setTimeout(run, 60_000).unref?.();
}
