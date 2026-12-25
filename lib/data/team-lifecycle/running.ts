import "server-only";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  not,
  sql,
  type SQL,
} from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import {
  startContainer,
  stopContainer,
} from "../../deploy/build/stack-lifecycle";
import { connectAgent } from "../../infra/agent-client/connect";
import { serverErrorText } from "../../infra/server-health";
import { setAppStatus, startAppStack } from "../apps/lifecycle";
import { switchDatabaseStack } from "../databases/lifecycle";
import { isPausedForMove } from "../deplo-move/source-guard";
import { freeAfterStop } from "../ip-pool/assign";
import { portsMovedOff } from "../ip-pool/binding";
import {
  IN_PROGRESS,
  stopDeploymentRun,
} from "../deployments/cancel-and-delete";

export type Kind = "app" | "database" | "preview";
export interface Running {
  kind: Kind;
  id: string;
  /** Set until its server stopped it. */
  stopError?: string | null;
}

// Written with the suspension itself, so a panel that restarts halfway knows what is still to stop.
export const TO_STOP = "not stopped yet";
// In error a workload may run or not: its server is asked, and what does not run is forgotten.
export const TO_CHECK = "not checked yet";
const unsure = (r: Running) => r.stopError?.startsWith(TO_CHECK) ?? false;

export interface TeamSwitchResult {
  /** What did not stop or start; the rest changed state anyway. */
  failed: { kind: Kind; name: string; error: string }[];
}

// An App mid-deploy counts as running only when it ran before the deploy.
export function isRunning(a: { status: string; before: string | null }) {
  return (
    ["active", "starting", "restoring"].includes(a.status) ||
    (["building", "queued"].includes(a.status) && a.before === "active")
  );
}

/** What a suspension stops and remembers, or null for a workload that is off. */
export function toStop(a: {
  status: string;
  before: string | null;
}): string | null {
  if (isRunning(a)) return TO_STOP;
  return a.status === "error" ||
    (["building", "queued"].includes(a.status) && a.before === "error")
    ? TO_CHECK
    : null;
}

async function runsOn(serverId: string, id: string, key: string) {
  const conn = await connectAgent(serverId);
  try {
    return (await conn.listInstances(id, key, "")).some((i) => i.running);
  } finally {
    conn.close();
  }
}

/** Read after the suspension is set, so a deploy that slipped in before it is caught here. */
export async function stopInFlight(appIds: string[]): Promise<void> {
  if (!appIds.length) return;
  const inFlight = await getDb()
    .select({ id: deploymentsTable.id, appId: deploymentsTable.appId })
    .from(deploymentsTable)
    .where(
      and(
        inArray(deploymentsTable.appId, appIds),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    );
  for (const d of inFlight) await stopDeploymentRun(d.id, d.appId);
}

// Null when the App, database or preview is gone: nothing is left to switch.
async function target(r: Running) {
  const db = getDb();
  if (r.kind === "app") {
    const [a] = await db
      .select({
        name: appsTable.name,
        slug: appsTable.slug,
        serverId: appsTable.serverId,
        status: appsTable.status,
      })
      .from(appsTable)
      .where(eq(appsTable.id, r.id))
      .limit(1);
    return (
      a && {
        name: a.name,
        on: a.status === "active",
        busy: ["building", "queued", "restoring"].includes(a.status),
        runs: () => runsOn(a.serverId, r.id, a.slug),
        stop: async () => {
          await stopContainer(a.slug);
          await setAppStatus(r.id, "idle");
        },
        start: async () => {
          await setAppStatus(r.id, "starting");
          try {
            await startAppStack(r.id, a.slug);
          } catch (e) {
            await setAppStatus(r.id, "idle");
            throw e;
          }
          await setAppStatus(r.id, "active");
        },
      }
    );
  }
  if (r.kind === "database") {
    const [d] = await db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        host: databasesTable.host,
        serverId: databasesTable.serverId,
        status: databasesTable.status,
      })
      .from(databasesTable)
      .where(eq(databasesTable.id, r.id))
      .limit(1);
    return (
      d && {
        name: d.name,
        on: d.status === "running",
        busy: d.status === "provisioning",
        runs: () => runsOn(d.serverId, d.id, d.host),
        stop: () => switchDatabaseStack(d, false),
        start: () => switchDatabaseStack(d, true),
      }
    );
  }
  const [p] = await db
    .select({ key: appPreviewsTable.deployKey })
    .from(appPreviewsTable)
    .where(
      and(eq(appPreviewsTable.id, r.id), isNull(appPreviewsTable.tornDownAt)),
    )
    .limit(1);
  return (
    p && {
      name: p.key,
      on: false,
      busy: false,
      runs: async () => true,
      stop: () => stopContainer(p.key),
      start: () => startContainer(p.key),
    }
  );
}

