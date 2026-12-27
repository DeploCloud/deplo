import type { DbSchemaDiff, Manifest } from "@deplocloud/sdk/manifest";
import { readAction } from "@deplocloud/sdk/manifest";

import { BUILTIN_ROLE_KEYS } from "../membership-shared";
import type { Role } from "../types/identity";

export interface StagedUserPermission {
  name: string;
  label: string;
  reach: "resource" | "team" | "instance";
  // Empty for instance reach: nobody is given it, only an instance admin uses it.
  roles: Role[];
}

export type DbChange =
  | { kind: "table"; table: string }
  | { kind: "column"; table: string; column: string }
  | { kind: "optional"; table: string; column: string }
  | { kind: "index"; table: string; columns: string[] };

/** One side of an update's diff. `db` only grows: an update that drops or changes data is refused. */
export interface ManifestChanges {
  // Extension catalog names, outgoing destinations (`net.fetch*`) among them.
  permissions: string[];
  userPermissions: StagedUserPermission[];
  // `resource`: what the permission is checked on and the input field that names it, "app: appId".
  functions: { name: string; permission: string; resource?: string }[];
  schedules: { id: string; cron: string }[];
  pages: { path: string; title: string }[];
  webhooks: { id: string; label: string }[];
  db: DbChange[];
}

export interface UserPermissionChange {
  before: StagedUserPermission;
  after: StagedUserPermission;
}

export interface ManifestDiff {
  added: ManifestChanges;
  removed: ManifestChanges;
  // Same name, another label, reach or default roles.
  changed: UserPermissionChange[];
  // Null when it stays the same.
  quotaMb: { before: number; after: number } | null;
  // More permissions, destinations, addresses open to the outside, default grants or a wider reach than the installed version (architecture §9).
  asksMore: boolean;
  // The function permissions behind `asksMore`, by name; every added catalog permission is behind it too.
  asksMoreFor: string[];
}

const REACH_RANK = { resource: 0, team: 1, instance: 2 } as const;

// From instance to team it narrows, but the roles it now goes to by default did not have it.
const asksMoreOf = ({ before, after }: UserPermissionChange) =>
  REACH_RANK[after.reach] > REACH_RANK[before.reach] ||
  (before.reach === "instance" && after.roles.length > 0);

function changedUserPermissions(
  installed: Manifest,
  next: Manifest,
): UserPermissionChange[] {
  const was = new Map(
    (installed.user_permissions ?? []).map((u) => [
      u.name,
      stagedUserPermission(u),
    ]),
  );
  return (next.user_permissions ?? []).flatMap((u) => {
    const before = was.get(u.name);
    const after = stagedUserPermission(u);
    const same =
      before &&
      before.label === after.label &&
      before.reach === after.reach &&
      before.roles.join() === after.roles.join();
    return before && !same ? [{ before, after }] : [];
  });
}

export function stagedUserPermission(
  u: NonNullable<Manifest["user_permissions"]>[number],
): StagedUserPermission {
  return {
    name: u.name,
    label: u.label,
    reach: u.reach,
    roles:
      u.reach === "instance"
        ? []
        : BUILTIN_ROLE_KEYS.filter((key) => u.defaults[key]),
  };
}

function sides<T>(
  before: readonly T[],
  after: readonly T[],
  id: (x: T) => string,
): [T[], T[]] {
  const was = new Set(before.map(id));
  const is = new Set(after.map(id));
  return [
    after.filter((x) => !was.has(id(x))),
    before.filter((x) => !is.has(id(x))),
  ];
}

const functionsOf = (m: Manifest) =>
  Object.entries(m.actions ?? {}).map(([name, entry]) => {
    const { permission, resource } = readAction(entry);
    return {
      name,
      permission,
      ...(resource && { resource: `${resource.kind}: ${resource.field}` }),
    };
  });

// shortcut: a manifest with no `storage` block gets the design's 25 MB; revisit with real usage.
export const DEFAULT_QUOTA_MB = 25;

export const quotaOf = (m: Manifest) => m.storage?.quotaMb ?? DEFAULT_QUOTA_MB;

function dbChanges(d: DbSchemaDiff | null): DbChange[] {
  if (!d) return [];
  return [
    ...d.addedTables.map((table) => ({ kind: "table" as const, table })),
    ...d.addedColumns.map((c) => ({ kind: "column" as const, ...c })),
    ...d.relaxedColumns.map((c) => ({ kind: "optional" as const, ...c })),
    ...d.addedIndexes.map((i) => ({ kind: "index" as const, ...i })),
  ];
}

/** What updating `installed` to `next` adds and removes; a function or schedule that changes shows on both sides. */
export function diffManifests(
  installed: Manifest,
  next: Manifest,
  db: DbSchemaDiff | null,
): ManifestDiff {
  const [addedPerms, removedPerms] = sides(
    installed.permissions,
    next.permissions,
    (p) => p,
  );
  const [addedUser, removedUser] = sides(
    installed.user_permissions ?? [],
    next.user_permissions ?? [],
    (u) => u.name,
  );
  const [addedFns, removedFns] = sides(
    functionsOf(installed),
    functionsOf(next),
    (f) => `${f.name} ${f.permission} ${f.resource}`,
  );
  const [addedSchedules, removedSchedules] = sides(
    installed.schedules ?? [],
    next.schedules ?? [],
    (s) => `${s.id} ${s.cron}`,
  );
  const [addedPages, removedPages] = sides(
    installed.ui?.pages ?? [],
    next.ui?.pages ?? [],
    (p) => `${p.path} ${p.title}`,
  );
  const [addedHooks, removedHooks] = sides(
    installed.webhooks ?? [],
    next.webhooks ?? [],
    (w) => w.id,
  );
  const newUser = addedUser.map(stagedUserPermission);
  const changed = changedUserPermissions(installed, next);
  const asksMoreFor = [
    ...newUser.filter((u) => u.roles.length > 0).map((u) => u.name),
    ...changed.filter(asksMoreOf).map((c) => c.after.name),
  ];
  return {
    added: {
      permissions: addedPerms,
      userPermissions: newUser,
      functions: addedFns,
      schedules: addedSchedules,
      pages: addedPages,
      webhooks: addedHooks,
      db: dbChanges(db),
    },
    removed: {
      permissions: removedPerms,
      userPermissions: removedUser.map(stagedUserPermission),
      functions: removedFns,
      schedules: removedSchedules,
      pages: removedPages,
      webhooks: removedHooks,
      db: [],
    },
    changed,
    quotaMb:
      quotaOf(installed) === quotaOf(next)
        ? null
        : { before: quotaOf(installed), after: quotaOf(next) },
    asksMore:
      addedPerms.length > 0 || addedHooks.length > 0 || asksMoreFor.length > 0,
    asksMoreFor,
  };
}
