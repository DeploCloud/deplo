import "server-only";

import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { currentMemberScope } from "../membership";
import { narrowedScope } from "../auth/request-context";
import { appScopeWhere } from "./app-graph-load";

/** Whether a column names an app a limited role or a narrowed token reaches; undefined when it reads the whole team. */
export async function inScopedApps(): Promise<
  ((column: PgColumn) => SQL) | undefined
> {
  const roleScope = await currentMemberScope();
  if (!narrowedScope() && !roleScope) return undefined;
  const clauses = [appScopeWhere()].filter((c): c is SQL => c !== undefined);
  if (roleScope) {
    const alt: SQL[] = [];
    if (roleScope.projectIds.length)
      alt.push(inArray(appsTable.projectId, roleScope.projectIds));
    if (roleScope.environmentIds.length)
      alt.push(inArray(appsTable.environmentId, roleScope.environmentIds));
    if (roleScope.folderIds.length)
      alt.push(inArray(appsTable.folderId, roleScope.folderIds));
    if (roleScope.appIds.length)
      alt.push(inArray(appsTable.id, roleScope.appIds));
    clauses.push(
      alt.length === 0 ? sql`false` : alt.length === 1 ? alt[0] : or(...alt)!,
    );
  }
  return (column) =>
    inArray(
      column,
      getDb()
        .select({ id: appsTable.id })
        .from(appsTable)
        .where(clauses.length === 1 ? clauses[0] : and(...clauses)),
    );
}

/** The team's apps and databases a resource filter picks: by id, or an app by its folder or project. */
export function pickedResources(teamId: string, ids: string[]) {
  return {
    apps: getDb()
      .select({ id: appsTable.id })
      .from(appsTable)
      .where(
        and(
          eq(appsTable.teamId, teamId),
          or(
            inArray(appsTable.id, ids),
            inArray(appsTable.folderId, ids),
            inArray(appsTable.projectId, ids),
          )!,
        ),
      ),
    databases: getDb()
      .select({ id: databasesTable.id })
      .from(databasesTable)
      .where(
        and(eq(databasesTable.teamId, teamId), inArray(databasesTable.id, ids)),
      ),
  };
}
