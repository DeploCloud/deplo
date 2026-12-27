import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { currentExtension } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import {
  securityFindings,
  securityIgnores,
  workloadImages,
} from "../../db/schema/control-plane/security-updates";
import { newId, nowIso } from "../../ids";
import { requireCapability } from "../../membership";
import {
  activityText,
  namedTarget,
  type ActivityParams,
} from "../../i18n/activity-text";
import { recordActivity } from "../activity";
import { getDatabase } from "../databases/rows";
import { requireAppCapability } from "../node-access";
import { userError } from "../../i18n/user-error";

export const IGNORE_DAYS = [30, 90, 180] as const;
const VULN_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const MAX_REASON = 500;

export interface IgnoreTarget {
  appId?: string | null;
  databaseId?: string | null;
  vulnIds: string[];
}

// Both gates: the field's authScopes, and here the Capability inside the app's folder or team-wide.
async function resolveTarget(t: IgnoreTarget) {
  const vulnIds = [...new Set(t.vulnIds)];
  if (vulnIds.length === 0 || vulnIds.length > 500)
    throw userError("instance.securityUpdates.advisoryCount");
  if (!vulnIds.every((v) => VULN_ID.test(v)))
    throw userError("instance.securityUpdates.advisoryId");
  if (Boolean(t.appId) === Boolean(t.databaseId))
    throw userError("instance.securityUpdates.oneTarget");
  if (t.appId) {
    const { teamId, userId } = await requireAppCapability(
      t.appId,
      "ignore_security_updates",
    );
    const [app] = await getDb()
      .select({ name: apps.name })
      .from(apps)
      .where(and(eq(apps.id, t.appId), eq(apps.teamId, teamId)))
      .limit(1);
    if (!app) throw userError("apps.notFound");
    return {
      teamId,
      userId,
      appId: t.appId,
      databaseId: null,
      name: app.name,
      vulnIds,
    };
  }
  const { teamId, userId } = await requireCapability("ignore_security_updates");
  const db = await getDatabase(t.databaseId!);
  if (!db || db.teamId !== teamId) throw userError("databases.notFound");
  return {
    teamId,
    userId,
    appId: null,
    databaseId: db.id,
    name: db.name,
    vulnIds,
  };
}

function subjectOf(appId: string | null, databaseId: string | null) {
  return and(
    appId ? eq(securityIgnores.appId, appId) : isNull(securityIgnores.appId),
    databaseId
      ? eq(securityIgnores.databaseId, databaseId)
      : isNull(securityIgnores.databaseId),
  );
}

// "the openssl security update", or "3 security updates", for the Activity line.
async function describe(
  teamId: string,
  appId: string | null,
  databaseId: string | null,
  vulnIds: string[],
): Promise<ActivityParams> {
  const rows = await getDb()
    .selectDistinct({ name: securityFindings.packageName })
    .from(securityFindings)
    .innerJoin(
      workloadImages,
      and(
        eq(workloadImages.serverId, securityFindings.serverId),
        eq(workloadImages.workloadId, securityFindings.workloadId),
        eq(workloadImages.service, securityFindings.service),
      ),
    )
    .where(
      and(
        eq(workloadImages.teamId, teamId),
        appId
          ? and(eq(workloadImages.kind, "app"), eq(workloadImages.appId, appId))
          : eq(workloadImages.databaseId, databaseId!),
        inArray(securityFindings.vulnId, vulnIds),
      ),
    );
  const names = rows.map((r) => r.name).sort();
  if (names.length === 0)
    return vulnIds.length === 1
      ? { what: "id", last: vulnIds[0] }
      : { what: "many", count: vulnIds.length };
  return {
    what: "packages",
    rest: names.slice(0, -1).join(", ") || "none",
    last: names[names.length - 1],
  };
}

export async function ignoreSecurityUpdate(
  t: IgnoreTarget & { reason?: string | null; days?: number | null },
): Promise<void> {
  const target = await resolveTarget(t);
  const days = t.days ?? 90;
  if (!(IGNORE_DAYS as readonly number[]).includes(days))
    throw userError("instance.securityUpdates.days");
  const reason = (t.reason ?? "").trim().slice(0, MAX_REASON);
  const actor = await actorName();
  const now = nowIso();
  const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
  await getDb()
    .insert(securityIgnores)
    .values(
      target.vulnIds.map((vulnId) => ({
        id: newId("sig"),
        teamId: target.teamId,
        appId: target.appId,
        databaseId: target.databaseId,
        vulnId,
        reason,
        expiresAt,
        createdBy: actor,
        createdByUserId: target.userId,
        createdByExtension: currentExtension(),
        createdAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [
        securityIgnores.appId,
        securityIgnores.databaseId,
        securityIgnores.vulnId,
      ],
      set: {
        teamId: target.teamId,
        reason,
        expiresAt,
        createdBy: actor,
        createdByUserId: target.userId,
        createdByExtension: currentExtension(),
        createdAt: now,
      },
    });
  const what = await describe(
    target.teamId,
    target.appId,
    target.databaseId,
    target.vulnIds,
  );
  await recordActivity(
    "security_update",
    activityText("security.ignored", {
      ...what,
      ...namedTarget(target.appId ? "app" : "database", target.name),
      date: expiresAt.slice(0, 10),
      reason: reason || "none",
    }),
    actor,
    target.appId,
    target.teamId,
    null,
    target.databaseId,
  );
}

export async function unignoreSecurityUpdate(t: IgnoreTarget): Promise<void> {
  const target = await resolveTarget(t);
  const actor = await actorName();
  const removed = await getDb()
    .delete(securityIgnores)
    .where(
      // By app or database alone: resolveTarget checked the team, and a moved one keeps its old team's rows.
      and(
        subjectOf(target.appId, target.databaseId),
        inArray(securityIgnores.vulnId, target.vulnIds),
      ),
    )
    .returning({ id: securityIgnores.id });
  if (removed.length === 0) return;
  const what = await describe(
    target.teamId,
    target.appId,
    target.databaseId,
    target.vulnIds,
  );
  await recordActivity(
    "security_update",
    activityText("security.unignored", {
      ...what,
      ...namedTarget(target.appId ? "app" : "database", target.name),
    }),
    actor,
    target.appId,
    target.teamId,
    null,
    target.databaseId,
  );
}
