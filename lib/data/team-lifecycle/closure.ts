import "server-only";

import { and, desc, eq, isNotNull, lte, max } from "drizzle-orm";

import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { requireInstanceAdmin, teamsForUser } from "../../membership";
import { withoutRequestCache } from "../../request-cache";
import { userError } from "../../i18n/user-error";
import { actorName, getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { recordActivity } from "../activity";
import { withKeyedLock } from "../keyed-mutex";
import { instanceFrozen } from "../deplo-move/freeze";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { purgeTeam } from "../team-delete";
import { clampInt } from "../docker-cleanup/policy";
import { deleteUsersLeftWithoutTeam } from "./empty-team";
import { lifecycleLock, suspendLocked, teamState } from "./suspension";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CLOSURE_GRACE_DAYS = 7;
const MAX_CLOSURE_GRACE_DAYS = 365;

// Ungated: the closing flow and the sweep read it with no person behind them.
export async function teamClosureGraceDays(): Promise<number> {
  const [row] = await getDb()
    .select({ days: instanceSettings.teamClosureGraceDays })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return row?.days ?? DEFAULT_CLOSURE_GRACE_DAYS;
}

export async function setTeamClosureGraceDays(days: number): Promise<number> {
  await requireInstanceAdmin();
  return writeTeamClosureGraceDays(days, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function writeTeamClosureGraceDays(
  days: number,
  opts: { actor: string },
): Promise<number> {
  const value = clampInt(
    days,
    0,
    MAX_CLOSURE_GRACE_DAYS,
    DEFAULT_CLOSURE_GRACE_DAYS,
  );
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, teamClosureGraceDays: value, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { teamClosureGraceDays: value, updatedAt: now },
    });
  await recordActivity(
    "instance",
    activityText("teams.graceDaysSet", { days: value }),
    opts.actor,
  );
  return value;
}

/** Staff: suspend a team now and delete everything in it once the grace period ends. */
export async function closeTeam(
  teamId: string,
  reason?: string | null,
): Promise<string> {
  const { userId } = await requireInstanceAdmin();
  const actor = await actorName();
  return keepingATeam(userId, teamId, () =>
    scheduleTeamClosure(teamId, { reason, actor }),
  );
}

/** Refuses a closure that takes the caller's last team, and with it their way to cancel. */
export async function keepingATeam<T>(
  userId: string,
  teamId: string,
  close: () => Promise<T>,
  refused: "onlyTeam" | "adminOnlyTeam" = "onlyTeam",
): Promise<T> {
  // deleteTeam's lock: a close and a delete at once would each see the other team alive.
  return withKeyedLock(`team-delete:${userId}`, async () => {
    const mine = await withoutRequestCache(() => teamsForUser(userId));
    if (mine.length === 1 && mine[0]!.id === teamId)
      throw userError(`teams.closing.${refused}`);
    return close();
  });
}

/** The same rule when nobody may have clicked: no instance admin loses their last team. */
export async function keepingAdminsATeam<T>(
  teamId: string,
  close: () => Promise<T>,
): Promise<T> {
  const admins = await getDb()
    .select({ id: usersTable.id })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(
      and(
        eq(membershipsTable.teamId, teamId),
        eq(usersTable.isInstanceAdmin, true),
      ),
    )
    // One order for everyone: two closures never wait on each other's locks.
    .orderBy(desc(usersTable.id));
  return admins.reduce<() => Promise<T>>(
    (next, { id }) =>
      () =>
        keepingATeam(id, teamId, next, "adminOnlyTeam"),
    close,
  )();
}

/** Ungated, for the hosting engine too. Returns when the team is deleted; a second call keeps that date. */
export async function scheduleTeamClosure(
  teamId: string,
  opts: ClosureOptions,
): Promise<string> {
  return withKeyedLock(lifecycleLock(teamId), () =>
    closeTeamLocked(teamId, opts),
  );
}

interface ClosureOptions {
  reason?: string | null;
  actor: string;
  graceDays?: number;
  /** What the team still holds was promised until then. */
  notBefore?: string | null;
  /** Called with the date once it is in the database, before anything is stopped. */
  onSaved?: (closesAt: string) => void;
}

/** The closure itself, for a caller already holding the team's lifecycle lock. */
export async function closeTeamLocked(
  teamId: string,
  opts: ClosureOptions,
): Promise<string> {
  const state = await teamState(teamId);
  if (state.terminateAfter) {
    opts.onSaved?.(state.terminateAfter);
    return state.terminateAfter;
  }
  const days = opts.graceDays ?? (await teamClosureGraceDays());
  const soonest = new Date(Date.now() + days * DAY_MS).toISOString();
  const at =
    opts.notBefore && opts.notBefore > soonest ? opts.notBefore : soonest;
  if (state.suspendedAt) {
    await getDb()
      .update(teamsTable)
      .set({ terminateAfter: at, closingSince: nowIso() })
      .where(eq(teamsTable.id, teamId));
    opts.onSaved?.(at);
  } else
    // In one write: a panel that restarts while stopping has not lost the date it promised.
    await suspendLocked(
      teamId,
      {
        reason: opts.reason,
        actor: opts.actor,
        onSaved: () => opts.onSaved?.(at),
      },
      at,
    );
  await recordActivity(
    "instance",
    activityText("teams.closing", { date: at.slice(0, 10) }),
    opts.actor,
    null,
    teamId,
  );
  return at;
}

export interface ClosingTeam {
  id: string;
  name: string;
  closesAt: string;
  closureHeld: boolean;
}

/** The caller's closing teams: with no other left, members see "No active services" and an instance admin can cancel. */
export async function myClosingTeams(): Promise<ClosingTeam[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const rows = await getDb()
    .select({
      id: teamsTable.id,
      name: teamsTable.name,
      closesAt: teamsTable.terminateAfter,
      closingSince: teamsTable.closingSince,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        isNotNull(teamsTable.terminateAfter),
      ),
    )
    .orderBy(teamsTable.terminateAfter);
  const held = await heldByCopy();
  return rows.map(({ closingSince, ...t }) => ({
    ...t,
    closesAt: t.closesAt!,
    closureHeld: held(closingSince),
  }));
}

/** Tells which closures this Deplo holds for good: those decided before its last copy ended, whose backups the new Deplo names too (ADR-0035). */
export async function heldByCopy(): Promise<
  (closingSince: string | null) => boolean
> {
  const [copy] = await getDb()
    .select({ at: max(deploMoves.finishedAt) })
    .from(deploMoves)
    .where(and(eq(deploMoves.side, "source"), eq(deploMoves.state, "done")));
  const at = copy?.at;
  if (!at) return () => false;
  return (since) => !since || new Date(since) <= new Date(at);
}

/** Whether this Deplo may not land a closure now: it is being copied, a copy is landing in it, or the closure is held by a finished one. */
export async function closureHeld(
  closingSince: string | null,
): Promise<boolean> {
  if (await instanceFrozen()) return true;
  const copying = await getDb().$count(
    deploMoves,
    and(eq(deploMoves.side, "source"), eq(deploMoves.state, "copying")),
  );
  return copying > 0 || (await heldByCopy())(closingSince);
}

/** Staff: stop a closure inside its grace period. The team stays suspended. */
export async function cancelTeamClosure(teamId: string): Promise<void> {
  await requireInstanceAdmin();
  await cancelScheduledClosure(teamId, { actor: await actorName() });
}

/** Ungated, for the hosting engine too. */
export async function cancelScheduledClosure(
  teamId: string,
  opts: { actor: string },
): Promise<void> {
  await withKeyedLock(lifecycleLock(teamId), async () => {
    if (!(await teamState(teamId)).terminateAfter) return;
    await getDb()
      .update(teamsTable)
      .set({ terminateAfter: null, closingSince: null })
      .where(eq(teamsTable.id, teamId));
    await recordActivity(
      "instance",
      activityText("teams.closingCancelled"),
      opts.actor,
      null,
      teamId,
    );
  });
}

/** The lifecycle sweep: delete every team whose grace period is over, then whoever it leaves with no team. */
export async function runDueTeamClosures(now = new Date()): Promise<number> {
  const db = getDb();
  const due = await db
    .select({ id: teamsTable.id, since: teamsTable.closingSince })
    .from(teamsTable)
    .where(
      and(
        isNotNull(teamsTable.terminateAfter),
        lte(teamsTable.terminateAfter, now.toISOString()),
      ),
    );
  let closed = 0;
  for (const { id, since } of due) {
    try {
      if (await closureHeld(since)) continue;
      const members = (
        await db
          .select({ userId: membershipsTable.userId })
          .from(membershipsTable)
          .where(eq(membershipsTable.teamId, id))
      ).map((m) => m.userId);
      // Re-read under the lock: a closure cancelled since the list keeps its team.
      const purged = await withKeyedLock(lifecycleLock(id), async () => {
        const at = (await teamState(id).catch(() => null))?.terminateAfter;
        return !!at && new Date(at) <= now && (await purgeTeam(id, now));
      });
      if (!purged) continue;
      closed++;
      await deleteUsersLeftWithoutTeam(members);
    } catch (e) {
      console.warn(`[deplo] closing team ${id} did not finish:`, e);
    }
  }
  return closed;
}
