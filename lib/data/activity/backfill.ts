import "server-only";

import { createHash } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  activities,
  activityParams,
} from "../../db/schema/control-plane/activity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { apps } from "../../db/schema/control-plane/apps";
import { databases } from "../../db/schema/control-plane/databases";
import { messagesFor } from "../../i18n/catalog";
import { DEFAULT_LOCALE } from "../../i18n/locales";
import { activityVariants, keyActivity } from "../../i18n/activity-match";
import { encodeActivityParams } from "./params";
import { instanceFrozen } from "../deplo-move/freeze";
import { nowIso } from "../../ids";

const BATCH = 500;
// Bump when the matching rules change, so every instance keys its old entries again.
const RULES = 2;

function englishCatalog(): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === "string") out.set(path, node);
    else if (node && typeof node === "object")
      for (const [k, v] of Object.entries(node))
        walk(v, path ? `${path}.${k}` : k);
  };
  walk(messagesFor(DEFAULT_LOCALE).activity, "");
  return out;
}

/** Keys entries written before they carried one; runs again only when the English catalog changes. */
export async function backfillActivityKeys(): Promise<number> {
  const catalog = englishCatalog();
  const print = createHash("sha256")
    .update(JSON.stringify([RULES, ...catalog]))
    .digest("hex");
  const db = getDb();
  const [settings] = await db
    .select({ print: instanceSettings.activityKeysCatalog })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, "default"));
  if (settings?.print === print) return 0;

  const variants = activityVariants(catalog);
  const names = await workloadNames();
  let keyed = 0;
  let after = "";
  for (;;) {
    if (await instanceFrozen()) return keyed;
    const rows = await db
      .select({
        id: activities.id,
        teamId: activities.teamId,
        message: activities.message,
      })
      .from(activities)
      .where(and(isNull(activities.messageKey), gt(activities.id, after)))
      .orderBy(asc(activities.id))
      .limit(BATCH);
    if (rows.length === 0) break;
    after = rows[rows.length - 1].id;
    for (const row of rows) {
      // "Started {app}" would swallow any sentence: an App or database must be one the team has.
      const m = keyActivity(variants, row.message, (params) =>
        (["app", "database"] as const).every(
          (p) =>
            params[p] === undefined ||
            names[p].has(`${row.teamId}\0${String(params[p])}`),
        ),
      );
      if (!m) continue;
      await db.transaction(async (tx) => {
        const done = await tx
          .update(activities)
          .set({ messageKey: m.key })
          .where(and(eq(activities.id, row.id), isNull(activities.messageKey)))
          .returning({ id: activities.id });
        const params = encodeActivityParams(m.params);
        if (done.length && params.length)
          await tx
            .insert(activityParams)
            .values(params.map((p) => ({ activityId: row.id, ...p })));
      });
      keyed++;
    }
  }
  const now = nowIso();
  await db
    .insert(instanceSettings)
    .values({ id: "default", activityKeysCatalog: print, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { activityKeysCatalog: print },
    });
  return keyed;
}

async function workloadNames() {
  const db = getDb();
  const key = (r: { teamId: string; name: string }) => `${r.teamId}\0${r.name}`;
  const [a, d] = await Promise.all([
    db.select({ teamId: apps.teamId, name: apps.name }).from(apps),
    db
      .select({ teamId: databases.teamId, name: databases.name })
      .from(databases),
  ]);
  return { app: new Set(a.map(key)), database: new Set(d.map(key)) };
}
