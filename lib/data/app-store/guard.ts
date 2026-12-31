import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { eq, sql } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { appStoreInstalls } from "../../db/schema/control-plane/app-store";
import { apps } from "../../db/schema/control-plane/apps";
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

/** `stuck`: its last update failed and its data is still to be put back, from a copy that is there. */
export type StoreHold = "updating" | "stuck";

/** For a query on `apps`: how the App Store holds this App, or null. */
export const storeHold = sql<StoreHold | null>`(
  select case u.status when 'running' then 'updating' else 'stuck' end
  from app_store_updates u
  where u.app_id = apps.id and (u.status = 'running' or (
    u.status = 'failed' and u.phase = 'restoring' and u.archive_deleted_at is null
    and u.object_key is not null and u.server_id is not null
    and u.sha256 is not null and u.identity_enc is not null
    and exists (select 1 from app_store_installs i
      where i.app_id = u.app_id and i.created_at <= u.started_at)))
  order by u.status = 'running' desc limit 1)`;

/** For a query on `apps`: whether an update of this App is running. */
export const storeUpdateRunning = sql<boolean>`exists (
  select 1 from app_store_updates u where u.app_id = apps.id and u.status = 'running')`;

const refusal = (hold: StoreHold, name: string) =>
  hold === "stuck"
    ? userError("apps.store.goBackFirst")
    : userError("apps.store.updating", { name });

export function assertCapabilityDuringUpdate(
  app: { id: string; name: string; hold: StoreHold | null },
  cap: Capability,
  whileStuck = false,
): void {
  if (!app.hold || READS.has(cap) || updating.getStore() === app.id) return;
  if (whileStuck && app.hold === "stuck") return;
  throw refusal(app.hold, app.name);
}

/** How the App Store holds this App now, for everyone but its own update. */
export async function heldByStoreUpdate(
  appId: string,
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<StoreHold | null> {
  if (updating.getStore() === appId) return null;
  const [app] = await db
    .select({ hold: storeHold })
    .from(apps)
    .where(eq(apps.id, appId));
  return app?.hold ?? null;
}

/** `whileStuck` lets through what ends that state: a restore. */
export async function assertNotStoreUpdating(
  app: { id: string; name: string },
  db?: DbTx,
  whileStuck = false,
): Promise<void> {
  const hold = await heldByStoreUpdate(app.id, db);
  if (hold && !(whileStuck && hold === "stuck")) throw refusal(hold, app.name);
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
