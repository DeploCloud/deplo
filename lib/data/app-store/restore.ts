import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { appStoreInstalls } from "../../db/schema/control-plane/app-store";
import { nowIso } from "../../ids";
import { getStoreRelease } from "../../templates/releases";
import { loadAppGraph } from "../app-graph-load";
import { applyChanges, changesFor } from "./changes";
import { loadStoreInstall } from "./read";

/**
 * For a backup made on another release than the App runs: puts that release back with the data, so
 * that the next update runs every step again. Null when there is nothing to put back.
 */
export async function releaseForRestore(
  appId: string,
  release: number,
): Promise<(() => Promise<void>) | null> {
  const install = await loadStoreInstall(appId);
  const app = await loadAppGraph(appId);
  if (!install || !app || install.release === release) return null;
  const { templateSlug: t, variantSlug: v } = install;
  const target = await getStoreRelease(t, v, release);
  const changes = await changesFor(
    app,
    await getStoreRelease(t, v, install.release),
    target,
  );
  return () =>
    getDb().transaction(async (tx) => {
      await applyChanges(tx, null, app, changes, null);
      await tx
        .update(appStoreInstalls)
        .set({ release, version: target.version, updatedAt: nowIso() })
        .where(eq(appStoreInstalls.appId, appId));
    });
}
