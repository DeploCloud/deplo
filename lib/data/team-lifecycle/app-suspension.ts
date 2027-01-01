import "server-only";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  ne,
  or,
} from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { hasStack } from "../../deploy/preview-lifecycle/slots";
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { assertHostingProfile } from "../hosting/profile";
import { withKeyedLock } from "../keyed-mutex";
import { beginAppPurge, destroyApp } from "../apps/delete";
import { teamBounds } from "./bounds";
import { lastAppLock } from "./empty-team";
import {
  cancelScheduledClosure,
  closeTeamLocked,
  closureHeld,
  keepingATeam,
  teamClosureGraceDays,
} from "./closure";
import {
  rowsTo,
  startRows,
  stopInFlight,
  stopRows,
  TO_STOP,
  toStop,
  type Running,
  type TeamSwitchResult,
} from "./running";
import {
  clearSuspendedPageFor,
  syncSuspendedPagesSoon,
} from "./suspended-page";
import {
  checkedPayUrl,
  lifecycleLock,
  releaseTeamSuspension,
  teamState,
  type SuspensionOptions,
} from "./suspension";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function appState(appId: string) {
  const [row] = await getDb()
    .select({
      teamId: appsTable.teamId,
      name: appsTable.name,
      status: appsTable.status,
      before: appsTable.statusBeforeDeploy,
      suspendedAt: appsTable.suspendedAt,
      suspendedPayUrl: appsTable.suspendedPayUrl,
      terminateAfter: appsTable.terminateAfter,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!row) throw userError("apps.notFound");
  return row;
}

/** Why an App of the active team is read-only: its own suspension, its team's, or neither. */
export async function appSuspension(
  appId: string,
): Promise<"app" | "team" | null> {
  const b = await teamBounds(await requireActiveTeamId());
  return b.suspendedApps.has(appId) ? "app" : b.suspended ? "team" : null;
}

/** Where a suspended App of the active team sends its people to pay, for its notice. */
export async function suspendedAppPayUrl(
  appId: string,
): Promise<string | null> {
  const teamId = await requireActiveTeamId();
  const [row] = await getDb()
    .select({ url: appsTable.suspendedPayUrl })
    .from(appsTable)
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
    .limit(1);
  return row?.url ?? null;
}

// Every lifecycle change of a team and its Apps queues on the team's lock.
async function underAppLock<T>(appId: string, fn: () => Promise<T>) {
  const { teamId } = await appState(appId);
  return withKeyedLock(lifecycleLock(teamId), fn);
}

/** Staff: stop one App and its previews and make it read-only for its team. */
export async function suspendApp(
  appId: string,
  reason?: string | null,
  payUrl?: string | null,
): Promise<TeamSwitchResult> {
  await requireInstanceAdmin();
  if (payUrl) await assertHostingProfile();
  return applyAppSuspension(appId, {
    reason,
    // Blank in the dialog is no answer: staff take the link away with setAppSuspensionPayUrl.
    payUrl: payUrl || undefined,
    actor: await actorName(),
  });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. A second call stops nothing, and a `payUrl` given with it replaces the link. */
export async function applyAppSuspension(
  appId: string,
  opts: SuspensionOptions,
): Promise<TeamSwitchResult> {
  return underAppLock(appId, () => suspendAppLocked(appId, opts));
}

async function suspendAppLocked(
  appId: string,
  opts: SuspensionOptions,
  terminateAfter?: string,
): Promise<TeamSwitchResult> {
  const payUrl = checkedPayUrl(opts.payUrl);
  const app = await appState(appId);
  if (app.suspendedAt) {
    if (opts.payUrl !== undefined && payUrl !== app.suspendedPayUrl)
      await writePayUrl(appId, app, payUrl, opts.actor);
    opts.onSaved?.();
    // Again: what the first one has not stopped yet.
    return stopRows(await rowsTo("stop", { appId }));
  }
  const teamSuspended = !!(await teamState(app.teamId)).suspendedAt;
  const db = getDb();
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
      .where(eq(appPreviewsTable.appId, appId))
  ).filter(hasStack);
  const mine: Running[] = [
    { kind: "app" as const, id: appId, stopError: toStop(app) },
    ...previews.map((p) => ({
      kind: "preview" as const,
      id: p.id,
      stopError: TO_STOP,
    })),
  ].filter((r) => r.stopError);

  await db.transaction(async (tx) => {
    await tx
      .update(appsTable)
      .set({
        suspendedAt: nowIso(),
        suspendedReason: opts.reason?.trim() || null,
        suspendedPayUrl: payUrl,
        // With the suspension, so a restart while it stops cannot lose a closure already promised.
        terminateAfter,
        closingSince: terminateAfter && nowIso(),
      })
      .where(eq(appsTable.id, appId));
    // What its suspended team already stopped becomes the App's to start again.
    const previewIds = previews.map((p) => p.id);
    await tx
      .update(suspensionRunning)
      .set({ appId })
      .where(
        and(
          eq(suspensionRunning.teamId, app.teamId),
          isNull(suspensionRunning.appId),
          or(
            and(
              eq(suspensionRunning.kind, "app"),
              eq(suspensionRunning.id, appId),
            ),
            previewIds.length
              ? and(
                  eq(suspensionRunning.kind, "preview"),
                  inArray(suspensionRunning.id, previewIds),
                )
              : undefined,
          ),
        ),
      );
    if (!mine.length) return;
    const insert = tx
      .insert(suspensionRunning)
      .values(mine.map((r) => ({ ...r, teamId: app.teamId, appId })));
    // The team's suspension already stopped a row it left; a reactivation that has not finished did not.
    await (teamSuspended
      ? insert.onConflictDoNothing()
      : insert.onConflictDoUpdate({
          target: [suspensionRunning.kind, suspensionRunning.id],
          set: { stopError: TO_STOP },
        }));
  });

  opts.onSaved?.();
  tellStateChanged(app.teamId, appId);
  await stopInFlight([appId]);
  const { failed } = await stopRows(await rowsTo("stop", { appId }));
  void syncSuspendedPagesSoon();
  await recordActivity(
    "instance",
    activityText("apps.suspended", { app: app.name, failed: failed.length }),
    opts.actor,
    appId,
    app.teamId,
  );
  return { failed };
}

/** Staff: change or remove where a suspended App is sent to pay. Nothing is stopped or started. */
export async function setAppSuspensionPayUrl(
  appId: string,
  url: string | null,
): Promise<void> {
  await requireInstanceAdmin();
  const payUrl = checkedPayUrl(url);
  if (payUrl) await assertHostingProfile();
  const actor = await actorName();
  await underAppLock(appId, async () => {
    const app = await appState(appId);
    if (!app.suspendedAt) throw userError("apps.notSuspended");
    await writePayUrl(appId, app, payUrl, actor);
  });
}

async function writePayUrl(
  appId: string,
  app: { name: string; teamId: string },
  payUrl: string | null,
  actor: string,
): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ suspendedPayUrl: payUrl })
    .where(eq(appsTable.id, appId));
  await recordActivity(
    "instance",
    activityText(payUrl ? "apps.payUrlChanged" : "apps.payUrlRemoved", {
      app: app.name,
    }),
    actor,
    appId,
    app.teamId,
  );
}

