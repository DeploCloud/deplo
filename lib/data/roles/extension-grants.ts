import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import {
  and,
  eq,
  inArray,
  isNotNull,
  like,
  ne,
  notExists,
  notInArray,
  notLike,
  sql,
} from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
  teamRoles as teamRolesTable,
  teamRoleCapabilities as teamRoleCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import {
  extensionInstallations,
  extensionUserGrants,
} from "../../db/schema/control-plane/extensions";
import { nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { memberExtensionGrants } from "../../membership";
import { type Role } from "../../types/identity";
import { assetUrl } from "../../extensions/files";
import { extensionMessages, localizeManifest } from "../../extensions/locales";
import { settingsPermission } from "../../extensions/settings-permission";
import { messagesFor } from "../../i18n/catalog";
import { asLocale, DEFAULT_LOCALE, type Locale } from "../../i18n/locales";
import { currentLocale } from "../../i18n/request-locale";
import { experimentalFeaturesOn } from "../experimental-features/settings";
import { type Db } from "./role-guards";

// A function permission is a row beside the capabilities, named ext.<slug>.<function>.
export type UserPermission = NonNullable<Manifest["user_permissions"]>[number];
type Reach = UserPermission["reach"];

// What roles hold; `instance` reach is given person by person instead (extension_user_grants, decisions §4i).
const ASSIGNABLE: readonly Reach[] = ["resource", "team"];

/** Rows of a role that are Deplo capabilities, never an extension's function permission. */
export const capabilityRow = notLike(
  teamRoleCapabilitiesTable.capability,
  "ext.%",
);

/** The same split on a member's effective set. */
export const memberCapabilityRow = notLike(
  membershipCapabilitiesTable.capability,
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

const hasSettings = (m: Partial<Manifest>) =>
  Object.keys(m.settings ?? {}).length > 0;

// Its instance-reach functions, and changing its settings when it asks for some.
const instanceWide = (m: Partial<Manifest>) => [
  ...(m.user_permissions ?? [])
    .filter((u) => u.reach === "instance")
    .map((u) => u.name),
  ...(m.slug && hasSettings(m) ? [settingsPermission(m.slug)] : []),
];

// An incompatible one runs nothing but keeps what roles and members were given, for when it is back.
async function liveManifests(db: Db): Promise<
  {
    id: string;
    version: string;
    active: boolean;
    manifest: Partial<Manifest>;
  }[]
> {
  const rows = await db
    .select({
      id: extensionInstallations.id,
      version: extensionInstallations.version,
      status: extensionInstallations.status,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .where(ne(extensionInstallations.status, "removed"))
    .orderBy(extensionInstallations.slug);
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    active: r.status === "active",
    manifest: r.manifest as Partial<Manifest>,
  }));
}

/** The function permissions anybody can hold right now, with their reach: a removed extension's are gone. */
async function assignableReaches(db: Db): Promise<Map<string, Reach>> {
  return new Map(
    (await liveManifests(db)).flatMap(({ manifest }) =>
      assignable(manifest).map((u) => [u.name, u.reach] as const),
    ),
  );
}

/** What a holder keeps of `names`, like effectiveRoleCapabilities: a limited reach keeps only `resource`. */
export function effectiveExtensionGrants(
  names: readonly string[],
  reaches: ReadonlyMap<string, Reach>,
  limited: boolean,
): string[] {
  return [...new Set(names)].filter((n) => {
    const reach = reaches.get(n);
    return reach === "resource" || (reach === "team" && !limited);
  });
}

/** effectiveExtensionGrants against the extensions installed right now. */
export async function effectiveExtensionGrantsNow(
  db: Db,
  names: readonly string[],
  limited: boolean,
): Promise<string[]> {
  return effectiveExtensionGrants(names, await assignableReaches(db), limited);
}

/** One group per installed extension, in `lang`; none with experimental features off. */
async function installedGroups(
  lang: string,
): Promise<(ExtensionPermissionGroup & { hasSettings: boolean })[]> {
  if (!(await experimentalFeaturesOn())) return [];
  return Promise.all(
    (await liveManifests(getDb())).map(
      async ({ id, version, active, manifest }) => {
        const m = localizeManifest(manifest, await extensionMessages(id, lang));
        return {
          slug: m.slug ?? "",
          name: m.name ?? m.slug ?? "",
          iconUrl:
            active && m.ui?.icon ? assetUrl(id, version, m.ui.icon) : null,
          permissions: (m.user_permissions ?? []).map(
            ({ name, label, reach }) => ({ name, label, reach }),
          ),
          hasSettings: hasSettings(m),
        };
      },
    ),
  );
}

/** The extensions with function permissions, for the role and member editors. */
export async function extensionPermissionGroups(
  lang: string,
): Promise<ExtensionPermissionGroup[]> {
  return (await installedGroups(lang))
    .filter((g) => g.permissions.length > 0)
    .map(({ slug, name, iconUrl, permissions }) => ({
      slug,
      name,
      iconUrl,
      permissions,
    }));
}

/** What an instance admin can give a person of each extension, for the account page: its instance-reach functions and its settings. */
export async function instancePermissionGroups(
  lang: string,
): Promise<ExtensionPermissionGroup[]> {
  const { extensionSettings } = messagesFor(asLocale(lang) ?? DEFAULT_LOCALE)
    .account.userEditor.permissions;
  return (await installedGroups(lang))
    .map(({ hasSettings: settable, ...g }) => ({
      ...g,
      permissions: [
        ...g.permissions.filter((p) => p.reach === "instance"),
        ...(settable
          ? [
              {
                name: settingsPermission(g.slug),
                label: extensionSettings,
                reach: "instance" as const,
              },
            ]
          : []),
      ],
    }))
    .filter((g) => g.permissions.length > 0);
}

/** What a refusal calls `names`: the labels the editors show, else the name itself. */
export async function extensionPermissionLabels(
  db: Db,
  names: readonly string[],
): Promise<(locale: Locale) => string> {
  // Removed ones first: an installed extension's label wins.
  const rows = await db
    .select({
      id: extensionInstallations.id,
      manifest: extensionInstallations.manifest,
    })
    .from(extensionInstallations)
    .orderBy(sql`${extensionInstallations.status} = 'removed' desc`);
  const read = async (lang: Locale) => {
    const labels = new Map<string, string>();
    for (const { id, manifest } of rows) {
      const m = localizeManifest(
        manifest as Partial<Manifest>,
        await extensionMessages(id, lang),
      );
      for (const u of m.user_permissions ?? []) labels.set(u.name, u.label);
    }
    return names.map((n) => labels.get(n) ?? n).join(", ");
  };
  const lang = currentLocale();
  const [english, own] = [await read(DEFAULT_LOCALE), await read(lang)];
  return (locale) => (locale === lang ? own : english);
}

/** Replaces the instance-reach permissions given to a person; a name no installed extension offers so is refused. */
export async function setUserInstanceGrants(
  tx: DbTx,
  userId: string,
  names: readonly string[],
): Promise<void> {
  const live = new Set(
    (await liveManifests(tx)).flatMap(({ manifest }) => instanceWide(manifest)),
  );
  const wanted = [...new Set(names)];
  const unknown = wanted.filter((n) => !live.has(n));
  if (unknown.length)
    throw userError("members.roles.extensionGone", {
      permissions: await extensionPermissionLabels(tx, unknown),
    });
  await tx
    .delete(extensionUserGrants)
    .where(eq(extensionUserGrants.userId, userId));
  if (wanted.length)
    await tx.insert(extensionUserGrants).values(
      wanted.map((permission) => ({
        userId,
        permission,
        grantedAt: nowIso(),
      })),
    );
}

/** The function permissions each role holds that an installed extension still declares. */
export async function roleExtensionPermissions(
  db: Db,
  roleIds: string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (roleIds.length === 0) return out;
  const live = await assignableReaches(db);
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

/** The function permissions a role gives its holders. */
export async function roleExtensionGrants(
  db: Db,
  role: { roleId: string; scoped: boolean },
): Promise<string[]> {
  return effectiveExtensionGrantsNow(
    db,
    (await roleExtensionPermissions(db, [role.roleId])).get(role.roleId) ?? [],
    role.scoped,
  );
}

/** What a role gives its holders that the actor does not hold: they may not assign it, like a capability. Nothing for the Owner, who may give any role as it stands: a manifest can keep a permission from owners. */
export async function roleExtensionBeyond(
  db: Db,
  role: { roleId: string; scoped: boolean },
  actor: { userId: string; teamId: string; role: Role },
): Promise<string[]> {
  if (actor.role === "owner") return [];
  const gives = await roleExtensionGrants(db, role);
  const held = new Set(
    await memberExtensionGrants(actor.userId, actor.teamId, db),
  );
  return gives.filter((n) => !held.has(n));
}

/** Lifting a role's limit hands its holders the whole set, so it is bounded like every other widening. */
export async function assertLiftWithinActor(
  db: Db,
  roleId: string,
  actor: { userId: string; teamId: string; role: Role },
): Promise<void> {
  const beyond = await roleExtensionBeyond(
    db,
    { roleId, scoped: false },
    actor,
  );
  if (beyond.length)
    throw userError("members.roles.beyondYours", {
      subject: "role",
      permissions: await extensionPermissionLabels(db, beyond),
    });
}

async function assertGrantable(
  db: Db,
  names: string[],
  before: readonly string[],
  actor: { userId: string; teamId: string } | null,
  beyondError: (labels: (locale: Locale) => string) => Error,
): Promise<Set<string>> {
  const live = new Set((await assignableReaches(db)).keys());
  const unknown = names.filter((n) => !live.has(n));
  if (unknown.length)
    throw userError("members.roles.extensionGone", {
      permissions: await extensionPermissionLabels(db, unknown),
    });
  if (actor) {
    const held = new Set(
      await memberExtensionGrants(actor.userId, actor.teamId, db),
    );
    const beyond = names.filter((n) => !before.includes(n) && !held.has(n));
    if (beyond.length)
      throw beyondError(await extensionPermissionLabels(db, beyond));
  }
  return live;
}

/** Replaces a role's function permissions; an actor (null for the manifest's own defaults) gives only what they hold, like a capability. */
export async function writeRoleExtensionPermissions(
  tx: DbTx,
  roleId: string,
  wanted: string[],
  actor: { userId: string; teamId: string } | null,
): Promise<void> {
  const names = [...new Set(wanted)];
  const current = await roleExtensionPermissions(tx, [roleId]);
  const live = await assertGrantable(
    tx,
    names,
    current.get(roleId) ?? [],
    actor,
    (permissions) =>
      userError("members.roles.beyondYours", { subject: "role", permissions }),
  );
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

/** A hand-picked "Custom" set's function permissions; an actor (null for an instance admin) gives only what they hold, or what the member's role gives. */
export async function writeMemberExtensionPermissions(
  tx: DbTx,
  membershipId: string,
  wanted: string[],
  actor: { userId: string; teamId: string } | null,
  fromRole: readonly string[] = [],
): Promise<void> {
  const names = [...new Set(wanted)];
  const before = await tx
    .select({ name: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .where(
      and(
        eq(membershipCapabilitiesTable.membershipId, membershipId),
        like(membershipCapabilitiesTable.capability, "ext.%"),
      ),
    );
  await assertGrantable(
    tx,
    names,
    [...before.map((r) => r.name), ...fromRole],
    actor,
    (permission) => userError("teams.access.beyondYours", { permission }),
  );
  await replaceMemberGrants(tx, [membershipId], () => names);
}

async function replaceMemberGrants(
  tx: Db,
  membershipIds: string[],
  next: (membershipId: string) => string[],
): Promise<void> {
  if (membershipIds.length === 0) return;
  await tx
    .delete(membershipCapabilitiesTable)
    .where(
      and(
        inArray(membershipCapabilitiesTable.membershipId, membershipIds),
        like(membershipCapabilitiesTable.capability, "ext.%"),
      ),
    );
  const rows = membershipIds.flatMap((membershipId) =>
    next(membershipId).map((capability) => ({ membershipId, capability })),
  );
  if (rows.length) await tx.insert(membershipCapabilitiesTable).values(rows);
}

// A role's holder gets the role's function permissions, a hand-picked set keeps what its reach allows:
// every check then reads only the member's own set, never the role.
export async function syncExtensionGrants(
  tx: Db,
  where: { roleIds: string[] } | { membershipIds: string[] },
): Promise<void> {
  const ids = "roleIds" in where ? where.roleIds : where.membershipIds;
  if (ids.length === 0) return;
  const members = await tx
    .select({
      id: membershipsTable.id,
      roleId: membershipsTable.roleId,
      custom: membershipsTable.customCapabilities,
      granular: membershipsTable.granular,
      scoped: teamRolesTable.scoped,
    })
    .from(membershipsTable)
    .leftJoin(teamRolesTable, eq(teamRolesTable.id, membershipsTable.roleId))
    .where(
      inArray(
        "roleIds" in where ? membershipsTable.roleId : membershipsTable.id,
        ids,
      ),
    );
  if (members.length === 0) return;
  const reaches = await assignableReaches(tx);
  const fromRole = (m: (typeof members)[number]) =>
    m.roleId !== null && !m.custom;
  const roleIds = [...new Set(members.filter(fromRole).map((m) => m.roleId!))];
  const [roleRows, ownRows] = await Promise.all([
    roleIds.length
      ? tx
          .select({
            key: teamRoleCapabilitiesTable.roleId,
            name: teamRoleCapabilitiesTable.capability,
          })
          .from(teamRoleCapabilitiesTable)
          .where(
            and(
              inArray(teamRoleCapabilitiesTable.roleId, roleIds),
              like(teamRoleCapabilitiesTable.capability, "ext.%"),
            ),
          )
      : [],
    tx
      .select({
        key: membershipCapabilitiesTable.membershipId,
        name: membershipCapabilitiesTable.capability,
      })
      .from(membershipCapabilitiesTable)
      .where(
        and(
          inArray(
            membershipCapabilitiesTable.membershipId,
            members.map((m) => m.id),
          ),
          like(membershipCapabilitiesTable.capability, "ext.%"),
        ),
      ),
  ]);
  const names = (rows: { key: string; name: string }[], key: string) =>
    rows.filter((r) => r.key === key).map((r) => r.name);
  const next = new Map(
    members.map((m) => [
      m.id,
      effectiveExtensionGrants(
        fromRole(m) ? names(roleRows, m.roleId!) : names(ownRows, m.id),
        reaches,
        Boolean(m.scoped) || m.granular,
      ),
    ]),
  );
  await replaceMemberGrants(
    tx,
    members.map((m) => m.id),
    (id) => next.get(id) ?? [],
  );
}

/** Writes the function permissions role holders miss, from before members held them (PR #467); safe to run again. */
export async function backfillExtensionGrants(): Promise<void> {
  const db = getDb();
  const missing = await db
    .selectDistinct({ id: membershipsTable.id })
    .from(membershipsTable)
    .innerJoin(
      teamRoleCapabilitiesTable,
      eq(teamRoleCapabilitiesTable.roleId, membershipsTable.roleId),
    )
    .where(
      and(
        eq(membershipsTable.customCapabilities, false),
        like(teamRoleCapabilitiesTable.capability, "ext.%"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(membershipCapabilitiesTable)
            .where(
              and(
                eq(
                  membershipCapabilitiesTable.membershipId,
                  membershipsTable.id,
                ),
                eq(
                  membershipCapabilitiesTable.capability,
                  teamRoleCapabilitiesTable.capability,
                ),
              ),
            ),
        ),
      ),
    );
  if (missing.length === 0) return;
  await db.transaction((tx) =>
    syncExtensionGrants(tx, { membershipIds: missing.map((m) => m.id) }),
  );
}

/** The defaults one built-in role gets from every installed extension. */
export async function builtinExtensionDefaults(
  db: Db,
  key: Role,
): Promise<string[]> {
  return (await liveManifests(db)).flatMap(({ manifest }) =>
    assignable(manifest)
      .filter((u) => u.defaults[key])
      .map((u) => u.name),
  );
}

/** Gives every team's built-in roles, and their holders, the manifest's defaults; a row already there stays. */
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
  if (!rows.length) return;
  await tx.insert(teamRoleCapabilitiesTable).values(rows).onConflictDoNothing();
  await syncExtensionGrants(tx, {
    roleIds: [...new Set(rows.map((r) => r.roleId))],
  });
}

/** An update gives defaults only to new function permissions, keeps the admin's settings for the rest and drops removed ones. */
export async function updateExtensionGrants(
  tx: DbTx,
  installed: Manifest,
  next: Manifest,
): Promise<void> {
  const was = new Set(assignable(installed).map((u) => u.name));
  const kept = new Set(assignable(next).map((u) => u.name));
  const gone = [...was].filter((n) => !kept.has(n));
  if (gone.length)
    await tx
      .delete(teamRoleCapabilitiesTable)
      .where(inArray(teamRoleCapabilitiesTable.capability, gone));
  await grantExtensionDefaults(tx, {
    ...next,
    user_permissions: assignable(next).filter((u) => !was.has(u.name)),
  });
  // A person keeps an instance permission only while the new version still gives it that reach.
  const stillInstance = instanceWide(next);
  await tx
    .delete(extensionUserGrants)
    .where(
      and(
        like(extensionUserGrants.permission, `ext.${next.slug}.%`),
        stillInstance.length
          ? notInArray(extensionUserGrants.permission, stillInstance)
          : undefined,
      ),
    );
  // Read again against the new manifest: by row for what drops out, by role for a limited one whose holders have none yet.
  const mine = `ext.${next.slug}.%`;
  const holders = await tx
    .selectDistinct({ id: membershipCapabilitiesTable.membershipId })
    .from(membershipCapabilitiesTable)
    .where(like(membershipCapabilitiesTable.capability, mine));
  const roles = await tx
    .selectDistinct({ id: teamRoleCapabilitiesTable.roleId })
    .from(teamRoleCapabilitiesTable)
    .where(like(teamRoleCapabilitiesTable.capability, mine));
  await syncExtensionGrants(tx, { membershipIds: holders.map((h) => h.id) });
  await syncExtensionGrants(tx, { roleIds: roles.map((r) => r.id) });
}

/** Takes the extension's function permissions out of every role and member; what installs next starts from its defaults. */
export async function dropExtensionPermissions(
  tx: DbTx,
  slug: string,
): Promise<void> {
  const prefix = `ext.${slug}.%`;
  await tx
    .delete(teamRoleCapabilitiesTable)
    .where(like(teamRoleCapabilitiesTable.capability, prefix));
  await tx
    .delete(membershipCapabilitiesTable)
    .where(like(membershipCapabilitiesTable.capability, prefix));
  await tx
    .delete(extensionUserGrants)
    .where(like(extensionUserGrants.permission, prefix));
}
