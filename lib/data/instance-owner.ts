import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { getDb, type DbTx } from "../db/client";
import { users as usersTable } from "../db/schema/control-plane/identity";
import { instanceSettings } from "../db/schema/control-plane/instance";
import { account as accountTable } from "../db/schema/auth";
import { nowIso } from "../ids";
import { assertUser, getCurrentUser } from "../auth/current-user";
import { verifyPassword } from "../crypto";
import { requireInstanceAdmin } from "../membership";
import { rateLimit, tooManyAttempts } from "../security";
import { userError } from "../i18n/user-error";
import { recordActivity } from "./activity";
import { stepUpCode } from "./two-factor";
import { activityText } from "../i18n/activity-text";

const SETTINGS_ID = "default";

export async function instanceOwnerUserId(tx?: DbTx): Promise<string | null> {
  const db = tx ?? getDb();
  const rows = await db
    .select({ ownerUserId: instanceSettings.ownerUserId })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return rows[0]?.ownerUserId ?? null;
}

export async function isInstanceOwner(
  userId: string,
  tx?: DbTx,
): Promise<boolean> {
  const owner = await instanceOwnerUserId(tx);
  return owner !== null && owner === userId;
}

// Only the instance owner changes the instance owner's access, in any team.
export async function assertNotInstanceOwnerOf(
  tx: DbTx,
  targetUserId: string,
  actingUserId: string,
): Promise<void> {
  const owner = await instanceOwnerUserId(tx);
  if (owner && targetUserId === owner && actingUserId !== owner)
    throw userError("teams.access.instanceOwner");
}

export async function viewerIsInstanceOwner(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  return isInstanceOwner(user.id);
}

export async function welcomePending(): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  const row = (
    await getDb()
      .select({
        ownerUserId: instanceSettings.ownerUserId,
        welcomeSeenAt: instanceSettings.welcomeSeenAt,
      })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ID))
      .limit(1)
  )[0];
  return row?.ownerUserId === user.id && !row.welcomeSeenAt;
}

export async function markWelcomeSeen(): Promise<boolean> {
  const user = await assertUser();
  const done = await getDb()
    .update(instanceSettings)
    .set({ welcomeSeenAt: nowIso(), updatedAt: nowIso() })
    .where(
      and(
        eq(instanceSettings.id, SETTINGS_ID),
        eq(instanceSettings.ownerUserId, user.id),
        isNull(instanceSettings.welcomeSeenAt),
      ),
    )
    .returning({ id: instanceSettings.id });
  return done.length > 0;
}

export async function transferInstanceOwner(input: {
  userId: string;
  password: string;
  code?: string;
}): Promise<void> {
  const { userId: actingUserId } = await requireInstanceAdmin();
  const actor = await assertUser();
  if (actor.twoFactorEnabled) await stepUpCode(input.code ?? "");
  const limit = await rateLimit(`account-reauth:${actingUserId}`, {
    limit: 6,
    windowMs: 5 * 60_000,
  });
  if (!limit.ok) throw tooManyAttempts(limit.retryAfterSec);

  const targetUsername = await getDb().transaction(async (tx) => {
    const settings = (
      await tx
        .select({ ownerUserId: instanceSettings.ownerUserId })
        .from(instanceSettings)
        .where(eq(instanceSettings.id, SETTINGS_ID))
        .for("update")
        .limit(1)
    )[0];
    const owner = settings?.ownerUserId ?? null;
    if (owner === null) throw userError("account.instanceOwner.none");
    if (owner !== actingUserId)
      throw userError("account.instanceOwner.ownerOnly");
    if (input.userId === actingUserId)
      throw userError("account.instanceOwner.alreadyYours");

    const me = (
      await tx
        .select({ password: accountTable.password })
        .from(accountTable)
        .where(
          and(
            eq(accountTable.userId, actingUserId),
            eq(accountTable.providerId, "credential"),
          ),
        )
        .limit(1)
    )[0];
    if (!me?.password) throw userError("account.passwordMissing");
    if (!(await verifyPassword(input.password, me.password)))
      throw userError("account.passwordWrong");

    const target = (
      await tx
        .select({
          id: usersTable.id,
          username: usersTable.username,
          isInstanceAdmin: usersTable.isInstanceAdmin,
          suspended: usersTable.suspended,
        })
        .from(usersTable)
        .where(eq(usersTable.id, input.userId))
        .for("update")
        .limit(1)
    )[0];
    if (!target) throw userError("account.userNotFound");
    if (target.suspended) throw userError("account.instanceOwner.suspended");
    if (!target.isInstanceAdmin)
      throw userError("account.instanceOwner.notAdmin");

    await tx
      .update(instanceSettings)
      .set({ ownerUserId: target.id, updatedAt: nowIso() })
      .where(eq(instanceSettings.id, SETTINGS_ID));
    return target.username;
  });

  await recordActivity(
    "member",
    activityText("instance.ownershipTransferred", { username: targetUsername }),
    actor.username,
    null,
  );
}
