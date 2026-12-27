import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { assembleDatabase } from "../backup-rows";
import { loadTeamApp } from "../app-graph-load";
import { decryptSecretOrThrow } from "../../crypto";
import { parseConnectionPassword } from "../../deploy/database-compose";
import { deployNetwork } from "../../deploy/network";
import { retargetStackNetwork } from "../../deploy/compose-stack/stack-network";
import {
  buildProjectDescriptor,
  type ProjectBackupDescriptor,
} from "../project-backup-descriptor";
import type {
  DatabaseDescriptor,
  ProjectDescriptor,
} from "../../agent/gen/index.deplo.agent.v1";
import type { BackupTargetKind } from "../../types/backup";
import type { Database, DatabaseType } from "../../types/database";
import { userError } from "../../i18n/user-error";
import type { ActivityParams } from "../../i18n/activity-text";

export function dumpUserFor(db: Database): string {
  switch (db.type) {
    case "mysql":
    case "mariadb":
      return "root";
    case "postgres":
    case "mongodb":
    case "redis":
    case "clickhouse":
      return db.username;
  }
}

export function databaseDescriptor(db: Database): DatabaseDescriptor {
  return {
    container: db.host,
    dbType: db.type,
    dbName: db.dbName,
    user: dumpUserFor(db),
    password: parseConnectionPassword(
      decryptSecretOrThrow(db.connectionStringEnc, "The database password"),
    ),
    // The database stack labels its container deplo.project=<db id>; the agent checks it before exec.
    projectId: db.id,
  };
}

export function toWireProjectDescriptor(
  d: ProjectBackupDescriptor,
  network: string,
): ProjectDescriptor {
  return {
    slug: d.slug,
    volumeNames: d.volumeNames,
    includeFiles: d.includeFiles,
    composeYaml: retargetStackNetwork(d.composeYaml, network),
    envSnapshot: d.envSnapshot,
    mounts: d.mounts,
    network,
  };
}

export interface ResolvedTarget {
  serverId: string;
  kind: BackupTargetKind;
  targetId: string;
  databaseId: string | null;
  appId: string | null;
  dbType: DatabaseType | null;
  database?: DatabaseDescriptor;
  project?: ProjectDescriptor;
  label: string;
}

/** The App or database an Activity entry is about, by its plain name. */
export const namedTarget = (
  kind: BackupTargetKind,
  name: string,
): ActivityParams =>
  kind === "database" ? { kind, database: name } : { kind, app: name };

/** The same from a label, where a database reads "database web-db". */
export const labeledTarget = (
  kind: BackupTargetKind,
  label: string,
): ActivityParams =>
  namedTarget(
    kind,
    kind === "database" ? label.replace(/^database /, "") : label,
  );

/** What a run's Activity calls its target, read before anything can fail on the way to its server. */
export async function targetLabel(
  teamId: string,
  kind: BackupTargetKind,
  databaseId: string | null,
  appId: string | null,
): Promise<string> {
  const t = kind === "database" ? databasesTable : appsTable;
  const id = kind === "database" ? databaseId : appId;
  const [row] = id
    ? await getDb()
        .select({ name: t.name })
        .from(t)
        .where(and(eq(t.id, id), eq(t.teamId, teamId)))
        .limit(1)
    : [];
  if (kind === "database") return `database ${row?.name ?? ""}`.trim();
  return row?.name ?? "app";
}

export async function resolveTarget(
  teamId: string,
  kind: BackupTargetKind,
  databaseId: string | null,
  appId: string | null,
): Promise<ResolvedTarget> {
  if (kind === "database") {
    if (!databaseId) throw new Error("Backup has no database target");
    const dbRows = await getDb()
      .select()
      .from(databasesTable)
      .where(
        and(
          eq(databasesTable.id, databaseId),
          eq(databasesTable.teamId, teamId),
        ),
      )
      .limit(1);
    if (!dbRows[0]) throw userError("databases.notFound");
    const db = assembleDatabase(dbRows[0]);
    return {
      serverId: db.serverId,
      kind,
      targetId: db.id,
      databaseId: db.id,
      appId: null,
      dbType: db.type,
      database: databaseDescriptor(db),
      label: `database ${db.name}`,
    };
  }
  if (!appId) throw new Error("Backup has no project target");
  const project = await loadTeamApp(appId, teamId);
  if (!project) throw userError("apps.notFound");
  const descriptor = await buildProjectDescriptor(project);
  return {
    serverId: project.serverId,
    kind,
    targetId: project.id,
    databaseId: null,
    appId: project.id,
    dbType: null,
    project: toWireProjectDescriptor(descriptor, deployNetwork(project)),
    label: project.name,
  };
}
