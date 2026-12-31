import { eq } from "drizzle-orm";

import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import type { TestDb } from "../../db/test-harness";
import { nowIso } from "../../ids";
import { SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";

export async function seedInstall(
  db: TestDb,
  appId: string,
  over: Partial<typeof appStoreInstalls.$inferInsert> = {},
): Promise<void> {
  await db.insert(appStoreInstalls).values({
    appId,
    templateSlug: "notes",
    variantSlug: "default",
    release: 1,
    version: "1.0.0",
    createdAt: nowIso(),
    updatedAt: nowIso(),
    ...over,
  });
}

export async function seedUpdate(
  db: TestDb,
  appId: string,
  over: Partial<typeof appStoreUpdates.$inferInsert> = {},
): Promise<string> {
  const id = over.id ?? `supd_${appId}`;
  await db.insert(appStoreUpdates).values({
    id,
    appId,
    teamId: TEAM_A,
    serverId: SERVER_1,
    fromRelease: 1,
    fromVersion: "1.0.0",
    toRelease: 2,
    toVersion: "2.0.0",
    automatic: false,
    status: "running",
    phase: "copying",
    wasRunning: true,
    composeBefore: "",
    sha256: "sha",
    identityEnc: "key",
    startedAt: nowIso(),
    heartbeatAt: nowIso(),
    ...over,
  });
  return id;
}

export const installOf = async (db: TestDb, appId: string) =>
  (
    await db
      .select()
      .from(appStoreInstalls)
      .where(eq(appStoreInstalls.appId, appId))
  )[0];
