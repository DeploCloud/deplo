import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
} from "drizzle-orm";

import { getDb } from "../db/client";
import {
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { nowIso } from "../ids";

// extension-decisions.md §4e: 5 failures in 10 minutes, then waits of 1 m, 5 m, 30 m, 2 h and 6 h.
export const FAILURES_TO_PAUSE = 5;
export const FAILURE_WINDOW_MS = 10 * 60_000;
export const BACKOFF_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 3_600_000,
  6 * 3_600_000,
] as const;

const later = (a: string, b: string | null) => (b && b > a ? b : a);

export const isPaused = (
  row: { pausedUntil: string | null },
  now: Date = new Date(),
): boolean => !!row.pausedUntil && new Date(row.pausedUntil) > now;

/** Whether a run is a stranger's: anyone can call a public webhook, so it says nothing to the breaker. */
export const isPublicRun = (
  m: Partial<Manifest>,
  run: { trigger: string; name: string },
): boolean =>
  run.trigger === "webhook" &&
  (m.webhooks ?? []).some((w) => w.id === run.name && w.public);

// The same in SQL, beside the installation's row.
const publicRun = and(
  eq(extensionRuns.trigger, "webhook"),
  sql`coalesce(${extensionInstallations.manifest} -> 'webhooks', '[]') @> jsonb_build_array(jsonb_build_object('id', ${extensionRuns.mainAction}, 'public', true))`,
)!;

/** Counts a failure already written on its run; returns the time it is paused until, or null. */
export async function recordFailure(
  installationId: string,
  now: Date = new Date(),
): Promise<string | null> {
  const [row] = await getDb()
    .select({
      pauses: extensionInstallations.pauses,
      resumedAt: extensionInstallations.resumedAt,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, installationId));
  if (!row) return null;
  // Back from a pause, one more failure pauses it again for the next, longer wait.
  let trip = row.pauses > 0;
  if (!trip) {
    const since = later(
      new Date(now.getTime() - FAILURE_WINDOW_MS).toISOString(),
      row.resumedAt,
    );
    const failed = await getDb()
      .select({
        trigger: extensionRuns.trigger,
        name: extensionRuns.mainAction,
        n: count(),
      })
      .from(extensionRuns)
      .where(
        and(
          eq(extensionRuns.installationId, installationId),
          isNotNull(extensionRuns.failure),
          gt(extensionRuns.startedAt, since),
        ),
      )
      .groupBy(extensionRuns.trigger, extensionRuns.mainAction);
    const own = failed.filter(
      (f) => !isPublicRun(row.manifest as Partial<Manifest>, f),
    );
    trip = own.reduce((sum, f) => sum + f.n, 0) >= FAILURES_TO_PAUSE;
  }
  if (!trip) return null;
  const wait = BACKOFF_MS[Math.min(row.pauses, BACKOFF_MS.length - 1)];
  const until = new Date(now.getTime() + wait).toISOString();
  // Two runs failing together are one pause, and one that waited out an update or a resume is forgiven.
  const paused = await getDb()
    .update(extensionInstallations)
    .set({
      pausedUntil: until,
      pauses: sql`${extensionInstallations.pauses} + 1`,
    })
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        sql`${extensionInstallations.resumedAt} is not distinct from ${row.resumedAt}`,
        or(
          isNull(extensionInstallations.pausedUntil),
          lte(extensionInstallations.pausedUntil, now.toISOString()),
        ),
      ),
    )
    .returning({ id: extensionInstallations.id });
  return paused.length > 0 ? until : null;
}

/** A run that worked closes the breaker for good: the failures that opened it no longer count. */
export async function recordSuccess(installationId: string): Promise<void> {
  await getDb()
    .update(extensionInstallations)
    .set({ pausedUntil: null, pauses: 0, resumedAt: nowIso() })
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        gt(extensionInstallations.pauses, 0),
      ),
    );
}

/** The admin's "turn back on": runs at once, and the failures before now no longer count. */
export async function resumeWorker(
  installationId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const done = await getDb()
    .update(extensionInstallations)
    .set({ pausedUntil: null, pauses: 0, resumedAt: now.toISOString() })
    .where(eq(extensionInstallations.id, installationId))
    .returning({ id: extensionInstallations.id });
  return done.length > 0;
}

export interface WorkerHealth {
  state: "running" | "error" | "paused";
  lastError: string | null;
  lastErrorAt: string | null;
  pausedUntil: string | null;
}

/** What the card shows for each worker: its state, from the breaker and its last run that is not a stranger's, and its last failure. */
export async function workerHealth(
  rows: { id: string; pausedUntil: string | null; updatedAt?: string | null }[],
  now: Date = new Date(),
): Promise<Map<string, WorkerHealth>> {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return new Map();
  const latest = (failedOnly: boolean) => {
    const run = getDb()
      .select({
        id: extensionRuns.installationId,
        failure: extensionRuns.failure,
        error: extensionRuns.error,
        at: extensionRuns.startedAt,
      })
      .from(extensionRuns)
      .where(
        and(
          eq(extensionRuns.installationId, extensionInstallations.id),
          failedOnly ? isNotNull(extensionRuns.failure) : undefined,
          not(publicRun),
        ),
      )
      .orderBy(desc(extensionRuns.startedAt), desc(extensionRuns.id))
      .limit(1)
      .as("run");
    // One index probe each, not a read of the whole log.
    return getDb()
      .select({
        id: run.id,
        failure: run.failure,
        error: run.error,
        at: run.at,
      })
      .from(extensionInstallations)
      .innerJoinLateral(run, sql`true`)
      .where(inArray(extensionInstallations.id, ids));
  };
  const [last, failed] = await Promise.all([latest(false), latest(true)]);
  // A run of the version before an update stays in the log, not on the card.
  const since = new Map(rows.map((r) => [r.id, r.updatedAt ?? null]));
  const current = (r: { id: string | null; at: string }) => {
    const u = since.get(r.id!);
    return !u || r.at > u;
  };
  const lastRun = new Map(last.filter(current).map((r) => [r.id, r]));
  const lastFailure = new Map(failed.filter(current).map((r) => [r.id, r]));
  return new Map(
    rows.map((r) => {
      const f = lastFailure.get(r.id);
      const paused = isPaused(r, now);
      return [
        r.id,
        {
          state: paused
            ? "paused"
            : lastRun.get(r.id)?.failure
              ? "error"
              : "running",
          lastError: f?.error ?? null,
          lastErrorAt: f?.at ?? null,
          pausedUntil: paused ? r.pausedUntil : null,
        },
      ];
    }),
  );
}
