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
import { publishDatabaseChanged } from "../../graphql/pubsub";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  AgentTooOldError,
  AgentUnreachableError,
  toAgentError,
} from "../../infra/agent-client/errors";
import { serverErrorText } from "../../infra/server-health";
import { nowIso } from "../../ids";
import { dispatchStaffAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { getServerById } from "../servers/roster";
import { heldByStoreUpdate } from "../app-store/guard";
import { setAppStatus, startAppStack } from "../apps/lifecycle";
import { switchDatabaseStack } from "../databases/lifecycle";
import { isPausedForMove } from "../deplo-move/source-guard";
import { freeAfterStop } from "../ip-pool/ports-on-address";
import { stopWaiting } from "../ip-pool/binding";
import {
  IN_PROGRESS,
  stopDeploymentRun,
} from "../deployments/cancel-and-delete";
import { hasPendingLock, withKeyedLock } from "../keyed-mutex";
import { startStackOn, stopStackOn } from "../volume-migration";

type Kind = "app" | "database" | "preview";
export interface Running {
  kind: Kind;
  id: string;
  /** Set until its server stopped it. */
  stopError?: string | null;
  /** Since when a start it is owed fails, its server answering. */
  startFailedAt?: string | null;
}

// Written with the suspension itself, so a panel that restarts halfway knows what is still to stop.
export const TO_STOP = "not stopped yet";
// In error a workload may run or not: its server is asked, and what does not run is forgotten.
export const TO_CHECK = "not checked yet";
const GIVE_UP_MS = 24 * 60 * 60 * 1000;
const unsure = (r: Running) => r.stopError?.startsWith(TO_CHECK) ?? false;

export interface TeamSwitchResult {
  /** What did not stop or start; the rest changed state anyway. */
  failed: { kind: Kind; name: string; error: string }[];
}

// An App mid-deploy counts as running only when it ran before the deploy.
function isRunning(a: { status: string; before: string | null }) {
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
    // Between two crashes nothing runs, and Docker is about to start it again.
    return (await conn.listInstances(id, key, "")).some(
      (i) => i.running || i.state === "restarting",
    );
  } finally {
    conn.close();
  }
}

/** The servers that did not answer in this pass, and why: nothing more is asked of them. */
export type Silent = Map<string, unknown>;

// Too old to be asked counts too: Deplo updates it on its own.
const silence = (e: unknown) =>
  toAgentError(e) instanceof AgentUnreachableError ||
  e instanceof AgentTooOldError;

async function ask<T>(
  serverId: string,
  silent: Silent,
  fn: () => Promise<T>,
): Promise<T> {
  if (silent.has(serverId)) throw silent.get(serverId);
  try {
    return await fn();
  } catch (e) {
    if (silence(e)) silent.set(serverId, e);
    throw e;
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

interface Target {
  name: string;
  /** Deplo has it on. */
  on: boolean;
  /** On, or on its way there. */
  up: boolean;
  /** Something else is bringing it up, or copying its data. */
  busy: boolean;
  /** Its container's names on a server. */
  id: string;
  key: string;
  /** Where it may run: two servers while an App moves. */
  servers: string[];
  /** Where it starts. */
  home: string;
  stopped: () => Promise<void>;
  start: () => Promise<void>;
}

// Undefined when the App, database or preview is gone: nothing is left to switch.
async function target(r: Running): Promise<Target | undefined> {
  const db = getDb();
  if (r.kind === "app") {
    const [a] = await db
      .select({
        name: appsTable.name,
        slug: appsTable.slug,
        serverId: appsTable.serverId,
        from: appsTable.migrateFromServerId,
        status: appsTable.status,
      })
      .from(appsTable)
      .where(eq(appsTable.id, r.id))
      .limit(1);
    if (!a) return;
    const { from } = a;
    return {
      name: a.name,
      on: a.status === "active",
      up: a.status === "active" || a.status === "starting",
      busy:
        a.status === "building" ||
        a.status === "queued" ||
        (!!from && hasPendingLock(`app-lifecycle:${r.id}`)),
      id: r.id,
      key: a.slug,
      servers: from ? [a.serverId, from] : [a.serverId],
      home: from ?? a.serverId,
      stopped: () => setAppStatus(r.id, "idle"),
      start: async () => {
        await setAppStatus(r.id, "starting");
        try {
          // Its data is still on the server it leaves; its next deploy takes it to the new one.
          await (from
            ? startStackOn(from, a.slug)
            : startAppStack(r.id, a.slug));
        } catch (e) {
          await setAppStatus(r.id, "idle");
          throw e;
        }
        await setAppStatus(r.id, "active");
      },
    };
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
        up: d.status === "running",
        busy: d.status === "provisioning",
        id: d.id,
        key: d.host,
        servers: [d.serverId],
        home: d.serverId,
        stopped: async () => {
          await db
            .update(databasesTable)
            .set({ status: "stopped" })
            .where(eq(databasesTable.id, d.id));
          publishDatabaseChanged(d.id);
        },
        start: () => switchDatabaseStack(d, true),
      }
    );
  }
  const [p] = await db
    .select({
      key: appPreviewsTable.deployKey,
      serverId: sql<string>`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId})`,
    })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(
      and(eq(appPreviewsTable.id, r.id), isNull(appPreviewsTable.tornDownAt)),
    )
    .limit(1);
  return (
    p && {
      name: p.key,
      on: false,
      up: false,
      busy: false,
      id: r.id,
      key: p.key,
      servers: [p.serverId],
      home: p.serverId,
      stopped: async () => {},
      start: () => startStackOn(p.serverId, p.key),
    }
  );
}

