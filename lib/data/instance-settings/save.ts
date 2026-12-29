import "server-only";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { nowIso } from "../../ids";

/** Ungated: every caller holds its own gate. */
export async function saveInstanceSettings(
  patch: Omit<
    Partial<typeof instanceSettings.$inferInsert>,
    "id" | "updatedAt"
  >,
): Promise<void> {
  const set = { ...patch, updatedAt: nowIso() };
  await getDb()
    .insert(instanceSettings)
    .values({ id: "default", ...set })
    .onConflictDoUpdate({ target: instanceSettings.id, set });
}
