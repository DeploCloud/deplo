import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { and, eq, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { userError } from "../../i18n/user-error";
import type { Capability } from "../../types/identity";

// On globalThis: the scheduler's bundle and a request's must see one context.
const STORE_KEY = Symbol.for("deplo.app-store-update.als");
const g = globalThis as unknown as {
  [STORE_KEY]?: AsyncLocalStorage<string>;
};
const updating: AsyncLocalStorage<string> = (g[STORE_KEY] ??=
  new AsyncLocalStorage<string>());

/** Runs as the one update of this App, which its own guards let through. */
export function runAsStoreUpdate<T>(appId: string, fn: () => T): T {
  return updating.run(appId, fn);
}

/** Looking at an App stays open to everyone while it is updated. */
const READS: ReadonlySet<Capability> = new Set<Capability>([
  "view",
  "view_logs",
  "view_metrics",
  "view_activity",
  "reveal_secrets",
]);

/** For a query on `apps`: whether somebody's update of this App is running. */
export const storeUpdateRunning = sql<boolean>`exists (
  select 1 from app_store_updates u where u.app_id = apps.id and u.status = 'running')`;

export function assertCapabilityDuringUpdate(
  app: { id: string; name: string; updating: boolean },
  cap: Capability,
): void {
  if (!app.updating || READS.has(cap) || updating.getStore() === app.id) return;
  throw userError("apps.store.updating", { name: app.name });
}

/** Whether someone else's update holds this App now. */
export async function heldByStoreUpdate(
  appId: string,
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<boolean> {
  if (updating.getStore() === appId) return false;
  const [running] = await db
    .select({ id: appStoreUpdates.id })
    .from(appStoreUpdates)
    .where(
      and(
        eq(appStoreUpdates.appId, appId),
        eq(appStoreUpdates.status, "running"),
      ),
    )
    .limit(1);
  return Boolean(running);
}

export async function assertNotStoreUpdating(
  app: { id: string; name: string },
  db?: DbTx,
): Promise<void> {
  if (await heldByStoreUpdate(app.id, db))
    throw userError("apps.store.updating", { name: app.name });
}

export async function isStoreManaged(appId: string): Promise<boolean> {
  const [install] = await getDb()
    .select({ appId: appStoreInstalls.appId })
    .from(appStoreInstalls)
    .where(eq(appStoreInstalls.appId, appId))
    .limit(1);
  return Boolean(install);
}

/** The App Store owns a managed App's compose: nobody else writes it, or puts another source in its place. */
export async function assertNotStoreManaged(appId: string): Promise<void> {
  if (await isStoreManaged(appId)) throw userError("apps.store.managed");
}
