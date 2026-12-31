import "server-only";

import { and, eq } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { appStoreInstalls } from "../../db/schema/control-plane/app-store";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { publishAppChanged } from "../../graphql/pubsub";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { loadTeamApp } from "../app-graph-load";
import { requireAppCapability } from "../node-access";
import { assertNotStoreUpdating } from "./guard";
import { matchStoreRelease } from "./read";

async function configurable(appId: string) {
  const { membership } = await requireAppCapability(appId, "configure_apps");
  const app = await loadTeamApp(appId, membership.teamId);
  if (!app) throw userError("apps.notFound");
  return app;
}

/** Whether Deplo installs this App's updates by itself. */
export async function setStoreAppAutoUpdate(
  appId: string,
  enabled: boolean,
): Promise<void> {
  const app = await configurable(appId);
  const changed = await getDb()
    .update(appStoreInstalls)
    .set({ autoUpdate: enabled, updatedAt: nowIso() })
    .where(eq(appStoreInstalls.appId, appId))
    .returning({ appId: appStoreInstalls.appId });
  if (changed.length === 0) throw userError("apps.store.notManaged");
  await recordActivity(
    "app",
    activityText(enabled ? "apps.storeAutoOn" : "apps.storeAutoOff", {
      app: app.name,
    }),
    await actorName(),
    appId,
  );
  publishAppChanged(appId);
}

/** Hands the App's source back to its team: nothing of it changes, and no update comes any more. */
export async function customizeStoreApp(appId: string): Promise<void> {
  const app = await configurable(appId);
  await getDb().transaction(async (tx) => {
    // Locked first: an update starts by locking the same row.
    const [install] = await tx
      .select({ appId: appStoreInstalls.appId })
      .from(appStoreInstalls)
      .where(eq(appStoreInstalls.appId, appId))
      .for("update");
    if (!install) throw userError("apps.store.notManaged");
    await assertNotStoreUpdating(app, tx);
    await tx.delete(appStoreInstalls).where(eq(appStoreInstalls.appId, appId));
  });
  await recordActivity(
    "app",
    activityText("apps.storeLeft", { app: app.name }),
    await actorName(),
    appId,
  );
  publishAppChanged(appId);
}

/** Lets Deplo keep an App updated that already runs a release of the App Store unchanged. */
export async function manageStoreApp(appId: string): Promise<void> {
  const app = await configurable(appId);
  const match = await matchStoreRelease(app);
  if (!match) throw userError("apps.store.noMatch");
  const now = nowIso();
  await getDb().transaction(async (tx) => {
    // The very text that matched: an edit saved meanwhile is the team's, never overwritten later.
    const [same] = await tx
      .select({ id: appsTable.id })
      .from(appsTable)
      .where(
        and(eq(appsTable.id, appId), eq(appsTable.compose, app.compose ?? "")),
      )
      .for("update");
    if (!same) throw userError("apps.store.noMatch");
    await tx
      .insert(appStoreInstalls)
      .values({ appId, ...match, createdAt: now, updatedAt: now })
      .onConflictDoNothing();
  });
  await recordActivity(
    "app",
    activityText("apps.storeFollowed", { app: app.name }),
    await actorName(),
    appId,
  );
  publishAppChanged(appId);
}
