import "server-only";

import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { dockerCleanupRuns } from "../../db/schema/control-plane/docker-cleanup";
import { nowIso } from "../../ids";
import type { CleanupRunStatus, CleanupTrigger } from "./scopes";
import { userError } from "../../i18n/user-error";

export interface CleanupRunDTO {
  id: string;
  serverId: string | null;
  serverName: string;
  trigger: CleanupTrigger;
  actor: string;
  status: CleanupRunStatus;
  error: string | null;
  reclaimedBytes: number;
  startedAt: string;
  finishedAt: string | null;
}

const RUNS_KEPT_PER_SERVER = 3;

const CLEANUP_ORPHAN_AFTER_MS = 90 * 60_000;

export async function listServersWithCleanupRunning(): Promise<string[]> {
  const rows = await getDb()
    .select({ serverId: dockerCleanupRuns.serverId })
    .from(dockerCleanupRuns)
    .where(eq(dockerCleanupRuns.status, "running"));
  return [
    ...new Set(rows.map((r) => r.serverId).filter((id): id is string => !!id)),
  ];
}

export async function pruneCleanupRunHistory(): Promise<number> {
  const db = getDb();
  const r = dockerCleanupRuns;
  const ranked = db
    .select({
      id: r.id,
      n: sql<number>`row_number() over (partition by ${r.serverId} order by ${r.startedAt} desc, ${r.seq} desc)`.as(
        "n",
      ),
    })
    .from(r)
    .as("ranked");
  const removed = await db
    .delete(r)
    .where(
      and(
        ne(r.status, "running"),
        inArray(
          r.id,
          db
            .select({ id: ranked.id })
            .from(ranked)
            .where(gt(ranked.n, RUNS_KEPT_PER_SERVER)),
        ),
      ),
    )
    .returning({ id: r.id });
  return removed.length;
}

export async function failCleanupRunIfOpen(
  runId: string,
  error: string,
): Promise<void> {
  await getDb()
    .update(dockerCleanupRuns)
    .set({ status: "failed", error, finishedAt: nowIso() })
    .where(
      and(
        eq(dockerCleanupRuns.id, runId),
        eq(dockerCleanupRuns.status, "running"),
      ),
    );
}

export async function reconcileInFlightCleanupRuns(
  now: Date = new Date(),
): Promise<number> {
  const cutoffIso = new Date(
    now.getTime() - CLEANUP_ORPHAN_AFTER_MS,
  ).toISOString();
  const flipped = await getDb()
    .update(dockerCleanupRuns)
    .set({
      status: "failed",
      error: userError("backups.run.interrupted").message,
      finishedAt: nowIso(),
    })
    .where(
      and(
        eq(dockerCleanupRuns.status, "running"),
        lt(dockerCleanupRuns.startedAt, cutoffIso),
      ),
    )
    .returning({ id: dockerCleanupRuns.id });

  if (flipped.length > 0) {
    console.warn(
      `[deplo] reconciled ${flipped.length} interrupted Docker cleanup run(s) to failed`,
    );
  }
  return flipped.length;
}
