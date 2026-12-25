import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { actorName } from "../../auth/current-user";
import { requireInstanceAdmin } from "../../membership";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { PAY_URL_MAX } from "../../types/team";
import { hasStack } from "../../deploy/preview-lifecycle/slots";
import { recordActivity } from "../activity";
import { withKeyedLock } from "../keyed-mutex";
import {
  clearSuspendedPageFor,
  syncSuspendedPagesSoon,
} from "./suspended-page";
import {
  isRunning,
  remembered,
  startRows,
  stopInFlight,
  stopRows,
  type Running,
  type TeamSwitchResult,
} from "./running";

export const lifecycleLock = (teamId: string) => `team-lifecycle:${teamId}`;

export async function teamState(teamId: string) {
  const [row] = await getDb()
    .select({
      suspendedAt: teamsTable.suspendedAt,
      suspendedPayUrl: teamsTable.suspendedPayUrl,
      terminateAfter: teamsTable.terminateAfter,
    })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (!row) throw userError("teams.notFound");
  return row;
}

/** Staff: stop every App, database and preview of a team and make it read-only for its members. */
export async function suspendTeam(
  teamId: string,
  reason?: string | null,
  payUrl?: string | null,
): Promise<TeamSwitchResult> {
  await requireInstanceAdmin();
  return applyTeamSuspension(teamId, {
    reason,
    payUrl,
    actor: await actorName(),
  });
}

export interface SuspensionOptions {
  reason?: string | null;
  /** Where members go to pay, shown on their banner: an absolute https URL. */
  payUrl?: string | null;
  actor: string;
}

/** Ungated, for the hosting engine too: the caller holds its own gate. A second call changes nothing, its link included. */
export async function applyTeamSuspension(
  teamId: string,
  opts: SuspensionOptions,
): Promise<TeamSwitchResult> {
  return withKeyedLock(lifecycleLock(teamId), () =>
    suspendLocked(teamId, opts),
  );
}

export function checkedPayUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (value.length > PAY_URL_MAX)
    throw userError("teams.suspended.payUrlTooLong", { max: PAY_URL_MAX });
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw userError("teams.suspended.payUrlInvalid");
  }
  if (url.protocol !== "https:" || !url.hostname)
    throw userError("teams.suspended.payUrlInvalid");
  return url.toString();
}

/** applyTeamSuspension's body, for a caller already holding the team's lifecycle lock. */
export async function suspendLocked(
  teamId: string,
  opts: SuspensionOptions,
): Promise<TeamSwitchResult> {
  const payUrl = checkedPayUrl(opts.payUrl);
  if ((await teamState(teamId)).suspendedAt) return { failed: [] };
  const db = getDb();
  const apps = await db
    .select({
      id: appsTable.id,
      status: appsTable.status,
      before: appsTable.statusBeforeDeploy,
    })
    .from(appsTable)
    .where(eq(appsTable.teamId, teamId));
  const databases = await db
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(
      and(
        eq(databasesTable.teamId, teamId),
        eq(databasesTable.status, "running"),
      ),
    );
  // A suspended App's previews are its own suspension's.
  const previews = (
    await db
      .select({
        id: appPreviewsTable.id,
        status: appPreviewsTable.status,
        tornDownAt: appPreviewsTable.tornDownAt,
        latestDeploymentId: appPreviewsTable.latestDeploymentId,
      })
      .from(appPreviewsTable)
      .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
      .where(and(eq(appsTable.teamId, teamId), isNull(appsTable.suspendedAt)))
  ).filter(hasStack);

  const rows = await db.transaction(async (tx) => {
    await tx
      .update(teamsTable)
      .set({
        suspendedAt: nowIso(),
        suspendedReason: opts.reason?.trim() || null,
        suspendedPayUrl: payUrl,
      })
      .where(eq(teamsTable.id, teamId));
    const all: Running[] = [
      ...apps
        .filter(isRunning)
        .map((a) => ({ kind: "app" as const, id: a.id })),
      ...databases.map((d) => ({ kind: "database" as const, id: d.id })),
      ...previews.map((p) => ({ kind: "preview" as const, id: p.id })),
    ];
    if (!all.length) return [];
    return (await tx
      .insert(suspensionRunning)
      .values(all.map((r) => ({ ...r, teamId })))
      .onConflictDoNothing()
      .returning({
        kind: suspensionRunning.kind,
        id: suspensionRunning.id,
      })) as Running[];
  });

  await stopInFlight(apps.map((a) => a.id));
  const { failed } = await stopRows(rows);
  void syncSuspendedPagesSoon();

  await recordActivity(
    "instance",
    activityText("teams.suspended", { failed: failed.length }),
    opts.actor,
    null,
    teamId,
  );
  return { failed };
}

/** Staff: change or remove where a suspended team is sent to pay. Nothing is stopped or started. */
export async function setTeamSuspensionPayUrl(
  teamId: string,
  url: string | null,
): Promise<void> {
  await requireInstanceAdmin();
  const payUrl = checkedPayUrl(url);
  const actor = await actorName();
  await withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await teamState(teamId)).suspendedAt)
      throw userError("teams.notSuspended");
    await getDb()
      .update(teamsTable)
      .set({ suspendedPayUrl: payUrl })
      .where(eq(teamsTable.id, teamId));
    await recordActivity(
      "instance",
      activityText(payUrl ? "teams.payUrlChanged" : "teams.payUrlRemoved"),
      actor,
      null,
      teamId,
    );
  });
}

/** Staff: lift a suspension, starting again exactly what was running when it began. */
export async function reactivateTeam(
  teamId: string,
): Promise<TeamSwitchResult> {
  await requireInstanceAdmin();
  return releaseTeamSuspension(teamId, { actor: await actorName() });
}

/** Ungated, for the hosting engine too. A closing team needs its closure cancelled first. */
export async function releaseTeamSuspension(
  teamId: string,
  opts: { actor: string },
): Promise<TeamSwitchResult> {
  return withKeyedLock(lifecycleLock(teamId), async () => {
    const state = await teamState(teamId);
    if (!state.suspendedAt) return { failed: [] };
    if (state.terminateAfter) throw userError("teams.closing.cancelFirst");
    const db = getDb();
    await db
      .update(teamsTable)
      .set({ suspendedAt: null, suspendedReason: null, suspendedPayUrl: null })
      .where(eq(teamsTable.id, teamId));
    // Before the Apps start: the page's routers outrank theirs.
    await clearSuspendedPageFor(teamId);
    const { failed } = await startRows(await remembered(teamId, null));
    await db
      .delete(suspensionRunning)
      .where(
        and(
          eq(suspensionRunning.teamId, teamId),
          isNull(suspensionRunning.appId),
        ),
      );
    await recordActivity(
      "instance",
      activityText("teams.reactivated", { failed: failed.length }),
      opts.actor,
      null,
      teamId,
    );
    return { failed };
  });
}
