import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { getStoreRelease } from "../../templates/releases";
import type { App } from "../../types/app";
import { loadAppGraph } from "../app-graph-load";
import { applyChanges, changesFor, takeChangesBack } from "./changes";
import {
  isStuck,
  lastStoreUpdate,
  loadStoreInstall,
  type StoreInstall,
} from "./read";

/**
 * Before a backup made on `release` (null: nobody knows) goes back on an App: refuses one its
 * updates could not go on from. What it returns runs once the data is back, before the stack does.
 */
export async function beforeRestore(
  appId: string,
  release: number | null,
): Promise<() => Promise<void>> {
  const followed = await loadStoreInstall(appId);
  if (!followed) return async () => {};
  const last = await lastStoreUpdate(followed);
  const stuck = last && isStuck(last) ? last : null;
  // The compose of before that update may not be back yet either; Go back finds this already done.
  if (stuck) await getDb().transaction((tx) => takeChangesBack(tx, stuck));

  const install = (await loadStoreInstall(appId))!;
  const app = (await loadAppGraph(appId))!;
  if (release === null) await assertNoStepsMissed(app, install);
  const installIt =
    release !== null && release !== install.release
      ? await installerOf(app, install, release)
      : null;
  return async () => {
    await installIt?.();
    // Its data is newer than that copy now: Go back must not be offered over it.
    if (stuck)
      await getDb()
        .update(appStoreUpdates)
        .set({ status: "undone", phase: null, error: null })
        .where(
          and(
            eq(appStoreUpdates.id, stuck.id),
            eq(appStoreUpdates.status, "failed"),
          ),
        );
  };
}

/** Data of an unknown release may lack the work of a release's steps, which are never run again. */
async function assertNoStepsMissed(
  app: App,
  { templateSlug, variantSlug, release }: StoreInstall,
): Promise<void> {
  for (let n = 2; n <= release; n++) {
    const { steps } = await getStoreRelease(templateSlug, variantSlug, n);
    if (steps.before.length + steps.after.length > 0)
      throw userError("apps.store.backupTooOld", { name: app.name });
  }
}

/** Puts that release back with its data, so that the next update runs every step again. */
async function installerOf(
  app: App,
  { templateSlug: t, variantSlug: v, release: from }: StoreInstall,
  release: number,
): Promise<() => Promise<void>> {
  const target = await getStoreRelease(t, v, release);
  const changes = await changesFor(
    app,
    await getStoreRelease(t, v, from),
    target,
  );
  return () =>
    getDb().transaction(async (tx) => {
      await applyChanges(tx, null, app, changes, null);
      await tx
        .update(appStoreInstalls)
        .set({ release, version: target.version, updatedAt: nowIso() })
        .where(eq(appStoreInstalls.appId, app.id));
    });
}
