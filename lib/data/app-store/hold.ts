import "server-only";

import { and, eq, lt } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { appStoreUpdates } from "../../db/schema/control-plane/app-store";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { shuttingDown } from "../../scheduler/lease";
import type { StoreUpdateRow } from "./read";
import { timing } from "./timing";

type Fields = Partial<typeof appStoreUpdates.$inferInsert>;

/** Someone else took this update over: whoever finds out stops touching the App at once. */
export class HoldLostError extends Error {}

const HELD_KEY = Symbol.for("deplo.app-store.held-updates");
const g = globalThis as unknown as { [HELD_KEY]?: Set<string> };
/** The updates running in this process. */
export const heldUpdates: Set<string> = (g[HELD_KEY] ??= new Set());

/**
 * One runner's hold on a running update. The heartbeat is the token too: every write names the last
 * one, so of two runners only one goes on.
 */
export class Hold {
  private lost = false;
  private last: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setInterval>;

  constructor(public update: StoreUpdateRow) {
    heldUpdates.add(update.id);
    this.timer = setInterval(() => {
      // A database that does not answer is no other runner: the next write tries again.
      void this.save({}).catch(() => {});
    }, timing.heartbeat);
    this.timer.unref?.();
  }

  /** Throws once the update is no longer this runner's, or Deplo is on its way out: its next start takes it back. */
  check(): void {
    if (this.lost) throw new HoldLostError("another runner has this update");
    if (shuttingDown()) throw new HoldLostError("Deplo is stopping");
  }

  /** Saves on the update, with `also` in the same transaction. */
  save(fields: Fields, also?: (tx: DbTx) => Promise<void>): Promise<void> {
    const write = async () => {
      this.check();
      const heartbeatAt = new Date(
        Math.max(Date.now(), Date.parse(this.update.heartbeatAt) + 1),
      ).toISOString();
      const [saved] = await getDb().transaction(async (tx) => {
        const rows = await tx
          .update(appStoreUpdates)
          .set({ ...fields, heartbeatAt })
          .where(
            and(
              eq(appStoreUpdates.id, this.update.id),
              eq(appStoreUpdates.status, "running"),
              eq(appStoreUpdates.heartbeatAt, this.update.heartbeatAt),
            ),
          )
          .returning();
        if (rows.length > 0) await also?.(tx);
        return rows;
      });
      if (!saved) {
        this.lost = true;
        this.check();
      }
      this.update = saved!;
      if (Object.keys(fields).length > 0) publishAppChanged(saved!.appId);
    };
    const run = this.last.then(write, write);
    this.last = run.catch(() => {});
    return run;
  }

  async release(): Promise<void> {
    clearInterval(this.timer);
    await this.last;
    heldUpdates.delete(this.update.id);
  }
}

/** Takes over a running update nobody holds any more; null when somebody does. */
export async function takeOver(id: string): Promise<Hold | null> {
  if (heldUpdates.has(id)) return null;
  const [taken] = await getDb()
    .update(appStoreUpdates)
    .set({ heartbeatAt: nowIso() })
    .where(
      and(
        eq(appStoreUpdates.id, id),
        eq(appStoreUpdates.status, "running"),
        lt(
          appStoreUpdates.heartbeatAt,
          new Date(Date.now() - timing.stale).toISOString(),
        ),
      ),
    )
    .returning();
  return taken ? new Hold(taken) : null;
}