// A move, a restore or an App Store update holds it: switched now, its data would end half copied. It stays owed.
const beingCopied = async (r: Running, stopping: boolean) => {
  if (hasPendingLock(r.kind === "database" ? r.id : `restore:${r.id}`))
    return true;
  const hold = r.kind === "app" && (await heldByStoreUpdate(r.id));
  // One whose data is still to be put back may stop, never start.
  return Boolean(hold) && !(stopping && hold === "stuck");
};
const alone = <T>(r: Running, fn: () => Promise<T>) =>
  r.kind === "database" ? withKeyedLock(r.id, fn) : fn();

/** Stops it wherever it may run, and says whether it ran and what went wrong. */
async function stopEverywhere(
  t: Target,
  asked: boolean,
  silent: Silent,
): Promise<{ ran: boolean; error: string | null }> {
  const runs = (s: string) => ask(s, silent, () => runsOn(s, t.id, t.key));
  let ran = !asked;
  let error: string | null = null;
  for (const s of t.servers)
    try {
      const here = asked ? await runs(s) : true;
      ran ||= here;
      await ask(s, silent, () => stopStackOn(s, t.key)).catch(async (e) => {
        // A server refuses to stop a stack it does not have, as the one an App has not moved to yet.
        const known = asked || t.servers.length > 1;
        if (silence(e) || !known || (await runs(s))) throw e;
      });
    } catch (e) {
      error ??= serverErrorText(e);
    }
  return { ran, error };
}

// Databases come up before the Apps that use them, and go down after.
const ORDER: Record<Kind, number> = { database: 0, app: 1, preview: 2 };
export const byOrder = <T extends Running>(rows: T[], dir: 1 | -1) =>
  [...rows].sort((a, b) => dir * (ORDER[a.kind] - ORDER[b.kind]));

const rowOf = (r: Running) =>
  and(eq(suspensionRunning.kind, r.kind), eq(suspensionRunning.id, r.id));

/** Stops each row; one its server did not stop keeps the error, and the lifecycle sweep tries again. */
export async function stopRows(
  rows: Running[],
  silent: Silent = new Map(),
): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, -1)) {
    if (await beingCopied(r, true)) continue;
    await alone(r, async () => {
      const t = await target(r);
      const { ran, error } = t
        ? await stopEverywhere(t, unsure(r), silent)
        : { ran: true, error: null };
      if (error !== null) {
        failed.push({ kind: r.kind, name: t!.name, error });
        await getDb()
          .update(suspensionRunning)
          // Seen running, it is owed a start even if it is off by the next try.
          .set({ stopError: ran ? error : `${TO_CHECK}: ${error}` })
          .where(rowOf(r));
        return;
      }
      if (ran) {
        await t?.stopped();
        await getDb()
          .update(suspensionRunning)
          .set({ stopError: null })
          .where(rowOf(r));
      } else await forgetRow(r);
      if (r.kind === "app") await freeAfterStop(r.id);
      // Docker leaves a stopped database off, and Start renders it again.
      if (r.kind === "database" && ran && t)
        await stopWaiting("database", r.id, eq(ipAssignments.serverId, t.home));
    });
  }
  return { failed };
}