/** Staff: lift an App's suspension, starting again what was running when it began. */
export async function reactivateApp(appId: string): Promise<TeamSwitchResult> {
  await requireInstanceAdmin();
  const actor = await actorName();
  const result = await releaseAppSuspension(appId, { actor });
  const teamId = await stoppedWithItsApps(appId);
  return teamId ? releaseTeamSuspension(teamId, { actor }) : result;
}

// A team kept only for its Apps stops with the last one to close, and starts with the first to run again.
// One with another App not suspended was stopped whole by staff, and only the team's own button undoes that.
async function stoppedWithItsApps(appId: string): Promise<string | null> {
  const { teamId } = await appState(appId);
  const [team] = await getDb()
    .select({ on: teamsTable.deleteWhenEmpty, at: teamsTable.suspendedAt })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (!team?.on || !team.at) return null;
  const [live] = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        ne(appsTable.id, appId),
        isNull(appsTable.suspendedAt),
      ),
    )
    .limit(1);
  return live ? null : teamId;
}

/** Ungated, for the hosting engine too. A closing App needs its closure cancelled first. */
export async function releaseAppSuspension(
  appId: string,
  opts: Pick<SuspensionOptions, "actor" | "onSaved">,
): Promise<TeamSwitchResult> {
  return underAppLock(appId, async () => {
    const app = await appState(appId);
    if (!app.suspendedAt) {
      opts.onSaved?.();
      // Again: what the first one has not started yet.
      return startRows(await rowsTo("start", { appId }));
    }
    if (app.terminateAfter) throw userError("apps.closing.cancelFirst");
    const db = getDb();
    await db
      .update(appsTable)
      .set({ suspendedAt: null, suspendedReason: null, suspendedPayUrl: null })
      .where(eq(appsTable.id, appId));
    await db
      .update(suspensionRunning)
      .set({ startFailedAt: null })
      .where(eq(suspensionRunning.appId, appId));
    opts.onSaved?.();
    tellStateChanged(app.teamId, appId);
    let result: TeamSwitchResult = { failed: [] };
    if ((await teamState(app.teamId)).suspendedAt) {
      // Its team is still suspended: the team's reactivation starts it.
      await db
        .update(suspensionRunning)
        .set({ appId: null })
        .where(eq(suspensionRunning.appId, appId));
    } else {
      // Before it starts: the page's routers outrank its own.
      await clearSuspendedPageFor(app.teamId, undefined, appId);
      result = await startRows(await rowsTo("start", { appId }));
    }
    await recordActivity(
      "instance",
      activityText("apps.reactivated", {
        app: app.name,
        failed: result.failed.length,
      }),
      opts.actor,
      appId,
      app.teamId,
    );
    return result;
  });
}

