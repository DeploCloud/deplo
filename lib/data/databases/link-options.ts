import "server-only";

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { envVars as envVarsTable } from "../../db/schema/control-plane/env-vars";
import {
  environments as environmentsTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { reachesWholeTeam, requireActiveTeamId } from "../../membership";
import {
  databaseReach,
  reachable,
  reachHint,
  type DatabaseReach,
} from "../../databases/link";
import { appScopeWhere } from "../app-graph-load";
import { loadDatabase } from "./rows";
import { appCapabilitiesForTeam, hasAppCapability } from "../node-access";
import type { DatabaseType } from "../../types/database";
import {
  appPlacement,
  environmentPlace,
  placedDatabases,
  placeLabel,
  placeOf,
} from "./link-placement";

export interface DatabaseLinkOption {
  id: string;
  name: string;
  type: DatabaseType;
  logo: string | null;
  place: string;
  reach: DatabaseReach;
  // Why it cannot be connected, with the real names; null when it can.
  hint: string | null;
  connectedKeys: string[];
}

export interface AppLinkOption {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  place: string;
  reach: DatabaseReach;
  hint: string | null;
  canConnect: boolean;
  // The app's variable names, so the picker can ask before replacing one.
  keys: string[];
}

export interface DatabaseAppLink {
  appId: string;
  appName: string;
  appSlug: string;
  appLogo: string | null;
  // Empty without manage_env on the app: its variable names are not the viewer's to read.
  key: string;
  canManage: boolean;
  environmentId: string | null;
  reach: DatabaseReach;
  hint: string | null;
}

export async function listDatabaseLinkOptionsForApp(
  appId: string,
): Promise<DatabaseLinkOption[]> {
  if (!(await hasAppCapability(appId, "manage_env"))) return [];
  if (!(await reachesWholeTeam())) return [];
  const teamId = await requireActiveTeamId();
  const app = await appPlacement(appId, teamId);
  if (!app) return [];
  const [dbs, linked] = await Promise.all([
    placedDatabases().where(eq(databasesTable.teamId, teamId)),
    getDb()
      .select({ key: envVarsTable.key, databaseId: envVarsTable.databaseId })
      .from(envVarsTable)
      .where(
        and(eq(envVarsTable.appId, appId), isNotNull(envVarsTable.databaseId)),
      ),
  ]);
  return dbs
    .map((d) => ({
      id: d.id,
      name: d.name,
      type: d.type as DatabaseType,
      logo: d.logo,
      place: placeLabel(d.projectName, d.envName),
      reach: databaseReach(app, d),
      hint: reachHint(app, { ...d, place: placeOf(d.projectName, d.envName) }),
      connectedKeys: linked
        .filter((l) => l.databaseId === d.id)
        .map((l) => l.key),
    }))
    .sort(
      (a, b) =>
        Number(reachable(b.reach)) - Number(reachable(a.reach)) ||
        a.name.localeCompare(b.name),
    );
}

export async function listDatabaseAppLinks(databaseId: string): Promise<{
  links: DatabaseAppLink[];
  apps: AppLinkOption[];
} | null> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabase(databaseId, teamId, { forRead: true });
  if (!db) return null;
  const rows = await getDb()
    .select({
      id: appsTable.id,
      name: appsTable.name,
      slug: appsTable.slug,
      logo: appsTable.logo,
      teamId: appsTable.teamId,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
      serverId: appsTable.serverId,
      envName: environmentsTable.name,
      projectName: projectsTable.name,
    })
    .from(appsTable)
    .leftJoin(
      environmentsTable,
      eq(appsTable.environmentId, environmentsTable.id),
    )
    .leftJoin(projectsTable, eq(environmentsTable.projectId, projectsTable.id))
    .where(and(eq(appsTable.teamId, teamId), appScopeWhere()));
  const [caps, keys] = await Promise.all([
    appCapabilitiesForTeam(teamId, rows),
    rows.length
      ? getDb()
          .select({
            appId: envVarsTable.appId,
            key: envVarsTable.key,
            databaseId: envVarsTable.databaseId,
          })
          .from(envVarsTable)
          .where(
            inArray(
              envVarsTable.appId,
              rows.map((a) => a.id),
            ),
          )
      : [],
  ]);
  const linked = keys.filter((k) => k.databaseId === databaseId);
  const byId = new Map(rows.map((a) => [a.id, a] as const));
  const dbSide = { ...db, place: await environmentPlace(db.environmentId) };
  const hintFor = (a: (typeof rows)[number]) =>
    reachHint({ ...a, place: placeOf(a.projectName, a.envName) }, dbSide);
  const links = linked.flatMap((l): DatabaseAppLink[] => {
    const a = byId.get(l.appId);
    if (!a) return [];
    const canManage = caps.get(a.id)?.includes("manage_env") ?? false;
    return [
      {
        appId: a.id,
        appName: a.name,
        appSlug: a.slug,
        appLogo: a.logo,
        key: canManage ? l.key : "",
        canManage,
        environmentId: a.environmentId,
        reach: databaseReach(a, db),
        hint: hintFor(a),
      },
    ];
  });
  const apps = rows
    .map((a) => {
      const held = caps.get(a.id) ?? [];
      return {
        id: a.id,
        name: a.name,
        slug: a.slug,
        logo: a.logo,
        place: placeLabel(a.projectName, a.envName),
        reach: databaseReach(a, db),
        hint: hintFor(a),
        canConnect:
          held.includes("manage_env") && held.includes("reveal_secrets"),
        keys: keys.filter((k) => k.appId === a.id).map((k) => k.key),
      };
    })
    .filter((a) => a.canConnect)
    .sort(
      (a, b) =>
        Number(reachable(b.reach)) - Number(reachable(a.reach)) ||
        a.name.localeCompare(b.name),
    );
  return {
    links: links.sort(
      (a, b) =>
        a.appName.localeCompare(b.appName) || a.key.localeCompare(b.key),
    ),
    apps,
  };
}
