import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { cache } from "@/lib/request-cache";
import { getCurrentUser } from "../auth/current-user";
import { getDb } from "../db/client";
import {
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
} from "../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../db/schema/control-plane/identity";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locales";
import { roleText } from "../i18n/role-text";
import { translateError, UserError } from "../i18n/user-error";
import { holdsAPasskey, passkeyCountsForThisRequest } from "../passkey-policy";

export class PasswordChangeRequiredError extends UserError {
  constructor() {
    super("auth.setup.finishFirst");
    this.name = "PasswordChangeRequiredError";
  }
}

// Who asks for a second factor: a team, or one of its roles.
type TwoFactorMandate = { team: string; role?: string | null };

function mandateName(m: TwoFactorMandate, inTeam = false) {
  return (locale: Locale): string =>
    m.role
      ? translateError(
          locale,
          inTeam
            ? "auth.twoFactor.mandate.roleInTeam"
            : "auth.twoFactor.mandate.role",
          { role: roleText(locale, "name", m.role), team: m.team },
        )
      : m.team;
}

export class TwoFactorRequiredError extends UserError {
  readonly reason: string;
  constructor(
    readonly teamId: string,
    mandate: TwoFactorMandate,
  ) {
    super("auth.twoFactor.required", { mandate: mandateName(mandate) });
    this.name = "TwoFactorRequiredError";
    this.reason = mandateName(mandate)(DEFAULT_LOCALE);
  }
}

const memberGates = cache(
  async (
    userId: string,
    teamId: string,
  ): Promise<{
    satisfied: boolean;
    mandate?: TwoFactorMandate;
    mustChangePassword?: boolean;
  }> => {
    const rows = await getDb()
      .select({
        mustChangePassword: usersTable.mustChangePassword,
        enrolled: usersTable.twoFactorEnabled,
        hasPasskey: holdsAPasskey(usersTable.id),
        teamRequires: teamsTable.requireTwoFactor,
        teamName: teamsTable.name,
        roleRequires: teamRolesTable.requireTwoFactor,
        roleName: teamRolesTable.name,
      })
      .from(membershipsTable)
      .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
      .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
      .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
      .where(
        and(
          eq(membershipsTable.userId, userId),
          eq(membershipsTable.teamId, teamId),
          isNull(teamsTable.terminateAfter),
        ),
      )
      .limit(1);
    const r = rows[0];
    if (!r) return { satisfied: true };
    if (r.mustChangePassword)
      return { satisfied: false, mustChangePassword: true };
    if (r.enrolled) return { satisfied: true };
    if (r.hasPasskey && (await passkeyCountsForThisRequest()))
      return { satisfied: true };
    if (r.roleRequires)
      return {
        satisfied: false,
        mandate: { team: r.teamName, role: r.roleName },
      };
    if (r.teamRequires)
      return { satisfied: false, mandate: { team: r.teamName } };
    return { satisfied: true };
  },
);

export async function assertMemberGates(
  userId: string,
  teamId: string,
): Promise<void> {
  const { satisfied, mandate, mustChangePassword } = await memberGates(
    userId,
    teamId,
  );
  if (mustChangePassword) throw new PasswordChangeRequiredError();
  if (!satisfied) throw new TwoFactorRequiredError(teamId, mandate!);
}

export async function twoFactorMandateForCurrentUser(): Promise<
  ((locale: Locale) => string) | null
> {
  const user = await getCurrentUser();
  if (!user) return null;
  const rows = await getDb()
    .select({
      teamRequires: teamsTable.requireTwoFactor,
      teamName: teamsTable.name,
      roleRequires: teamRolesTable.requireTwoFactor,
      roleName: teamRolesTable.name,
    })
    .from(membershipsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, membershipsTable.teamId))
    .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
    .where(
      and(
        eq(membershipsTable.userId, user.id),
        isNull(teamsTable.terminateAfter),
      ),
    );
  for (const r of rows) {
    if (r.roleRequires)
      return mandateName({ team: r.teamName, role: r.roleName }, true);
    if (r.teamRequires) return mandateName({ team: r.teamName });
  }
  return null;
}
