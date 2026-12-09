import "server-only";

import { and, desc, eq, lt, ne, notInArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { dockerCleanupRuns } from "../../db/schema/control-plane/docker-cleanup";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { nowIso } from "../../ids";
import type { CleanupRunStatus, CleanupTrigger } from "./scopes";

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

async function runHistoryCap(): Promise<number> {
  const servers = await getDb()
    .select({ id: serversTable.id })
    .from(serversTable);
  return Math.max(RUNS_KEPT_PER_SERVER, servers.length * RUNS_KEPT_PER_SERVER);
}

export async function pruneCleanupRunHistory(): Promise<number> {
  const db = getDb();
  const keep = await runHistoryCap();
  const newest = await db
    .select({ id: dockerCleanupRuns.id })
    .from(dockerCleanupRuns)
    .orderBy(desc(dockerCleanupRuns.startedAt), desc(dockerCleanupRuns.seq))
    .limit(keep);
  if (newest.length < keep) return 0;
  const removed = await db
    .delete(dockerCleanupRuns)
    .where(
      and(
        ne(dockerCleanupRuns.status, "running"),
        notInArray(
          dockerCleanupRuns.id,
          newest.map((r) => r.id),
        ),
      ),
    )
    .returning({ id: dockerCleanupRuns.id });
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

export async function reconcileInFlightCleanupRuns(): Promise<number> {
  const cutoffIso = new Date(
    Date.now() - CLEANUP_ORPHAN_AFTER_MS,
  ).toISOString();
  const flipped = await getDb()
    .update(dockerCleanupRuns)
    .set({
      status: "failed",
      error: "Interrupted by a control-plane restart and marked failed.",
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
      `[deplo] reconciled ${flipped.length} interrupted Docker cleanup run(s) to failed on startup`,
    );
  }
  return flipped.length;
}