// Databases come up before the Apps that use them, and go down after.
const ORDER: Record<Kind, number> = { database: 0, app: 1, preview: 2 };
const byOrder = (rows: Running[], dir: 1 | -1) =>
  [...rows].sort((a, b) => dir * (ORDER[a.kind] - ORDER[b.kind]));

const rowOf = (r: Running) =>
  and(eq(suspensionRunning.kind, r.kind), eq(suspensionRunning.id, r.id));

/** Stops each row; one its server did not stop keeps the error, and the lifecycle sweep tries again. */
export async function stopRows(rows: Running[]): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, -1)) {
    const t = await target(r);
    try {
      if (t && unsure(r) && !(await t.runs())) {
        await forgetRow(r);
        continue;
      }
      await t?.stop();
    } catch (e) {
      const error = serverErrorText(e);
      failed.push({ kind: r.kind, name: t!.name, error });
      await getDb()
        .update(suspensionRunning)
        .set({ stopError: unsure(r) ? `${TO_CHECK}: ${error}` : error })
        .where(rowOf(r));
      continue;
    }
    await getDb()
      .update(suspensionRunning)
      .set({ stopError: null })
      .where(rowOf(r));
    if (r.kind === "app") await freeAfterStop(r.id);
    // Docker leaves a stopped database off, and Start renders it again.
    if (r.kind === "database") await portsMovedOff("databases", r.id);
  }
  return { failed };
}

/** Starts each row and forgets it; one that did not start is kept, and the lifecycle sweep tries again. */
export async function startRows(rows: Running[]): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, 1)) {
    const t = await target(r);
    // A deploy, a restore or a copy of this Deplo has it: looked at again once that is over.
    if (
      t?.busy ||
      (r.kind !== "preview" && (await isPausedForMove(r.kind, r.id)))
    )
      continue;
    // In error and never stopped, or started just before the panel went away: it is as it was.
    const asItWas = r.stopError ? unsure(r) : t?.on;
    try {
      if (!asItWas) await t?.start();
    } catch (e) {
      failed.push({ kind: r.kind, name: t!.name, error: serverErrorText(e) });
      await getDb()
        .update(suspensionRunning)
        .set({ stopError: null })
        .where(rowOf(r));
      continue;
    }
    await forgetRow(r);
  }
  return { failed };
}

/** Its team stopped it, or nothing is left to start: a reactivation no longer owes it a start. */
export async function forgetRow(r: Running): Promise<void> {
  await getDb().delete(suspensionRunning).where(rowOf(r));
}

/** The team, or the App a row belongs to, is suspended now. */
export const stillSuspended: SQL = sql`(${suspensionRunning.teamId} in (select id from ${teamsTable} where suspended_at is not null)
  or coalesce(${suspensionRunning.appId} in (select id from ${appsTable} where suspended_at is not null), false))`;

/** What is left to do: stop what a suspension has not stopped yet, or start what a reactivation still owes. */
export async function rowsTo(
  what: "stop" | "start",
  of: { teamId?: string; appId?: string } = {},
): Promise<(Running & { teamId: string })[]> {
  const rows = await getDb()
    .select({
      kind: suspensionRunning.kind,
      id: suspensionRunning.id,
      teamId: suspensionRunning.teamId,
      stopError: suspensionRunning.stopError,
    })
    .from(suspensionRunning)
    .where(
      and(
        what === "stop"
          ? and(isNotNull(suspensionRunning.stopError), stillSuspended)
          : not(stillSuspended),
        of.teamId ? eq(suspensionRunning.teamId, of.teamId) : undefined,
        of.appId ? eq(suspensionRunning.appId, of.appId) : undefined,
      ),
    );
  return rows as (Running & { teamId: string })[];
}
