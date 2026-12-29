import "server-only";

import { recoverStoreUpdates } from "../data/app-store/engine";
import { instanceFrozen } from "../data/deplo-move/freeze";

const MINUTE_MS = 60_000;

const STATE_KEY = Symbol.for("deplo.app-store.scheduler");
const g = globalThis as unknown as { [STATE_KEY]?: { started: boolean } };
const state = (g[STATE_KEY] ??= { started: false });

/** Takes back the updates a restart of Deplo cut, paused schedules or not: their Apps are down. */
async function recover(): Promise<void> {
  try {
    if (!(await instanceFrozen())) await recoverStoreUpdates();
  } catch (e) {
    console.error("[deplo] cut App Store updates could not be taken back:", e);
  }
}

export function startAppStoreScheduler(): void {
  if (state.started) return;
  state.started = true;
  setInterval(() => void recover(), MINUTE_MS).unref?.();
  void recover();
}
