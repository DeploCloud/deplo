import "server-only";

import { and, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { deploUpdateLog } from "../../db/schema/control-plane/instance";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import {
  bareVersion,
  buildLabel,
  DEPLO_VERSION,
  RUNNING_BUILD,
  versionTag,
} from "../../version";
import { readRefusedNote } from "../update-stops/refused";
import { readUpdateStep, type UpdateStep } from "../update-stops/step";
import { userError } from "../../i18n/user-error";

// button: an admin clicked Update. host: the installer ran on the machine, outside Deplo.
type UpdateTrigger = "button" | "automatic" | "host";
// The last three never install anything: the automatic updates write them on the way.
type UpdateOutcome =
  | "running"
  | "updated"
  | "rolled_back"
  | "failed"
  | "skipped"
  | "postponed"
  | "held";

export interface UpdateLogEntry {
  id: string;
  trigger: UpdateTrigger;
  outcome: UpdateOutcome;
  fromVersion: string;
  toVersion: string;
  actor: string | null;
  reason: string | null;
  at: string;
  finishedAt: string | null;
}

type Row = typeof deploUpdateLog.$inferSelect;

const KEEP_MS = 90 * 24 * 60 * 60_000;
const MAX_ENTRIES = 200;
// Long past the installer's own 2-minute wait, so only an update that never got going reads as failed.
export const UNFINISHED_AFTER_MS = 30 * 60_000;

// A release lands in about a minute; a commit is built on the host first.
const RELEASE_STALLS_AFTER_MS = 10 * 60_000;
const DEV_LABEL = /^v(\S+) \(dev ([0-9a-f]+)\)$/;

interface OpenUpdate {
  version: string;
  commit: string | null;
  logPath: string | null;
  actor: string | null;
  actorId: string | null;
  at: string;
  // Past the time it takes, so Update is offered again.
  stalled: boolean;
}

/** The update under way, read from its open row: it survives a reload and shows to every admin. */
export async function openUpdate(now = Date.now()): Promise<OpenUpdate | null> {
  const [row] = await getDb()
    .select()
    .from(deploUpdateLog)
    .where(
      and(
        eq(deploUpdateLog.outcome, "running"),
        gte(
          deploUpdateLog.at,
          new Date(now - UNFINISHED_AFTER_MS).toISOString(),
        ),
      ),
    )
    .orderBy(desc(deploUpdateLog.at))
    .limit(1);
  if (!row) return null;
  const dev = DEV_LABEL.exec(row.toVersion);
  const stallsAfter = dev ? UNFINISHED_AFTER_MS : RELEASE_STALLS_AFTER_MS;
  return {
    version: dev ? dev[1] : bareVersion(row.toVersion),
    commit: dev ? dev[2] : null,
    logPath: row.logPath,
    actor: row.actor,
    actorId: row.actorId,
    at: row.at,
    stalled: now - Date.parse(row.at) >= stallsAfter,
  };
}

export type RunningDeploUpdate = Omit<OpenUpdate, "actorId" | "at"> & {
  mine: boolean;
  step: UpdateStep;
  elapsedSeconds: number;
  typicalSeconds: number;
};

// Until this instance has updated itself once.
const FIRST_UPDATE_SECONDS = { commit: 180, release: 90 };
const LEARNS_FROM = 5;

/** How long the last updates of this kind took here: the middle one, so a slow night does not count. */
async function typicalSeconds(kind: "commit" | "release"): Promise<number> {
  const rows = await getDb()
    .select({
      to: deploUpdateLog.toVersion,
      at: deploUpdateLog.at,
      finishedAt: deploUpdateLog.finishedAt,
    })
    .from(deploUpdateLog)
    .where(
      and(
        eq(deploUpdateLog.outcome, "updated"),
        inArray(deploUpdateLog.trigger, ["button", "automatic"]),
      ),
    )
    .orderBy(desc(deploUpdateLog.at))
    .limit(MAX_ENTRIES);
  const took = rows
    .filter((r) => DEV_LABEL.test(r.to) === (kind === "commit"))
    .map((r) => (Date.parse(r.finishedAt ?? "") - Date.parse(r.at)) / 1000)
    .filter((s) => s > 0)
    .slice(0, LEARNS_FROM)
    .sort((a, b) => a - b);
  return Math.round(
    took[Math.floor(took.length / 2)] ?? FIRST_UPDATE_SECONDS[kind],
  );
}

export async function runningDeploUpdate(): Promise<RunningDeploUpdate | null> {
  await requireInstanceAdmin();
  const open = await openUpdate();
  if (!open) return null;
  const { actorId, at, ...rest } = open;
  const user = await getCurrentUser();
  return {
    ...rest,
    mine: actorId !== null && actorId === user?.id,
    step: (await readUpdateStep(at)) ?? (open.commit ? "build" : "check"),
    elapsedSeconds: Math.max(
      0,
      Math.round((Date.now() - Date.parse(at)) / 1000),
    ),
    typicalSeconds: await typicalSeconds(open.commit ? "commit" : "release"),
  };
}

/** Opens the row for an update about to start; returns its id. */
export async function logUpdateStarted(entry: {
  to: string;
  commit?: string;
  trigger: UpdateTrigger;
  actor: string | null;
  actorId?: string | null;
}): Promise<string> {
  const id = newId("dupd");
  await getDb()
    .insert(deploUpdateLog)
    .values({
      id,
      trigger: entry.trigger,
      outcome: "running",
      fromVersion: RUNNING_BUILD,
      toVersion: buildLabel(entry.to, entry.commit),
      actor: entry.actor,
      actorId: entry.actorId ?? null,
      at: nowIso(),
    });
  return id;
}

export async function logUpdateFailed(id: string, reason: string) {
  await getDb()
    .update(deploUpdateLog)
    .set({ outcome: "failed", reason, finishedAt: nowIso() })
    .where(eq(deploUpdateLog.id, id));
}

export async function logUpdateLogPath(id: string, logPath: string) {
  await getDb()
    .update(deploUpdateLog)
    .set({ logPath })
    .where(eq(deploUpdateLog.id, id));
}

/** A row for something that installed nothing: a skipped attempt, a postponement, a hold. */
export async function logUpdateEvent(entry: {
  outcome: "skipped" | "postponed" | "held";
  to: string;
  trigger: UpdateTrigger;
  actor: string | null;
  reason: string;
  at?: string;
}): Promise<void> {
  const at = entry.at ?? nowIso();
  await getDb()
    .insert(deploUpdateLog)
    .values({
      id: newId("dupd"),
      trigger: entry.trigger,
      outcome: entry.outcome,
      fromVersion: RUNNING_BUILD,
      toVersion: versionTag(entry.to),
      actor: entry.actor,
      reason: entry.reason,
      at,
      finishedAt: at,
    });
}

/** Writes down what `effectiveEntry` shows for an update that never finished, so it can be announced. */
export async function settleUnfinishedUpdates(now = Date.now()) {
  const db = getDb();
  const stale = await db
    .select()
    .from(deploUpdateLog)
    .where(
      and(
        eq(deploUpdateLog.outcome, "running"),
        lt(
          deploUpdateLog.at,
          new Date(now - UNFINISHED_AFTER_MS).toISOString(),
        ),
      ),
    );
  for (const row of stale) {
    const e = effectiveEntry(row, now);
    await db
      .update(deploUpdateLog)
      .set({ outcome: e.outcome, reason: e.reason, finishedAt: nowIso() })
      .where(
        and(
          eq(deploUpdateLog.id, row.id),
          eq(deploUpdateLog.outcome, "running"),
        ),
      );
  }
}

/** Finished automatic rows no alert has gone out for yet. */
export async function unannouncedAutomatic(): Promise<UpdateLogEntry[]> {
  const rows = await getDb()
    .select()
    .from(deploUpdateLog)
    .where(
      and(
        eq(deploUpdateLog.trigger, "automatic"),
        isNull(deploUpdateLog.notifiedAt),
        inArray(deploUpdateLog.outcome, [
          "updated",
          "rolled_back",
          "failed",
          "held",
        ]),
      ),
    )
    .orderBy(deploUpdateLog.at);
  return rows.map((r) => effectiveEntry(r));
}

export async function markAnnounced(id: string) {
  await getDb()
    .update(deploUpdateLog)
    .set({ notifiedAt: nowIso() })
    .where(eq(deploUpdateLog.id, id));
}

/** At boot, before `booted_version` moves: closes the open rows, or records an update the installer ran by itself. */
export async function settleUpdateLogAtBoot(
  previous: string | null,
): Promise<void> {
  const db = getDb();
  const here = RUNNING_BUILD;
  const now = nowIso();
  const refused = await readRefusedNote();
  const open = await db
    .select()
    .from(deploUpdateLog)
    .where(eq(deploUpdateLog.outcome, "running"));

  let closed = false;
  for (const row of open) {
    if (row.toVersion === here) {
      await db
        .update(deploUpdateLog)
        .set({ outcome: "updated", finishedAt: now })
        .where(eq(deploUpdateLog.id, row.id));
      closed = true;
    } else if (
      refused &&
      (refused.version ?? row.toVersion) === row.toVersion &&
      (!refused.at || Date.parse(refused.at) >= Date.parse(row.at))
    ) {
      await db
        .update(deploUpdateLog)
        .set({
          outcome: "rolled_back",
          reason: refused.reason,
          finishedAt: refused.at ?? now,
        })
        .where(eq(deploUpdateLog.id, row.id));
      closed = true;
    }
  }
  if (closed) return;

  // The note stays until an update succeeds, so every boot meets it: write it once.
  if (refused) {
    if (!refused.version || !refused.at) return;
    const seen = await db
      .select({ id: deploUpdateLog.id })
      .from(deploUpdateLog)
      .where(
        and(
          eq(deploUpdateLog.outcome, "rolled_back"),
          eq(deploUpdateLog.toVersion, refused.version),
          eq(deploUpdateLog.finishedAt, refused.at),
        ),
      )
      .limit(1);
    if (seen.length > 0) return;
    await db.insert(deploUpdateLog).values({
      id: newId("dupd"),
      trigger: "host",
      outcome: "rolled_back",
      fromVersion: here,
      toVersion: refused.version,
      reason: refused.reason,
      at: refused.at,
      finishedAt: refused.at,
    });
    return;
  }

  if (!previous || bareVersion(previous) === DEPLO_VERSION) return;
  await db.insert(deploUpdateLog).values({
    id: newId("dupd"),
    trigger: "host",
    outcome: "updated",
    fromVersion: versionTag(previous),
    toVersion: here,
    at: now,
    finishedAt: now,
  });
}

/** A row still open long after it started never reached the new version: it shows as failed. */
export function effectiveEntry(row: Row, now = Date.now()): UpdateLogEntry {
  const entry: UpdateLogEntry = {
    id: row.id,
    trigger: row.trigger as UpdateTrigger,
    outcome: row.outcome as UpdateOutcome,
    fromVersion: row.fromVersion,
    toVersion: row.toVersion,
    actor: row.actor,
    reason: row.reason,
    at: row.at,
    finishedAt: row.finishedAt,
  };
  if (
    row.outcome !== "running" ||
    now - Date.parse(row.at) < UNFINISHED_AFTER_MS
  )
    return entry;
  return {
    ...entry,
    outcome: "failed",
    reason: row.logPath
      ? userError("instance.update.unfinishedLog", { path: row.logPath })
          .message
      : userError("instance.update.unfinished").message,
  };
}

// Ungated for the automatic updates, which read their own history with no one signed in.
export async function readUpdateLog(): Promise<UpdateLogEntry[]> {
  const rows = await getDb()
    .select()
    .from(deploUpdateLog)
    .orderBy(desc(deploUpdateLog.at), desc(deploUpdateLog.id))
    .limit(MAX_ENTRIES);
  const now = Date.now();
  return rows.map((r) => effectiveEntry(r, now));
}

export async function listUpdateLog(): Promise<UpdateLogEntry[]> {
  await requireInstanceAdmin();
  return readUpdateLog();
}

export async function sweepUpdateLog(now = new Date()): Promise<void> {
  await getDb()
    .delete(deploUpdateLog)
    .where(
      lt(deploUpdateLog.at, new Date(now.getTime() - KEEP_MS).toISOString()),
    );
}
