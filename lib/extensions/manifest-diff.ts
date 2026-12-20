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
  functions: { name: string; permission: string }[];
  schedules: { id: string; cron: string }[];
  pages: { path: string; title: string }[];
  db: DbChange[];
}

export interface ManifestDiff {
  added: ManifestChanges;
  removed: ManifestChanges;
  // It asks for a permission or a destination the installed version does not have (architecture §9).
  asksMore: boolean;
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
  Object.entries(m.actions ?? {}).map(([name, entry]) => ({
    name,
    permission: readAction(entry).permission,
  }));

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
    (f) => `${f.name} ${f.permission}`,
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
  return {
    added: {
      permissions: addedPerms,
      userPermissions: addedUser.map(stagedUserPermission),
      functions: addedFns,
      schedules: addedSchedules,
      pages: addedPages,
      db: dbChanges(db),
    },
    removed: {
      permissions: removedPerms,
      userPermissions: removedUser.map(stagedUserPermission),
      functions: removedFns,
      schedules: removedSchedules,
      pages: removedPages,
      db: [],
    },
    asksMore: addedPerms.length > 0,
  };
}