/** Staff: suspend an App now and delete it once the grace period ends. */
export async function closeApp(
  appId: string,
  reason?: string | null,
): Promise<string> {
  const { userId } = await requireInstanceAdmin();
  const actor = await actorName();
  return closingApp(
    appId,
    () => scheduleAppClosure(appId, { reason, actor }),
    (teamId, close) => keepingATeam(userId, teamId, close),
  );
}

/** Runs an App's closure; one that takes its team along goes through `keeping`, which may refuse. */
export async function closingApp<T>(
  appId: string,
  close: () => Promise<T>,
  keeping: (teamId: string, close: () => Promise<T>) => Promise<T>,
): Promise<T> {
  const { teamId } = await appState(appId);
  return withKeyedLock(lastAppLock(teamId), async () => {
    const emptied = await emptiedTeam(appId);
    return emptied ? keeping(emptied, close) : close();
  });
}

/** Ungated, for the hosting engine too. Returns when the App is deleted; a second call keeps that date. */
export async function scheduleAppClosure(
  appId: string,
  opts: {
    reason?: string | null;
    actor: string;
    graceDays?: number;
    onSaved?: (closesAt: string) => void;
  },
): Promise<string> {
  const { onSaved, ...rest } = opts;
  const at = await underAppLock(appId, async () => {
    const app = await appState(appId);
    if (app.terminateAfter) {
      onSaved?.(app.terminateAfter);
      return app.terminateAfter;
    }
    const days = opts.graceDays ?? (await teamClosureGraceDays());
    const at = new Date(Date.now() + days * DAY_MS).toISOString();
    if (app.suspendedAt) {
      await getDb()
        .update(appsTable)
        .set({ terminateAfter: at, closingSince: nowIso() })
        .where(eq(appsTable.id, appId));
      onSaved?.(at);
      tellStateChanged(app.teamId, appId);
    } else
      await suspendAppLocked(
        appId,
        { ...rest, onSaved: () => onSaved?.(at) },
        at,
      );
    await recordActivity(
      "instance",
      activityText("apps.closing", { app: app.name, date: at.slice(0, 10) }),
      opts.actor,
      appId,
      app.teamId,
    );
    return at;
  });
  const teamId = await emptiedTeam(appId);
  if (teamId) {
    await withKeyedLock(lifecycleLock(teamId), async () => {
      // Asked again: an App born while this waited keeps its team.
      if (await emptiedTeam(appId))
        await closeTeamLocked(teamId, {
          ...rest,
          notBefore: await lastAppClosure(teamId),
        });
    });
    // Cancelled while its team was closing: that cancel looked at the team too early to keep it.
    if (!(await appState(appId)).terminateAfter)
      await cancelScheduledClosure(teamId, { actor: opts.actor });
  }
  return at;
}

