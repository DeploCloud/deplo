import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, eq, inArray, isNotNull, like, notLike } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
  teamRoleCapabilities as teamRoleCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { userError } from "../../i18n/user-error";
import { memberHoldsTeamWide, roleExtensionGrants } from "../../membership";
import { type Role } from "../../types/identity";
import { experimentalFeaturesOn } from "../experimental-features/settings";
import { ensureTeamRoles } from "./builtin-roles";
import { type Db } from "./role-guards";

// A function permission is a role row beside the capabilities, named ext.<slug>.<function>.
export type UserPermission = NonNullable<Manifest["user_permissions"]>[number];

// shortcut: `instance` reach has no store yet (architecture §14), so only these reach a role; upgrade with instance permissions.
const ASSIGNABLE: readonly UserPermission["reach"][] = ["resource", "team"];

export const isExtensionPermission = (name: string) => name.startsWith("ext.");

/** Rows of a role that are Deplo capabilities, never an extension's function permission. */
export const capabilityRow = notLike(
  teamRoleCapabilitiesTable.capability,
  "ext.%",
);

export interface ExtensionPermissionGroup {
  slug: string;
  name: string;
  iconUrl: string | null;
  permissions: Pick<UserPermission, "name" | "label" | "reach">[];
}

const assignable = (m: Partial<Manifest>) =>
  (m.user_permissions ?? []).filter((u) => ASSIGNABLE.includes(u.reach));

async function activeManifests(
  db: Db,
): Promise<{ id: string; manifest: Partial<Manifest> }[]> {
  const rows = await db
    .select({
      id: extensionInstallations.id,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.status, "active"))
    .orderBy(extensionInstallations.slug);
  return rows.map((r) => ({
    id: r.id,
    manifest: r.manifest as Partial<Manifest>,
  }));
}

/** The function permissions a role can hold right now: active installations only. */
async function assignableNames(db: Db): Promise<Set<string>> {
  return new Set(
    (await activeManifests(db)).flatMap(({ manifest }) =>
      assignable(manifest).map((u) => u.name),
    ),
  );
}

/** One group per active extension with function permissions, for the roles editor; none with experimental features off. */
export async function extensionPermissionGroups(): Promise<
  ExtensionPermissionGroup[]
> {
  if (!(await experimentalFeaturesOn())) return [];
  return (await activeManifests(getDb())).flatMap(({ id, manifest: m }) => {
    const permissions = assignable(m).map(({ name, label, reach }) => ({
      name,
      label,
      reach,
    }));
    if (!permissions.length) return [];
    return [
      {
        slug: m.slug ?? "",
        name: m.name ?? m.slug ?? "",
        iconUrl: m.ui?.icon ? `/api/extensions/${id}/ui/${m.ui.icon}` : null,
        permissions,
      },
    ];
  });
}

/** The function permissions each role holds that an active extension still declares. */
export async function roleExtensionPermissions(
  db: Db,
  roleIds: string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (roleIds.length === 0) return out;
  const live = await assignableNames(db);
  const rows = await db
    .select({
      roleId: teamRoleCapabilitiesTable.roleId,
      name: teamRoleCapabilitiesTable.capability,
    })
    .from(teamRoleCapabilitiesTable)
    .where(
      and(
        inArray(teamRoleCapabilitiesTable.roleId, roleIds),
        like(teamRoleCapabilitiesTable.capability, "ext.%"),
      ),
    );
  for (const r of rows)
    if (live.has(r.name))
      out.set(r.roleId, [...(out.get(r.roleId) ?? []), r.name]);
  return out;
}

/** Replaces a role's visible function permissions; an actor gives only what their own role holds, like a capability. */
export async function writeRoleExtensionPermissions(
  tx: DbTx,
  roleId: string,
  wanted: string[],
  actor: { userId: string; teamId: string },
): Promise<void> {
  const live = await assignableNames(tx);
  const names = [...new Set(wanted)];
  const unknown = names.filter((n) => !live.has(n));
  if (unknown.length)
    throw userError("members.roles.extensionGone", {
      permissions: unknown.join(", "),
    });
  const current = await roleExtensionPermissions(tx, [roleId]);
  const held = new Set(
    await roleExtensionGrants(actor.userId, actor.teamId, tx),
  );
  const before = new Set(current.get(roleId) ?? []);
  const beyond = names.filter((n) => !before.has(n) && !held.has(n));
  if (beyond.length)
    throw userError("members.roles.beyondYours", {
      subject: "role",
      permissions: beyond.join(", "),
    });
  if (live.size)
    await tx
      .delete(teamRoleCapabilitiesTable)
      .where(
        and(
          eq(teamRoleCapabilitiesTable.roleId, roleId),
          inArray(teamRoleCapabilitiesTable.capability, [...live]),
        ),
      );
  if (names.length)
    await tx
      .insert(teamRoleCapabilitiesTable)
      .values(names.map((capability) => ({ roleId, capability })));
}

/** The defaults one built-in role gets from every active extension. */
export async function builtinExtensionDefaults(
  db: Db,
  key: Role,
): Promise<string[]> {
  return (await activeManifests(db)).flatMap(({ manifest }) =>
    assignable(manifest)
      .filter((u) => u.defaults[key])
      .map((u) => u.name),
  );
}

/** Gives every team's built-in roles the manifest's defaults; a row already there is left as it is. */
export async function grantExtensionDefaults(
  tx: DbTx,
  manifest: Manifest,
): Promise<void> {
  const perms = assignable(manifest);
  if (!perms.length) return;
  const roles = await tx
    .select({ id: teamRolesTable.id, key: teamRolesTable.builtinKey })
    .from(teamRolesTable)
    .where(isNotNull(teamRolesTable.builtinKey));
  const rows = roles.flatMap((r) =>
    perms
      .filter((u) => u.defaults[r.key as Role])
      .map((u) => ({ roleId: r.id, capability: u.name })),
  );
  if (rows.length)
    await tx
      .insert(teamRoleCapabilitiesTable)
      .values(rows)
      .onConflictDoNothing();
}

/** Uninstalling takes the extension's function permissions out of every role and member; a reinstall starts from its defaults. */
export async function revokeExtensionPermissions(slug: string): Promise<void> {
  const prefix = `ext.${slug}.%`;
  await getDb().transaction(async (tx) => {
    await tx
      .delete(teamRoleCapabilitiesTable)
      .where(like(teamRoleCapabilitiesTable.capability, prefix));
    await tx
      .delete(membershipCapabilitiesTable)
      .where(like(membershipCapabilitiesTable.capability, prefix));
  });
}

export interface ExtensionPerson {
  // The function permissions the person's role holds; a hand-picked "Custom" set holds none.
  extensionPermissions: string[];
  wholeTeam: boolean;
}

/** What filter 3 reads about a member beyond their capabilities: their role's function permissions and reach. */
export async function extensionPerson(
  userId: string,
  teamId: string,
): Promise<ExtensionPerson> {
  const db = getDb();
  const [m] = await db
    .select({ roleId: membershipsTable.roleId })
    .from(membershipsTable)
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.teamId, teamId),
      ),
    )
    .limit(1);
  // A team nobody opened Members or Roles in has not adopted its built-in roles yet;
  // the sidebar adopts them here, before any click reaches the Judge.
  if (m && !m.roleId) await ensureTeamRoles(db, teamId);
  return {
    extensionPermissions: await roleExtensionGrants(userId, teamId),
    wholeTeam: await memberHoldsTeamWide(userId, teamId, "view"),
  };
}
