import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, eq, isNotNull, sql } from "drizzle-orm";

import { PRODUCT } from "../branding/current";
import { recordActivity } from "../data/activity";
import { experimentalFeaturesOn } from "../data/experimental-features/settings";
import { getDb } from "../db/client";
import {
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { activityText } from "../i18n/activity-text";
import { isPaused, recordFailure, recordSuccess } from "./breaker";
import { installationDir } from "./files";
import { executeInHost, startHost, stopHost } from "./host/process";
import type { Group, Outcome } from "./host/protocol";
import { hostCall, type CallContext } from "./host/sdk-host";
import { judgeClick, openRun, type Trigger } from "./judge";

// extension-package.md §4: 32 MB unless the manifest says (64 at most), and 10 s for one run.
export const DEFAULT_MEMORY_MB = 32;
export const DEFAULT_TIMEOUT_MS = 10_000;

const skipped = (
  message: string,
  code: "UNAVAILABLE" | "NOT_FOUND" | "FORBIDDEN" = "UNAVAILABLE",
): Outcome => ({ ok: false, failure: null, message, code });

/** Runs one export of an installation's worker: one run in the log, a fresh VM, and its outcome on the breaker. */
export async function runWorker(
  installationId: string,
  target: { group: Group; name: string },
  opts: {
    trigger: Trigger;
    teamId?: string | null;
    userId?: string;
    input?: unknown;
  },
): Promise<Outcome> {
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, installationId));
  const manifest = row?.manifest as Manifest | undefined;
  if (!row || row.status !== "active" || !manifest?.worker)
    return skipped("The extension has no worker to run.");
  if (!(await experimentalFeaturesOn()))
    return skipped("Experimental features are off.");
  if (isPaused(row)) return skipped("The extension is paused.");
  const click = opts.trigger === "ui";
  if (click && !Object.hasOwn(manifest.actions ?? {}, target.name))
    return skipped(
      `The extension has no function ${target.name}.`,
      "NOT_FOUND",
    );

  const run = await openRun({
    installationId,
    trigger: opts.trigger,
    teamId: opts.teamId ?? null,
    mainAction: target.name,
    userId: opts.userId,
  });
  if (click)
    try {
      await judgeClick(run, opts.input);
    } catch {
      return skipped("FORBIDDEN", "FORBIDDEN");
    }
  const ctx: CallContext = { run, calls: 0 };
  // checkPackage kept the entry inside worker/ when it installed the package.
  const source = await readFile(
    join(installationDir(installationId), manifest.worker.entry),
    "utf8",
  );
  const outcome = await executeInHost({
    slug: row.slug,
    source,
    group: target.group,
    name: target.name,
    input: opts.input ?? null,
    timeoutMs: manifest.worker.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    memoryLimitMb: manifest.worker.memoryLimitMb ?? DEFAULT_MEMORY_MB,
    onCall: (action, input) => hostCall(ctx, action, input),
  });
  if (outcome.ok) await recordSuccess(installationId);
  else if (outcome.failure) {
    await getDb()
      .update(extensionRuns)
      .set({ failure: outcome.failure, error: outcome.message.slice(0, 1_000) })
      .where(eq(extensionRuns.id, run.id));
    const until = await recordFailure(installationId);
    console.error(
      `[extension:${row.slug}] ${target.group}.${target.name} failed (${outcome.failure}): ${outcome.message}`,
    );
    await recordActivity(
      "instance",
      activityText("instance.extensionFailed", {
        name: manifest.name,
        error: outcome.message,
      }),
      PRODUCT,
    );
    if (until)
      await recordActivity(
        "instance",
        activityText("instance.extensionPaused", { name: manifest.name }),
        PRODUCT,
      );
  }
  return outcome;
}

/** Whether a host is needed: experimental features on and an active installation with a worker. */
export async function hostNeeded(): Promise<boolean> {
  if (!(await experimentalFeaturesOn())) return false;
  const [row] = await getDb()
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.status, "active"),
        isNotNull(sql`${extensionInstallations.manifest} -> 'worker'`),
      ),
    )
    .limit(1);
  return !!row;
}

/** Starts the Extension Host when something needs it and stops it when nothing does. */
export async function reconcileHost(): Promise<boolean> {
  const needed = await hostNeeded();
  if (needed) startHost();
  else stopHost();
  return needed;
}
