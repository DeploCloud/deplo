import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  environments as environmentsTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";

interface Placement {
  teamId: string;
  environmentId: string | null;
  serverId: string;
}

export function placeOf(
  project: string | null,
  env: string | null,
): string | null {
  return project && env ? `${project} / ${env}` : null;
}

export function placeLabel(project: string | null, env: string | null): string {
  return placeOf(project, env) ?? "Top level";
}

export async function environmentPlace(
  environmentId: string | null,
): Promise<string | null> {
  if (!environmentId) return null;
  const [row] = await getDb()
    .select({ env: environmentsTable.name, project: projectsTable.name })
    .from(environmentsTable)
    .leftJoin(projectsTable, eq(environmentsTable.projectId, projectsTable.id))
    .where(eq(environmentsTable.id, environmentId))
    .limit(1);
  return row ? placeOf(row.project, row.env) : null;
}

export const placedDatabases = () =>
  getDb()
    .select({
      id: databasesTable.id,
      name: databasesTable.name,
      type: databasesTable.type,
      logo: databasesTable.logo,
      host: databasesTable.host,
      port: databasesTable.port,
      username: databasesTable.username,
      dbName: databasesTable.dbName,
      connectionStringEnc: databasesTable.connectionStringEnc,
      teamId: databasesTable.teamId,
      environmentId: databasesTable.environmentId,
      serverId: databasesTable.serverId,
      exposedPublicly: databasesTable.exposedPublicly,
      exposedPort: databasesTable.exposedPort,
      envName: environmentsTable.name,
      projectName: projectsTable.name,
    })
    .from(databasesTable)
    .leftJoin(
      environmentsTable,
      eq(databasesTable.environmentId, environmentsTable.id),
    )
    .leftJoin(projectsTable, eq(environmentsTable.projectId, projectsTable.id));

export async function appPlacement(
  appId: string,
  teamId: string,
): Promise<
  | (Placement & { name: string; logo: string | null; place: string | null })
  | null
> {
  const [row] = await getDb()
    .select({
      name: appsTable.name,
      logo: appsTable.logo,
      teamId: appsTable.teamId,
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
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
    .limit(1);
  if (!row) return null;
  const { envName, projectName, ...placement } = row;
  return { ...placement, place: placeOf(projectName, envName) };
}
