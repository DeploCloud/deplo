import "server-only";

import { and, eq, inArray, notInArray } from "drizzle-orm";

import { type DbTx } from "../../db/client";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import {
  PROJECT_SCOPED_CAPABILITIES,
  boundedBy,
  expandLegacyCapabilities,
  NODE_GRANTABLE_CAPABILITIES,
} from "../../membership-shared";
import { withView } from "../folders/access";
import { permissionName } from "../../membership";
import {
  ALL_CAPABILITIES,
  type Capability,
  type Membership,
} from "../../types/identity";
import { type Db } from "./role-guards";
import { userError } from "../../i18n/user-error";
import { memberCapabilityRow, syncExtensionGrants } from "./extension-grants";

// Strip these from everyone and the team locks itself out of member and team administration irrecoverably.
export const CRITICAL_CAPABILITIES: Capability[] = [
  "manage_members",
  "manage_roles",
  "manage_team",
];

export function effectiveRoleCapabilities(
  authored: Capability[],
  scoped: boolean,
): Capability[] {
  return withView(
    scoped ? boundedBy(authored, PROJECT_SCOPED_CAPABILITIES) : authored,
  );
}

export async function capabilitiesByMembership(
  db: Db,
  membershipIds: string[],
): Promise<Map<string, Capability[]>> {
  const byId = new Map<string, Capability[]>();
  if (membershipIds.length === 0) return byId;
  const rows = await db
    .select({
      membershipId: membershipCapabilitiesTable.membershipId,
      capability: membershipCapabilitiesTable.capability,
    })
    .from(membershipCapabilitiesTable)
    .where(inArray(membershipCapabilitiesTable.membershipId, membershipIds));
  for (const r of rows) {
    if (!(ALL_CAPABILITIES as string[]).includes(r.capability)) continue;
    const list = byId.get(r.membershipId) ?? [];
    list.push(r.capability as Capability);
    byId.set(r.membershipId, list);
  }
  return byId;
}

export async function adminHolders(
  tx: DbTx,
  teamId: string,
): Promise<{ userId: string; capability: string; suspended: boolean }[]> {
  return tx
    .select({
      userId: membershipsTable.userId,
      capability: membershipCapabilitiesTable.capability,
      suspended: usersTable.suspended,
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .innerJoin(
      membershipCapabilitiesTable,
      eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
    )
    .where(
      and(
        eq(membershipsTable.teamId, teamId),
        inArray(membershipCapabilitiesTable.capability, CRITICAL_CAPABILITIES),
      ),
    )
    .for("update", { of: [membershipsTable, membershipCapabilitiesTable] });
}

// Two concurrent role edits serialize here instead of both leaving the team with zero admins.
// Answers the administration someone who can sign in holds now, for assertTeamAdminCoverage.
export async function lockTeamMemberships(
  tx: DbTx,
  teamId: string,
): Promise<Set<string>> {
  await tx
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(eq(membershipsTable.teamId, teamId))
    .for("update");
  return new Set(
    (await adminHolders(tx, teamId))
      .filter((h) => !h.suspended)
      .map((h) => h.capability),
  );
}

// Runs inside the transaction so it sees the write, and throws to roll it back.
export async function assertTeamAdminCoverage(
  tx: DbTx,
  teamId: string,
  // A team whose administration was already only a suspended person's can still be edited.
  before: ReadonlySet<string>,
): Promise<void> {
  const holders = await adminHolders(tx, teamId);
  for (const cap of CRITICAL_CAPABILITIES)
    if (
      !holders.some(
        (h) => h.capability === cap && (!h.suspended || !before.has(cap)),
      )
    )
      throw userError("members.keepAdmin", { cap });
}

// A role edit re-writes membership_capabilities in the same transaction, so every check reads effective capabilities, never a role.
export async function syncMembersOfRole(
  tx: DbTx,
  teamId: string,
  roleId: string,
  authored: Capability[],
  scoped: boolean,
): Promise<number> {
  const caps = effectiveRoleCapabilities(authored, scoped);
  if (scoped) {
    const custom = await tx
      .select({ id: membershipsTable.id })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.teamId, teamId),
          eq(membershipsTable.roleId, roleId),
          eq(membershipsTable.customCapabilities, true),
        ),
      );
    if (custom.length > 0)
      await tx.delete(membershipCapabilitiesTable).where(
        and(
          inArray(
            membershipCapabilitiesTable.membershipId,
            custom.map((m) => m.id),
          ),
          notInArray(
            membershipCapabilitiesTable.capability,
            NODE_GRANTABLE_CAPABILITIES,
          ),
          memberCapabilityRow,
        ),
      );
  }
  const members = await tx
    .select({ id: membershipsTable.id })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.teamId, teamId),
        eq(membershipsTable.roleId, roleId),
        eq(membershipsTable.customCapabilities, false),
      ),
    );
  const ids = members.map((m) => m.id);
  if (ids.length > 0) await replaceMemberCapabilities(tx, ids, caps);
  // Its function permissions too, for custom holders as well: a scope change can take one out of their reach.
  await syncExtensionGrants(tx, { roleIds: [roleId] });
  return ids.length;
}

export async function replaceMemberCapabilities(
  tx: DbTx,
  membershipIds: string[],
  caps: Capability[],
): Promise<void> {
  await tx
    .delete(membershipCapabilitiesTable)
    .where(
      and(
        inArray(membershipCapabilitiesTable.membershipId, membershipIds),
        memberCapabilityRow,
      ),
    );
  await tx
    .insert(membershipCapabilitiesTable)
    .values(
      membershipIds.flatMap((membershipId) =>
        caps.map((capability) => ({ membershipId, capability })),
      ),
    );
}

function sanitizeCapabilities(caps: Capability[] | undefined): Capability[] {
  const set = new Set(expandLegacyCapabilities((caps ?? []) as string[]));
  set.add("view");
  return ALL_CAPABILITIES.filter((c) => set.has(c));
}

// Without this a plain manage_members holder could author a role more powerful than their own.
export function withinActor(
  caps: Capability[] | undefined,
  actor: Membership,
  subject: "role" | "token" = "role",
): Capability[] {
  const wanted = sanitizeCapabilities(caps);
  const beyond = wanted.filter(
    (c) => !actor.capabilities.includes(c) && !actor.outsidePlan?.includes(c),
  );
  if (beyond.length > 0)
    throw userError("members.roles.beyondYours", {
      subject,
      permissions: (locale) =>
        beyond.map((c) => permissionName(c)(locale)).join(", "),
    });
  return withView(wanted);
}
