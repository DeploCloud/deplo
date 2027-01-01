import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
} from "../../db/schema/control-plane/access-control";
import { getCurrentUser } from "../../auth/current-user";
import { userError } from "../../i18n/user-error";
import { currentLocale } from "../../i18n/request-locale";
import { roleText } from "../../i18n/role-text";
import { meetsTwoFactorMandate } from "../../passkey-policy";

export type Db = ReturnType<typeof getDb> | DbTx;

const MAX_NAME = 40;
const MAX_DESCRIPTION = 160;

export function cleanRoleName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) throw userError("members.roles.nameRequired");
  if (name.length > MAX_NAME)
    throw userError("members.roles.nameTooLong", { max: MAX_NAME });
  return name;
}

export function cleanDescription(
  raw: string | undefined | null,
): string | null {
  const text = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!text) return null;
  if (text.length > MAX_DESCRIPTION)
    throw userError("members.roles.descriptionTooLong", {
      max: MAX_DESCRIPTION,
    });
  return text;
}

export async function roleInTeam(
  db: Db,
  teamId: string,
  roleId: string,
): Promise<{
  id: string;
  builtinKey: string | null;
  name: string;
  description: string | null;
  scoped: boolean;
  requireTwoFactor: boolean;
}> {
  const rows = await db
    .select({
      id: teamRolesTable.id,
      builtinKey: teamRolesTable.builtinKey,
      name: teamRolesTable.name,
      description: teamRolesTable.description,
      scoped: teamRolesTable.scoped,
      requireTwoFactor: teamRolesTable.requireTwoFactor,
    })
    .from(teamRolesTable)
    .where(
      and(eq(teamRolesTable.id, roleId), eq(teamRolesTable.teamId, teamId)),
    )
    .limit(1);
  const role = rows[0];
  if (!role) throw userError("members.roles.notFound");
  return role;
}

export async function assertNameFree(
  tx: DbTx,
  teamId: string,
  name: string,
  exceptRoleId: string | null,
): Promise<void> {
  const rows = await tx
    .select({ id: teamRolesTable.id, name: teamRolesTable.name })
    .from(teamRolesTable)
    .where(eq(teamRolesTable.teamId, teamId));
  const locale = currentLocale();
  const clash = rows.find(
    (r) =>
      r.id !== exceptRoleId &&
      [r.name, roleText(locale, "name", r.name)].some(
        (taken) => taken.toLowerCase() === name.toLowerCase(),
      ),
  );
  if (clash) throw userError("members.roles.nameTaken", { name });
}

export async function actorName(): Promise<string> {
  return (await getCurrentUser())?.name ?? "an admin";
}

export async function assertActorCanMandateTwoFactor(
  userId: string,
  roleId: string,
): Promise<void> {
  if (await meetsTwoFactorMandate(userId)) return;
  const holds = await getDb()
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.roleId, roleId),
      ),
    )
    .limit(1);
  if (holds.length > 0) throw userError("members.roles.twoFactorSelfFirst");
}
