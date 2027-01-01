import type { DatabaseType } from "../../types/database";
import type { SourceDatabase, SourceDbKind } from "../model";

import { type Mapped, truncate } from "./source-platform";
import { parseEnvBlob } from "./env";
import { mapMounts } from "./mounts";
import { reportText } from "../report-text";

const DB_ENGINE: Record<string, DatabaseType> = {
  postgres: "postgres",
  mysql: "mysql",
  mariadb: "mariadb",
  mongo: "mongodb",
  redis: "redis",
  postgresql: "postgres",
  mongodb: "mongodb",
  clickhouse: "clickhouse",
};

export function deploEngineFor(kind: string): DatabaseType | null {
  return DB_ENGINE[kind] ?? null;
}

interface MappedDatabase {
  type: DatabaseType;
  name: string;
  version: string;
  username: string | null;
  dbName: string | null;
  password: string | null;
  exposedPort: number | null;
  customImage: string;
  command: string | null;
  mounts: { filePath: string; content: string; mountPath: string }[];
}

export function imageTag(image: string | null | undefined): string | null {
  const s = image?.trim();
  if (!s) return null;
  const at = s.indexOf("@");
  const ref = at === -1 ? s : s.slice(0, at);
  const slash = ref.lastIndexOf("/");
  const colon = ref.lastIndexOf(":");
  if (colon === -1 || colon < slash) return null;
  const tag = ref.slice(colon + 1).trim();
  return /^[A-Za-z0-9._-]+$/.test(tag) ? tag : null;
}

function imageRepo(image: string | null | undefined): string | null {
  const s = image?.trim();
  if (!s) return null;
  const tag = imageTag(s);
  return tag ? s.slice(0, s.length - tag.length - 1) : s;
}

export function mapDatabase(
  kind: SourceDbKind,
  row: SourceDatabase,
): Mapped<MappedDatabase | null> {
  const notes: string[] = [];
  const type = deploEngineFor(kind);
  if (!type) {
    notes.push(
      kind === "unknown"
        ? reportText("database.engineUnknown", { name: row.name ?? "" })
        : reportText("database.engineMissing", {
            name: row.name ?? "",
            engine: kind,
          }),
    );
    return { value: null, notes };
  }

  const customImage = row.dockerImage?.trim() || `${kind}:latest`;
  const tag = imageTag(customImage);
  const version = tag ?? "latest";
  if (!tag)
    notes.push(reportText("database.noVersion", { image: customImage }));
  const repo = imageRepo(row.dockerImage);
  const canonical =
    !repo ||
    repo === kind ||
    repo === type ||
    repo === `library/${kind}` ||
    (kind === "mongo" && repo === "mongo");
  if (!canonical)
    notes.push(
      reportText("database.otherImage", { image: customImage, engine: type }),
    );

  const command = row.command?.trim() || null;
  if (command && /[\r\n\t]/.test(command))
    notes.push(
      reportText("database.command", { command: truncate(command, 60) }),
    );
  const mapped = mapMounts(
    (row.mounts ?? []).filter((m) => m.type === "file"),
    { isCompose: false },
  );
  notes.push(...mapped.notes);
  const binds = (row.mounts ?? []).filter((m) => m.type === "bind");
  if (binds.length > 0)
    notes.push(
      reportText("database.serverFolders", {
        count: binds.length,
        paths: binds.map((m) => m.hostPath || m.mountPath).join(", "),
      }),
    );

  const rootPassword =
    (type === "mysql" || type === "mariadb") && row.databaseRootPassword?.trim()
      ? row.databaseRootPassword.trim()
      : null;
  if (rootPassword && row.databaseUser?.trim() !== "root")
    notes.push(
      reportText("database.root", { user: row.databaseUser?.trim() || "none" }),
    );

  const carried = new Set(
    [
      rootPassword,
      row.databasePassword?.trim(),
      row.databaseUser?.trim(),
      row.databaseName?.trim(),
    ].filter((v): v is string => Boolean(v)),
  );
  const envKeys = parseEnvBlob(row.env)
    .filter((e) => !carried.has(e.value.trim()))
    .map((e) => e.key);
  if (envKeys.length > 0)
    notes.push(
      reportText("database.variables", {
        count: envKeys.length,
        names: envKeys.join(", "),
      }),
    );

  return {
    value: {
      type,
      name: row.name?.trim() || "database",
      version,
      username: rootPassword ? "root" : row.databaseUser?.trim() || null,
      dbName: row.databaseName?.trim() || null,
      password: rootPassword ?? (row.databasePassword?.trim() || null),
      exposedPort:
        typeof row.externalPort === "number" && row.externalPort > 0
          ? row.externalPort
          : null,
      customImage,
      command: command && !/[\r\n\t]/.test(command) ? command : null,
      mounts: mapped.value.files.filter((f) => f.mountPath),
    },
    notes,
  };
}
