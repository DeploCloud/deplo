import "server-only";

import { and, eq, inArray, isNotNull, lte, notExists, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { requireInstanceAdmin } from "../../membership";
import { actorName, getCurrentUser } from "../../auth/current-user";
import { isStaffUser } from "../../auth/staff-two-factor";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { recordActivity } from "../activity";
import { withKeyedLock } from "../keyed-mutex";
import { instanceFrozen } from "../deplo-move/freeze";
import { instanceOwnerUserId } from "../instance-owner";
import { SETTINGS_ID } from "../instance-settings/settings-store";
import { purgeTeam } from "../team-delete";
import { clampInt } from "../docker-cleanup/policy";
import { isHostingProfile } from "../hosting/profile";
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
  const actor = await actorName();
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
    actor,
  );
  return value;
}

/** Staff: suspend a team now and delete everything in it once the grace period ends. */
export async function closeTeam(
  teamId: string,
  reason?: string | null,
): Promise<string> {
  await requireInstanceAdmin();
  return scheduleTeamClosure(teamId, { reason, actor: await actorName() });
}

/** Ungated, for the hosting engine too. Returns when the team is deleted; a second call keeps that date. */
export async function scheduleTeamClosure(
  teamId: string,
  opts: { reason?: string | null; actor: string; graceDays?: number },
): Promise<string> {
  return withKeyedLock(lifecycleLock(teamId), async () => {
    await suspendLocked(teamId, opts);
    const state = await teamState(teamId);
    if (state.terminateAfter) return state.terminateAfter;
    const days = opts.graceDays ?? (await teamClosureGraceDays());
    const at = new Date(Date.now() + days * DAY_MS).toISOString();
    await getDb()
      .update(teamsTable)
      .set({ terminateAfter: at })
      .where(eq(teamsTable.id, teamId));
    await recordActivity(
      "instance",
      activityText("teams.closing", { date: at.slice(0, 10) }),
      opts.actor,
      null,
      teamId,
    );
    return at;
  });
}

/** Whether the caller belongs to a closing team: with no other left, they see "No active services". */
export async function inClosingTeam(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  const [row] = await getDb()
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        isNotNull(teamsTable.terminateAfter),
      ),
    )
    .limit(1);
  return Boolean(row);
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
      .set({ terminateAfter: null })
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
  if (await instanceFrozen()) return 0;
  const db = getDb();
  const due = await db
    .select({ id: teamsTable.id })
    .from(teamsTable)
    .where(
      and(
        isNotNull(teamsTable.terminateAfter),
        lte(teamsTable.terminateAfter, now.toISOString()),
      ),
    );
  let closed = 0;
  for (const { id } of due) {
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
  }
  return closed;
}

// Only a hosting Deplo's accounts exist for their team; a standard Deplo keeps its people (decision 2026-12-25).
async function deleteUsersLeftWithoutTeam(userIds: string[]): Promise<void> {
  if (!userIds.length || !(await isHostingProfile())) return;
  const db = getDb();
  const owner = await instanceOwnerUserId();
  const alone = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(
      and(
        inArray(usersTable.id, userIds),
        notExists(
          db
            .select({ one: sql`1` })
            .from(membershipsTable)
            .where(eq(membershipsTable.userId, usersTable.id)),
        ),
      ),
    );
  for (const u of alone) {
    // Staff keep their account: it is how they reach the instance, not the team.
    if (u.id === owner || (await isStaffUser(u.id))) continue;
    await db.delete(usersTable).where(eq(usersTable.id, u.id));
  }
}
