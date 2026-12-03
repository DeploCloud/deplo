import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { sharedEnvVarApps as appJunction } from "../db/schema/control-plane/env-vars";
import { nowIso } from "../ids";
import { requireAppCapability } from "./node-access";

export async function markPendingChanges(appIds: string[]): Promise<void> {
  if (appIds.length === 0) return;
  await getDb()
    .update(appsTable)
    .set({ pendingChangesAt: nowIso() })
    .where(inArray(appsTable.id, appIds));
}

export async function markPendingChangesForSharedVar(
  varId: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(appsTable)
    .set({ pendingChangesAt: nowIso() })
    .where(
      inArray(
        appsTable.id,
        db
          .select({ id: appJunction.appId })
          .from(appJunction)
          .where(eq(appJunction.varId, varId)),
      ),
    );
}

export async function dismissPendingChanges(appId: string): Promise<void> {
  const { teamId } = await requireAppCapability(appId, "manage_env");
  await getDb()
    .update(appsTable)
    .set({ pendingChangesAt: null })
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)));
}
