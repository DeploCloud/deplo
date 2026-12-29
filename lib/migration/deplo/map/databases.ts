import { DB_REPOS } from "../../../databases/images";
import type { SourceDatabase, SourceDbKind } from "../../model";
import type { DeploExport, DeploExportDatabase } from "../export-shape";
import { placementOf } from "./placement";
import { backupHistoryOf, backupsOf, cronNotes } from "./schedules";

const DB_KIND: Record<DeploExportDatabase["type"], SourceDbKind> = {
  postgres: "postgres",
  mysql: "mysql",
  mariadb: "mariadb",
  mongodb: "mongo",
  redis: "redis",
  clickhouse: "clickhouse",
};

export function dbKindOf(d: Pick<DeploExportDatabase, "type">): SourceDbKind {
  return DB_KIND[d.type] ?? "unknown";
}

export function sourceDatabase(
  x: DeploExport,
  d: DeploExportDatabase,
): SourceDatabase {
  const kind = dbKindOf(d);
  const history = backupHistoryOf(d);
  return {
    [`${kind}Id`]: d.id,
    name: d.name,
    appName: d.host,
    dockerImage: d.customImage || `${DB_REPOS[d.type]}:${d.version}`,
    databaseName: d.dbName,
    databaseUser: d.username,
    databasePassword: d.password || null,
    command: d.customCommand,
    externalPort: d.exposedPort,
    nativeResources: d.resources,
    serverId: d.serverId,
    environmentId: placementOf(x, d).environmentId,
    mounts: d.mounts.map((m, i) => ({
      mountId: `${d.id}:${i}`,
      type: "file",
      filePath: m.filePath,
      content: m.content,
      mountPath: m.mountPath,
    })),
    backups: backupsOf(d.backups),
    backupRuns: history.backupRuns,
    cronEnabled: d.cronEnabled ?? null,
    platformNotes: [...d.notes, ...history.notes, ...cronNotes(d)],
  };
}
