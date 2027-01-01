import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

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
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { assertHostingProfile } from "../hosting/profile";
import { setAppStatus } from "../apps/lifecycle";
import { withKeyedLock } from "../keyed-mutex";
import { isSuspended } from "./bounds";
import {
  clearSuspendedPageFor,
  syncSuspendedPagesSoon,
} from "./suspended-page";
import {
  rowsTo,
  startRows,
  stopInFlight,
  stopLate,
  stopRows,
  TO_CHECK,
  TO_STOP,
  toStop,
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
  if (payUrl) await assertHostingProfile();
  return applyTeamSuspension(teamId, {
    reason,
    // Blank in the dialog is no answer: staff take the link away with setTeamSuspensionPayUrl.
    payUrl: payUrl || undefined,
    actor: await actorName(),
  });
}

export interface SuspensionOptions {
  reason?: string | null;
  /** Where members go to pay, shown on their banner: an absolute https URL. While suspended, null removes it and undefined keeps it. */
  payUrl?: string | null;
  actor: string;
  /** Called once the state is in the database, before anything is stopped or started. */
  onSaved?: () => void;
}

/** Ungated, for the hosting engine too: the caller holds its own gate. A second call changes only the link, when it brings one. */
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

/** applyTeamSuspension's body, for a caller already holding the team's lifecycle lock. `closesAt` dates a new suspension's closure with it. */
export async function suspendLocked(
  teamId: string,
  opts: SuspensionOptions,
  closesAt?: string,
): Promise<TeamSwitchResult> {
  const payUrl = checkedPayUrl(opts.payUrl);
  const state = await teamState(teamId);
  if (state.suspendedAt) {
    if (opts.payUrl !== undefined && payUrl !== state.suspendedPayUrl)
      await writePayUrl(teamId, payUrl, opts.actor);
    opts.onSaved?.();
    // Again: what the first one has not stopped yet.
    return stopRows(await rowsTo("stop", { teamId }));
  }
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
    .select({ id: databasesTable.id, status: databasesTable.status })
    .from(databasesTable)
    .where(
      and(
        eq(databasesTable.teamId, teamId),
        inArray(databasesTable.status, ["running", "error"]),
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
        serverId: appPreviewsTable.serverId,
      })
      .from(appPreviewsTable)
      .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
      .where(and(eq(appsTable.teamId, teamId), isNull(appsTable.suspendedAt)))
  ).filter(hasStack);

  await db.transaction(async (tx) => {
    await tx
      .update(teamsTable)
      .set({
        suspendedAt: nowIso(),
        suspendedReason: opts.reason?.trim() || null,
        suspendedPayUrl: payUrl,
        terminateAfter: closesAt,
        closingSince: closesAt && nowIso(),
      })
      .where(eq(teamsTable.id, teamId));
    const all: Running[] = [
      ...apps.map((a) => ({
        kind: "app" as const,
        id: a.id,
        stopError: toStop(a),
      })),
      ...databases.map((d) => ({
        kind: "database" as const,
        id: d.id,
        stopError: d.status === "error" ? TO_CHECK : TO_STOP,
      })),
      ...previews.map((p) => ({
        kind: "preview" as const,
        id: p.id,
        stopError: TO_STOP,
      })),
    ].filter((r) => r.stopError);
    if (all.length)
      await tx
        .insert(suspensionRunning)
        .values(all.map((r) => ({ ...r, teamId })))
        // Left by a reactivation that has not finished: it is owed a start whatever its status says.
        .onConflictDoUpdate({
          target: [suspensionRunning.kind, suspensionRunning.id],
          set: { stopError: TO_STOP },
        });
  });

  opts.onSaved?.();
  tellStateChanged(teamId);
  await stopInFlight(apps.map((a) => a.id));
  const { failed } = await stopRows(await rowsTo("stop", { teamId }));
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

async function writePayUrl(
  teamId: string,
  payUrl: string | null,
  actor: string,
): Promise<void> {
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
}

/** Staff: change or remove where a suspended team is sent to pay. Nothing is stopped or started. */
export async function setTeamSuspensionPayUrl(
  teamId: string,
  url: string | null,
): Promise<void> {
  await requireInstanceAdmin();
  const payUrl = checkedPayUrl(url);
  if (payUrl) await assertHostingProfile();
  const actor = await actorName();
  await withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await teamState(teamId)).suspendedAt)
      throw userError("teams.notSuspended");
    await writePayUrl(teamId, payUrl, actor);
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
  opts: Pick<SuspensionOptions, "actor" | "onSaved">,
): Promise<TeamSwitchResult> {
  return withKeyedLock(lifecycleLock(teamId), async () => {
    const state = await teamState(teamId);
    if (!state.suspendedAt) {
      opts.onSaved?.();
      // Again: what the first one has not started yet.
      return startRows(await rowsTo("start", { teamId }));
    }
    if (state.terminateAfter) throw userError("teams.closing.cancelFirst");
    const db = getDb();
    await db
      .update(teamsTable)
      .set({ suspendedAt: null, suspendedReason: null, suspendedPayUrl: null })
      .where(eq(teamsTable.id, teamId));
    // Each reactivation has its own 24 hours to start what it owes.
    await db
      .update(suspensionRunning)
      .set({ startFailedAt: null })
      .where(eq(suspensionRunning.teamId, teamId));
    opts.onSaved?.();
    tellStateChanged(teamId);
    // Before the Apps start: the page's routers outrank theirs.
    await clearSuspendedPageFor(teamId);
    const { failed } = await startRows(await rowsTo("start", { teamId }));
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

/** A restore or a move that was already running when the suspension arrived brought it back up. Called holding no lock of its own. */
export async function stopIfSuspended(
  teamId: string,
  r: { kind: "app" | "database"; id: string },
): Promise<void> {
  const off = () => isSuspended(teamId, r.kind === "app" ? r.id : null);
  if (!(await off())) return;
  await withKeyedLock(lifecycleLock(teamId), async () => {
    if (await off()) await stopLate(teamId, [r]);
  });
}

/** Deplo's own deploy landed on a suspended App: it stays off, and is owed only the start it already was. Called holding no lock; false when it is not suspended. */
export async function stopLanded(
  teamId: string,
  appId: string,
): Promise<boolean> {
  if (!(await isSuspended(teamId, appId))) return false;
  return withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await isSuspended(teamId, appId))) return false;
    const { failed } = await stopRows([{ kind: "app", id: appId }]);
    for (const f of failed) {
      console.warn(`[deplo] ${appId} is suspended but may run: ${f.error}`);
      await setAppStatus(appId, "idle");
    }
    return true;
  });
}

/** Runs `start` unless the team or its App is suspended, which it cannot become meanwhile. Called holding no lock. */
export async function unlessSuspended(
  teamId: string,
  appId: string,
  start: () => Promise<void>,
): Promise<void> {
  await withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await isSuspended(teamId, appId))) await start();
  });
}
