import "server-only";

import { randomBytes } from "node:crypto";
import { hostname } from "node:os";

import {
  acquireLease,
  PREVIEW_REAPER_LEASE,
  releaseLease,
} from "../scheduler/lease";
import { closePreview } from "../deploy/preview-lifecycle/close";
import {
  openPreviewsForStateCheck,
  previewsDueForReaping,
  pruneClosedPreviews,
  retryPreviewTeardown,
} from "../deploy/preview-lifecycle/reaper";
import { drainTeardowns } from "../data/teardown-queue";
import { drainMigrationSourceUninstalls } from "../data/migration-import/source-agents";
import { getPullRequestState } from "../github/app";
import { flushPendingPreviewComments } from "../deploy/preview-comment";
import { instanceFrozen } from "../data/deplo-move/freeze";

const TICK_MS = 60_000;

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

const REAP_BATCH = 50;

const STATE_CHECK_BATCH = 50;

function makeOwner(): string {
  return `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
}

interface ReaperState {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  owner: string;
  lastSweepAt: number;
  ticking: boolean;
  /** The last preview of each batch: the next sweep starts after it. */
  lastRetried: string;
  lastChecked: string;
}

const STATE_KEY = Symbol.for("deplo.preview.reaper");
const g = globalThis as unknown as { [STATE_KEY]?: ReaperState };
const state: ReaperState = (g[STATE_KEY] ??= {
  started: false,
  timer: null,
  owner: makeOwner(),
  lastSweepAt: 0,
  ticking: false,
  lastRetried: "",
  lastChecked: "",
});

export async function runPreviewReaperTick(
  now: Date = new Date(),
): Promise<void> {
  if (await instanceFrozen()) return;
  if (state.ticking) return;
  state.ticking = true;
  try {
    if (!(await acquireLease(PREVIEW_REAPER_LEASE, state.owner, now))) return;
    // ponytail: one lease for two loops. If they ever contend, the drain takes a
    // fifth `scheduler_lease` name (no migration) and a boot block of its own.
    await drainTeardowns(now);
    await drainMigrationSourceUninstalls(now);
    await flushPendingPreviewComments().catch(() => {});
    if (now.getTime() - state.lastSweepAt < SWEEP_INTERVAL_MS) return;
    state.lastSweepAt = now.getTime();

    const { retry, expired } = await previewsDueForReaping(
      now,
      REAP_BATCH,
      state.lastRetried,
    );

    for (const p of retry) {
      state.lastRetried = p.id;
      if (!(await acquireLease(PREVIEW_REAPER_LEASE, state.owner, new Date())))
        return;
      await retryPreviewTeardown(p.id).catch(() => false);
    }

    for (const p of expired) {
      if (!(await acquireLease(PREVIEW_REAPER_LEASE, state.owner, new Date())))
        return;
      await closePreview(p.id, "idle").catch(() => false);
    }

    await pruneClosedPreviews(now, REAP_BATCH).catch(() => 0);

    const open = await openPreviewsForStateCheck(
      STATE_CHECK_BATCH,
      state.lastChecked,
    );
    for (const p of open) {
      state.lastChecked = p.id;
      if (!p.installationId || !p.repo) continue;
      if (!(await acquireLease(PREVIEW_REAPER_LEASE, state.owner, new Date())))
        return;
      const upstream = await getPullRequestState(
        p.installationId,
        p.repo,
        p.prNumber,
      );
      if (upstream === "closed") {
        await closePreview(p.id, "closedOnGithub").catch(() => false);
      }
    }
  } catch (e) {
    console.error("[deplo] preview reaper tick failed:", e);
  } finally {
    state.ticking = false;
  }
}

export function startPreviewReaper(): void {
  if (state.started) return;
  state.started = true;
  void runPreviewReaperTick();
  state.timer = setInterval(() => {
    void runPreviewReaperTick();
  }, TICK_MS);
  state.timer.unref?.();
}

export async function releasePreviewReaperLease(): Promise<void> {
  await releaseLease(PREVIEW_REAPER_LEASE, state.owner);
}
