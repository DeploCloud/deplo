import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { account as accountTable } from "../../db/schema/auth";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { isStaffUser } from "../../auth/staff-two-factor";
import { activityText } from "../../i18n/activity-text";
import { asLocale, type Locale } from "../../i18n/locales";
import { userError } from "../../i18n/user-error";
import type { Role } from "../../types/identity";
import { recordActivity } from "../activity";

export interface UserRecord {
  userId: string;
  name: string;
  email: string;
  /** Null follows the browser. */
  locale: Locale | null;
  /** Has chosen a password. */
  activated: boolean;
  staff: boolean;
}

/** Ungated, for the hosting engine: the caller holds its own gate. */
export async function readUser(
  by: { userId: string } | { email: string },
): Promise<UserRecord | null> {
  const db = getDb();
  const [user] = await db
    .select({
      userId: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      locale: usersTable.locale,
    })
    .from(usersTable)
    .where(
      "userId" in by
        ? eq(usersTable.id, by.userId)
        : eq(sql`lower(${usersTable.email})`, by.email.trim().toLowerCase()),
    )
    .limit(1);
  if (!user) return null;
  const passwords = await db.$count(
    accountTable,
    and(
      eq(accountTable.userId, user.userId),
      eq(accountTable.providerId, "credential"),
      isNotNull(accountTable.password),
    ),
  );
  return {
    ...user,
    locale: asLocale(user.locale),
    activated: passwords > 0,
    staff: await isStaffUser(user.userId),
  };
}

/** Ungated, for the hosting engine: the caller holds its own gate. Never a staff account. */
export async function setUserIdentity(
  userId: string,
  input: { name?: string; locale?: Locale | null },
  opts: { actor: string },
): Promise<void> {
  const name = input.name?.trim();
  if (name === "") throw userError("account.nameRequired");
  if (input.locale != null && !asLocale(input.locale))
    throw userError("locale.unknown");
  if (await isStaffUser(userId)) throw userError("members.users.staff");
  const db = getDb();
  const [user] = await db
    .select({ username: usersTable.username })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) throw userError("account.userNotFound");
  if (name === undefined && input.locale === undefined) return;
  await db
    .update(usersTable)
    .set({ name, locale: input.locale })
    .where(eq(usersTable.id, userId));
  await recordActivity(
    "instance",
    activityText("instance.userChanged", { user: user.username }),
    opts.actor,
  );
}

const EXPORT_PAGE = 500;

export interface UserExport {
  account: {
    userId: string;
    name: string;
    username: string;
    email: string;
    locale: Locale | null;
    createdAt: string;
  };
  teams: { teamId: string; name: string; role: Role }[];
  /** Of the teams they own, newest first. */
  activity: {
    id: string;
    teamId: string;
    type: string;
    message: string;
    actor: string;
    appId: string | null;
    databaseId: string | null;
    createdAt: string;
  }[];
  /** Dedicated IPs held now or before by the teams they own. */
  addresses: {
    address: string;
    teamId: string;
    teamName: string;
    appId: string | null;
    appName: string | null;
    assignedAt: string;
    releasedAt: string | null;
  }[];
  /** For the next page of `activity`; null on the last one. */
  cursor: string | null;
}

/** Ungated, for the hosting engine: the caller holds its own gate. Columns are named one by one, so no secret joins them. */
export async function exportUser(
  userId: string,
  cursor?: string | null,
): Promise<UserExport> {
  if (cursor && !/^\d{1,15}$/.test(cursor)) throw userError("api.badCursor");
  const db = getDb();
  const [account] = await db
    .select({
      userId: usersTable.id,
      name: usersTable.name,
      username: usersTable.username,
      email: usersTable.email,
      locale: usersTable.locale,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!account) throw userError("account.userNotFound");
  const teams = await db
    .select({
      teamId: teamsTable.id,
      name: teamsTable.name,
      role: membershipsTable.role,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .where(eq(membershipsTable.userId, userId))
    .orderBy(asc(teamsTable.name), asc(teamsTable.id));
  const owned = teams.filter((t) => t.role === "owner").map((t) => t.teamId);
  const [log, addresses] = await Promise.all([
    db
      .select({
        seq: activitiesTable.seq,
        id: activitiesTable.id,
        teamId: activitiesTable.teamId,
        type: activitiesTable.type,
        message: activitiesTable.message,
        actor: activitiesTable.actor,
        appId: activitiesTable.appId,
        databaseId: activitiesTable.databaseId,
        createdAt: activitiesTable.createdAt,
      })
      .from(activitiesTable)
      .where(
        and(
          inArray(activitiesTable.teamId, owned),
          cursor ? lt(activitiesTable.seq, Number(cursor)) : undefined,
        ),
      )
      .orderBy(desc(activitiesTable.seq))
      .limit(EXPORT_PAGE + 1),
    db
      .select({
        address: ipAssignments.address,
        teamId: ipAssignments.teamId,
        teamName: ipAssignments.teamName,
        appId: ipAssignments.appId,
        appName: ipAssignments.appName,
        assignedAt: ipAssignments.assignedAt,
        releasedAt: ipAssignments.releasedAt,
      })
      .from(ipAssignments)
      .where(inArray(ipAssignments.teamId, owned))
      .orderBy(desc(ipAssignments.assignedAt)),
  ]);
  const page = log.slice(0, EXPORT_PAGE);
  return {
    account: { ...account, locale: asLocale(account.locale) },
    teams: teams.map((t) => ({ ...t, role: t.role as Role })),
    activity: page.map((a) => ({
      id: a.id,
      teamId: a.teamId!,
      type: a.type,
      message: a.message,
      actor: a.actor,
      appId: a.appId,
      databaseId: a.databaseId,
      createdAt: a.createdAt,
    })),
    addresses,
    cursor: log.length > EXPORT_PAGE ? String(page.at(-1)!.seq) : null,
  };
}
