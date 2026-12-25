import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import { and, eq, isNotNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { suspensionRunning } from "../../db/schema/control-plane/identity";
import {
  acquireLease,
  releaseLease,
  TEAM_LIFECYCLE_LEASE,
} from "../../scheduler/lease";
import { withKeyedLock } from "../keyed-mutex";
import { instanceFrozen } from "../deplo-move/freeze";
import { runDueAppClosures } from "./app-suspension";
import { runDueTeamClosures } from "./closure";
import { stopRows, type Running } from "./running";
import { lifecycleLock } from "./suspension";

// Often enough that a closure lands within the hour of its date.
const TICK_MS = 15 * 60 * 1000;

/** Stops again what a suspension could not, while its server was not answering. */
export async function retryPendingStops(): Promise<number> {
  const pending = await getDb()
    .select({
      kind: suspensionRunning.kind,
      id: suspensionRunning.id,
      teamId: suspensionRunning.teamId,
    })
    .from(suspensionRunning)
    .where(isNotNull(suspensionRunning.stopError));
  let stopped = 0;
  for (const r of pending) {
    const done = await withKeyedLock(lifecycleLock(r.teamId), async () => {
      // A reactivation since the list started it on purpose.
      const [still] = await getDb()
        .select({ id: suspensionRunning.id })
        .from(suspensionRunning)
        .where(
          and(
            eq(suspensionRunning.kind, r.kind),
            eq(suspensionRunning.id, r.id),
            isNotNull(suspensionRunning.stopError),
          ),
        );
      return !!still && !(await stopRows([r as Running])).failed.length;
    });
    if (done) stopped++;
  }
  return stopped;
}

export async function runLifecycleSweep(now = new Date()): Promise<void> {
  if (await instanceFrozen()) return;
  const owner = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  if (!(await acquireLease(TEAM_LIFECYCLE_LEASE, owner))) return;
  try {
    for (const [what, step] of [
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
