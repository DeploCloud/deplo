import "server-only";

import { and, eq } from "drizzle-orm";

import {
  actorName,
  getCurrentUser,
  signedInUserId,
} from "../../auth/current-user";
import { startSessionForUser } from "../../auth/sign-in";
import { isStaffUser } from "../../auth/staff-two-factor";
import { getDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { apps } from "../../db/schema/control-plane/apps";
import { teams, users } from "../../db/schema/control-plane/identity";
import { activityText } from "../../i18n/activity-text";
import { UserError, userError } from "../../i18n/user-error";
import { requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { instancePublicBaseUrl } from "../instance-settings/settings-store";
import {
  consumeLink,
  dropSpentLoginLinks,
  insertLink,
  type IssuedLink,
} from "./store";

const LOGIN_TTL_MS = 2 * 60_000;

export type LoginLinkTarget = { teamId: string } | { appId: string };

async function teamOfApp(appId: string): Promise<string> {
  const [app] = await getDb()
    .select({ teamId: apps.teamId })
    .from(apps)
    .where(eq(apps.id, appId))
    .limit(1);
  if (!app) throw userError("apps.notFound");
  return app.teamId;
}

/** Staff: a link that signs a customer in and lands on their team or App. Never for staff. */
export async function issueLoginLink(
  userId: string,
  target: LoginLinkTarget,
): Promise<IssuedLink> {
  await requireInstanceAdmin();
  return makeLoginLink(userId, target);
}

/** Ungated, for the Hosting extension too: the caller holds its own gate. Staff are still refused here. */
export async function makeLoginLink(
  userId: string,
  target: LoginLinkTarget,
): Promise<IssuedLink> {
  const db = getDb();
  const actor = await actorName();
  const [person] = await db
    .select({ name: users.name, suspended: users.suspended })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!person) throw userError("account.userNotFound");
  if (person.suspended) throw userError("auth.signIn.suspended");
  if (await isStaffUser(userId)) throw userError("accountLinks.staff");
  const teamId =
    "appId" in target ? await teamOfApp(target.appId) : target.teamId;
  const [member] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.teamId, teamId)))
    .limit(1);
  if (!member) throw userError("accountLinks.notMember");

  await dropSpentLoginLinks(db, userId);
  const link = await insertLink(db, await instancePublicBaseUrl(), {
    kind: "login",
    userId,
    ttlMs: LOGIN_TTL_MS,
    ...("appId" in target
      ? { targetAppId: target.appId }
      : { targetTeamId: target.teamId }),
  });
  await recordActivity(
    "instance",
    activityText("instance.loginLink", { name: person.name }),
    actor,
    null,
    teamId,
  );
  return link;
}

/** Where a link that opens nothing leads. Whoever is signed in never sees the sign-in page, so they are told in the panel. */
export async function refusedLink(
  why: "expired" | "suspended" | "busy",
): Promise<string> {
  return `${(await getCurrentUser()) ? "/" : "/login"}?link=${why}`;
}

/** Spends a login link and answers where its browser goes next: the page, the sign-in step still owed, or why not. */
export async function openLoginLink(rawToken: string): Promise<string> {
  const db = getDb();
  const link = await consumeLink(db, "login", rawToken);
  if (!link) return refusedLink("expired");
  const [at] = link.targetAppId
    ? await db
        .select({ teamId: teams.id, team: teams.slug, app: apps.slug })
        .from(apps)
        .innerJoin(teams, eq(teams.id, apps.teamId))
        .where(eq(apps.id, link.targetAppId))
        .limit(1)
    : await db
        .select({ teamId: teams.id, team: teams.slug })
        .from(teams)
        .where(eq(teams.id, link.targetTeamId!))
        .limit(1);
  if (!at) return refusedLink("expired");
  const before = await signedInUserId();
  // Somebody else was in: without a word they could go on in an account that is not theirs.
  const page =
    ("app" in at ? `/${at.team}/apps/${at.app}` : `/${at.team}`) +
    (before && before !== link.userId ? "?link=switched" : "");
  try {
    const owed = await startSessionForUser(link.userId, at.teamId);
    return owed
      ? `/login?${new URLSearchParams({ link: owed, next: page })}`
      : page;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return refusedLink(
      e.key === "auth.signIn.suspended" ? "suspended" : "expired",
    );
  }
}
