import "server-only";

import { eq, sql } from "drizzle-orm";

import { isStaffUser } from "../auth/staff-two-factor";
import { isOriginProfile } from "../data/origin/profile";
import { getDb } from "../db/client";
import { memberships as membershipsTable } from "../db/schema/control-plane/access-control";
import { users as usersTable } from "../db/schema/control-plane/identity";
import { rateLimit } from "../security";
import { dispatchToTeams } from "./dispatch";
import { instanceAdminTeamIds } from "./server-teams";
import { localized } from "./text";

const BURST_LIMIT = 5;
const BURST_WINDOW_MS = 10 * 60_000;

export async function noteFailedLogin(subject: string): Promise<void> {
  const burst = await rateLimit(`failed-login:${subject}`, {
    limit: BURST_LIMIT,
    windowMs: BURST_WINDOW_MS,
  });
  if (burst.ok) return;

  try {
    const account = await membershipsOf(subject);
    if (account.length === 0) return;
    // On a Deplo with Origin a staff account's sign-ins are the provider's business, whatever team it joined.
    const teams =
      (await isOriginProfile()) && (await isStaffUser(account[0].userId))
        ? await instanceAdminTeamIds()
        : [...new Set(account.map((m) => m.teamId))];
    await dispatchToTeams(teams, {
      key: "failed_logins",
      dedupe: { id: `login:${subject}`, state: "burst" },
      ...localized((t) => ({
        title: t("security.failedLogins.title"),
        body: t("security.failedLogins.body", { subject }),
      })),
      path: "/activity",
    });
  } catch (e) {
    console.error("[deplo] failed-login alert failed:", e);
  }
}

async function membershipsOf(subject: string) {
  return getDb()
    .select({
      userId: membershipsTable.userId,
      teamId: membershipsTable.teamId,
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(eq(sql`lower(${usersTable.email})`, subject.toLowerCase()));
}