// A team kept only for its Apps closes with the last one (this App), so its people see "No active services".
async function emptiedTeam(appId: string): Promise<string | null> {
  const { teamId } = await appState(appId);
  const [team] = await getDb()
    .select({ on: teamsTable.deleteWhenEmpty })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (!team?.on) return null;
  const [live] = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        ne(appsTable.id, appId),
        isNull(appsTable.terminateAfter),
      ),
    )
    .limit(1);
  return live ? null : teamId;
}

async function lastAppClosure(teamId: string): Promise<string | null> {
  const [last] = await getDb()
    .select({ at: max(appsTable.terminateAfter) })
    .from(appsTable)
    .where(eq(appsTable.teamId, teamId));
  return last?.at ?? null;
}

/** Staff: stop an App's closure inside its grace period. The App stays suspended. */
export async function cancelAppClosure(appId: string): Promise<void> {
  await requireInstanceAdmin();
  await cancelScheduledAppClosure(appId, { actor: await actorName() });
}

/** Ungated, for the hosting engine too. */
export async function cancelScheduledAppClosure(
  appId: string,
  opts: { actor: string },
): Promise<void> {
  const teamId = await underAppLock(appId, async () => {
    const app = await appState(appId);
    if (!app.terminateAfter) return null;
    // A purge claimed on another process lands between any two reads, so only the row lock settles it.
    const kept = await getDb().transaction(async (tx) => {
      const [row] = await tx
        .select({
          at: appsTable.terminateAfter,
          deletingAt: appsTable.deletingAt,
        })
        .from(appsTable)
        .where(eq(appsTable.id, appId))
        .for("update");
      if (!row?.at) return false;
      if (row.deletingAt) throw userError("apps.beingDeleted");
      await tx
        .update(appsTable)
        .set({ terminateAfter: null, closingSince: null })
        .where(eq(appsTable.id, appId));
      return true;
    });
    if (!kept) return null;
    tellStateChanged(app.teamId, appId);
    await recordActivity(
      "instance",
      activityText("apps.closingCancelled", { app: app.name }),
      opts.actor,
      appId,
      app.teamId,
    );
    return app.teamId;
  });
  if (!teamId) return;
  // The team closed with this App (above) stays, suspended like any cancelled closure (operator, 2026-12-25).
  const [team] = await getDb()
    .select({ on: teamsTable.deleteWhenEmpty, at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (team?.on && team.at) await cancelScheduledClosure(teamId, opts);
}

/** The lifecycle sweep: delete every App whose grace period is over, the way deleteApp does. */
export async function runDueAppClosures(now = new Date()): Promise<number> {
  const due = await getDb()
    .select({ id: appsTable.id, since: appsTable.closingSince })
    .from(appsTable)
    .where(
      and(
        isNotNull(appsTable.terminateAfter),
        lte(appsTable.terminateAfter, now.toISOString()),
      ),
    );
  let closed = 0;
  for (const { id, since } of due) {
    try {
      if (await closureHeld(since)) continue;
      // The claim re-reads under the row lock: a closure cancelled since the list keeps its App.
      const project = await underAppLock(id, () => beginAppPurge(id, now));
      if (!project) continue;
      await destroyApp(project, "Deplo");
      closed++;
    } catch (e) {
      console.warn(`[deplo] closing App ${id} did not finish:`, e);
    }
  }
  if (closed) void syncSuspendedPagesSoon();
  return closed;
}