/** The same for what came up once its team or App was suspended: what Deplo itself has on is owed a start, what Docker brought back is not. */
export async function stopLate(
  teamId: string,
  rows: Running[],
): Promise<TeamSwitchResult> {
  for (const r of rows)
    if ((await target(r))?.up)
      await getDb()
        .insert(suspensionRunning)
        .values({
          kind: r.kind,
          id: r.id,
          teamId,
          appId:
            r.kind === "app"
              ? sql`(select id from ${appsTable} where id = ${r.id} and suspended_at is not null)`
              : null,
          stopError: TO_STOP,
        })
        .onConflictDoNothing();
  return stopRows(rows);
}

async function giveUp(r: Running, t: Target, reason: string): Promise<void> {
  const [team] = await getDb()
    .select({ name: teamsTable.name })
    .from(suspensionRunning)
    .innerJoin(teamsTable, eq(teamsTable.id, suspensionRunning.teamId))
    .where(rowOf(r));
  const server = (await getServerById(t.home))?.name ?? t.home;
  await forgetRow(r);
  dispatchStaffAlert({
    key: "start_given_up",
    ...localized((tr) => ({
      title: tr("servers.startGivenUp.title", { name: t.name }),
      body: tr("servers.startGivenUp.body", {
        name: t.name,
        team: team?.name ?? "",
        server,
        reason,
      }),
    })),
    path: "/settings/teams",
  });
}

/** Starts each row and forgets it; one that did not start is kept, and the lifecycle sweep tries again for a day. */
export async function startRows(
  rows: Running[],
  silent: Silent = new Map(),
): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, 1)) {
    if (await beingCopied(r, false)) continue;
    await alone(r, async () => {
      const t = await target(r);
      // A deploy, a restore or a copy of this Deplo has it: looked at again once that is over.
      if (
        t?.busy ||
        (r.kind !== "preview" && (await isPausedForMove(r.kind, r.id)))
      )
        return;
      // In error and never stopped, or started just before the panel went away: it is as it was.
      const asItWas = r.stopError ? unsure(r) : t?.on;
      try {
        if (t && !asItWas) await ask(t.home, silent, t.start);
      } catch (e) {
        const error = serverErrorText(e);
        failed.push({ kind: r.kind, name: t!.name, error });
        const since = silence(e) ? null : (r.startFailedAt ?? nowIso());
        if (since && Date.now() - Date.parse(since) >= GIVE_UP_MS)
          return giveUp(r, t!, error);
        await getDb()
          .update(suspensionRunning)
          .set({ stopError: null, startFailedAt: since })
          .where(rowOf(r));
        return;
      }
      await forgetRow(r);
    });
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
  of: { teamId?: string; appId?: string; row?: Running } = {},
): Promise<(Running & { teamId: string })[]> {
  const rows = await getDb()
    .select({
      kind: suspensionRunning.kind,
      id: suspensionRunning.id,
      teamId: suspensionRunning.teamId,
      stopError: suspensionRunning.stopError,
      startFailedAt: suspensionRunning.startFailedAt,
    })
    .from(suspensionRunning)
    .where(
      and(
        what === "stop"
          ? and(isNotNull(suspensionRunning.stopError), stillSuspended)
          : not(stillSuspended),
        of.teamId ? eq(suspensionRunning.teamId, of.teamId) : undefined,
        of.appId ? eq(suspensionRunning.appId, of.appId) : undefined,
        of.row ? rowOf(of.row) : undefined,
      ),
    );
  return rows as (Running & { teamId: string })[];
}
