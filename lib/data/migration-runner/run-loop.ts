import "server-only";

import { and, asc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { acquireLease, releaseLease } from "../../scheduler/lease";
import { getDb } from "../../db/client";
import { migrationRuns as runsTable } from "../../db/schema/control-plane/migration";
import { publishMigrationChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { identityForTokenId } from "../tokens/authenticate";
import { abortRunCopy } from "../migration-data/move";
import {
  markRunTargetsUncopied,
  servicesCopiedInRun,
} from "../migration-data/recopy";
import { undoMigration } from "../migration-import/revert";
import { cancelQueuedRuns } from "../migration-import/run-queries";
import {
  appendRunItem,
  releaseMigrating,
} from "../migration-import/run-report";
import {
  handOverMigrationSources,
  removeSourcesOfRun,
} from "../migration-import/source-agents";
import { runConfigPhase } from "./config-phase";
import { runDataPhase } from "./data-phase";
import { beat } from "./heartbeat";
import type { RunRow } from "./runner-state";
import {
  IDLE_TICK_MS,
  LeaseLost,
  STALE_MS,
  credentialFor,
  inflight,
  leaseFor,
  lostLeases,
  owner,
  panelNameFor,
} from "./runner-state";
import { putSourcesBack, stopWanted, stopped } from "./stop";
import { instanceFrozen } from "../deplo-move/freeze";
import { UserError } from "../../i18n/user-error";
import { lines, reason, reportText } from "../../migration/report-text";

let timer: ReturnType<typeof setInterval> | null = null;

// Per process: a restart starts the count again, which only delays the same verdict.
const HAND_OVER_TRIES = 5;
const handOverFailures = new Map<string, number>();

class TokenGone extends Error {
  constructor() {
    super(reportText("run.tokenGone"));
  }
}

// Started by a token, every pass acts with that token's limits, never with everything its owner holds.
async function asActor<T>(
  row: Pick<RunRow, "actorUserId" | "actorTokenId" | "teamId">,
  fn: () => Promise<T>,
): Promise<T> {
  if (!row.actorUserId) throw new Error(reportText("run.cannotResume"));
  if (!row.actorTokenId)
    return runWithIdentity({ userId: row.actorUserId, teamId: row.teamId }, fn);
  const identity = await identityForTokenId(row.actorTokenId, row.teamId);
  if (!identity || identity.userId !== row.actorUserId) throw new TokenGone();
  return runWithIdentity(identity, fn);
}

export async function runMigrationTick(): Promise<void> {
  if (await instanceFrozen()) return;
  try {
    await promoteQueuedRuns();
  } catch (e) {
    console.error("[migration] promoting the queue failed:", e);
  }
  try {
    const now = new Date();
    const cold = new Date(now.getTime() - STALE_MS).toISOString();
    const rows = await getDb()
      .select()
      .from(runsTable)
      .where(
        and(
          eq(runsTable.status, "running"),
          isNotNull(runsTable.apiKeyEnc),
          or(
            isNull(runsTable.runnerOwner),
            eq(runsTable.runnerOwner, owner),
            isNull(runsTable.heartbeatAt),
            lt(runsTable.heartbeatAt, cold),
          ),
        ),
      )
      .orderBy(asc(runsTable.seq));
    await Promise.all(rows.filter((r) => !inflight.has(r.id)).map(drive));
  } catch (e) {
    console.error("[migration] tick failed:", e);
  }
}

async function promoteQueuedRuns(): Promise<void> {
  const waiting = await getDb()
    .select()
    .from(runsTable)
    .where(eq(runsTable.status, "queued"))
    .orderBy(asc(runsTable.seq));
  const seen = new Set<string>();
  for (const next of waiting) {
    const sessionId = next.sessionId;
    if (!sessionId || seen.has(sessionId)) continue;
    seen.add(sessionId);
    const siblings = await getDb()
      .select()
      .from(runsTable)
      .where(eq(runsTable.sessionId, sessionId))
      .orderBy(asc(runsTable.seq));
    if (siblings.some((s) => s.status === "running")) continue;
    const before = siblings.filter((s) => s.status !== "queued").pop();
    if (before && before.status !== "done") {
      const why = reportText("run.teamBefore", {
        reason: before.status === "stopped" ? "stopped" : "unfinished",
      });
      await cancelQueuedRuns(sessionId, why);
      if (before.actorUserId)
        await asActor(before, () =>
          removeSourcesOfRun(before.id, before.teamId),
        ).catch((e) =>
          console.error("[migration] clearing sources after a stop:", e),
        );
      continue;
    }
    if (!next.actorUserId) {
      await cancelQueuedRuns(sessionId, reportText("run.cannotResume"));
      continue;
    }
    try {
      await asActor(next, () =>
        handOverMigrationSources(before?.teamId ?? null),
      );
      handOverFailures.delete(next.id);
    } catch (e) {
      console.error("[migration] handing the sources to the next team:", e);
      // Waiting on the other team's run is the one failure that ends by itself.
      if (e instanceof UserError && e.key === "migrations.source.teamBusy")
        continue;
      const tries = (handOverFailures.get(next.id) ?? 0) + 1;
      handOverFailures.set(next.id, tries);
      if (tries < HAND_OVER_TRIES) continue;
      handOverFailures.delete(next.id);
      await cancelQueuedRuns(
        sessionId,
        reportText("run.serversNotPassed", { error: reason(e) }),
      );
      continue;
    }
    await getDb()
      .update(runsTable)
      .set({
        status: "running",
        startedAt: nowIso(),
        heartbeatAt: null,
        runnerOwner: null,
        phase: "config",
      })
      .where(and(eq(runsTable.id, next.id), eq(runsTable.status, "queued")));
    publishMigrationChanged();
  }
}

async function drive(row: RunRow): Promise<void> {
  if (inflight.has(row.id)) return;
  inflight.add(row.id);
  let held = false;
  try {
    held = await acquireLease(leaseFor(row.id), owner, new Date(), STALE_MS);
    if (!held) return;
    await advance(row);
  } catch (e) {
    if (e instanceof LeaseLost || lostLeases.has(row.id)) {
      held = false;
      return;
    }
    console.error("[migration] run", row.id, "failed:", e);
    await failRun(row, e instanceof Error ? e.message : String(e));
  } finally {
    // A heartbeat can mark the lease lost on a pass that then ends cleanly.
    lostLeases.delete(row.id);
    inflight.delete(row.id);
    if (held) await releaseLease(leaseFor(row.id), owner).catch(() => {});
  }
}

export function startMigrationRunner(): void {
  if (timer) return;
  timer = setInterval(() => {
    void runMigrationTick();
  }, IDLE_TICK_MS);
  timer.unref?.();
  void runMigrationTick();
}

export async function releaseMigrationRunnerLease(): Promise<void> {
  for (const runId of inflight)
    await releaseLease(leaseFor(runId), owner).catch(() => {});
}

async function failRun(row: RunRow, why: string): Promise<void> {
  const [before] = await getDb()
    .select({ phase: runsTable.phase })
    .from(runsTable)
    .where(eq(runsTable.id, row.id))
    .limit(1);
  const reached = before?.phase ?? row.phase;

  await getDb()
    .update(runsTable)
    .set({
      status: "failed",
      error: why,
      finishedAt: nowIso(),
      reportSeenAt: nowIso(),
      apiKeyEnc: null,
      runnerOwner: null,
      phase: "done",
    })
    .where(and(eq(runsTable.id, row.id), eq(runsTable.status, "running")));
  publishMigrationChanged();

  await releaseMigrating(row.id);

  if (reached === "data") return settleCutDataPhase(row, why);

  if (!row.actorUserId) return;
  try {
    await asActor(row, () =>
      undoMigration(row.id, { forceSourceRemoval: false }),
    );
  } catch (e) {
    if (e instanceof TokenGone)
      await appendRunItem(row.id, panelNameFor(row), {
        path: reportText("label.migration"),
        sourceKind: "run",
        sourceName: "Migration",
        outcome: "manual",
        message: reportText("run.notUndone"),
      });
    else console.error("[migration] undo after failure", row.id, "failed:", e);
  }
  const back = await sourcesBackAsActor(row);
  if (back)
    await appendRunItem(row.id, panelNameFor(row), {
      path: reportText("label.migration"),
      sourceKind: "run",
      sourceName: "Migration",
      outcome: "manual",
      message: back,
    });
}

/** The copy ended early: what has no data refuses to deploy, and its source runs again. */
export async function settleCutDataPhase(
  row: RunRow,
  why: string,
): Promise<void> {
  const held = await markRunTargetsUncopied(row.id, why).then(
    () => true,
    (e) => {
      console.error("[migration] could not hold the uncopied targets:", e);
      return false;
    },
  );
  const copied = await servicesCopiedInRun(row.id);
  const back = await sourcesBackAsActor(row, (id) => copied.has(id));
  await appendRunItem(row.id, panelNameFor(row), {
    path: reportText("label.migration"),
    sourceKind: "run",
    sourceName: "Migration",
    outcome: "manual",
    message: lines(
      reportText("run.dataCut", { error: why.replace(/\.$/, "") }),
      reportText(held ? "run.held" : "run.notHeld"),
      back,
    ),
  });
}

async function sourcesBackAsActor(
  row: RunRow,
  keep?: (serviceId: string) => boolean,
): Promise<string> {
  // The key is the panel's own, so a token revoked here does not leave the old side down.
  return asActor(row, () => putSourcesBack(row, keep)).catch(() =>
    putSourcesBack(row, keep),
  );
}

async function advance(row: RunRow): Promise<void> {
  if (!row.actorUserId) throw new Error(reportText("run.cannotResume"));
  await beat(row.id);
  const heart = setInterval(() => {
    void beat(row.id).catch(() => {});
    void stopWanted(row.id)
      .then((yes) => yes && abortRunCopy(row.id))
      .catch(() => {});
  }, IDLE_TICK_MS);
  heart.unref?.();
  try {
    await asActor(row, () => advanceAsActor(row));
  } finally {
    clearInterval(heart);
  }
}

async function advanceAsActor(row: RunRow): Promise<void> {
  if (await stopped(row.id)) return;
  const c = await credentialFor(row);

  if (row.phase === "config") {
    await runConfigPhase(row, c);
    if (await stopped(row.id)) return;
  }
  await runDataPhase(row, c);
}
