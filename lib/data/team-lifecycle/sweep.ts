import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import {
  acquireLease,
  releaseLease,
  TEAM_LIFECYCLE_LEASE,
} from "../../scheduler/lease";
import { instanceFrozen } from "../deplo-move/freeze";
import { runDueTeamClosures } from "./closure";

// Often enough that a closure lands within the hour of its date.
const TICK_MS = 15 * 60 * 1000;

export async function runLifecycleSweep(now = new Date()): Promise<void> {
  if (await instanceFrozen()) return;
  const owner = `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
  if (!(await acquireLease(TEAM_LIFECYCLE_LEASE, owner))) return;
  try {
    await runDueTeamClosures(now).catch((e) =>
      console.error("[deplo] lifecycle sweep (team closures) failed:", e),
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
