import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { markLinkedAppsPending } from "../database-links";
import { encryptSecret, decryptSecretOrThrow, randomToken } from "../../crypto";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  buildConnectionString,
  parseConnectionPassword,
  effectiveDatabaseImage,
} from "../../deploy/database-compose";
import { isDockerLevelStderr } from "../../infra/docker";
import { withKeyedLock } from "../keyed-mutex";
import { assertPasswordPolicy } from "../../auth/credential-rules";
import { assertPasswordNotPwned } from "../../pwned-password";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import { assertPasswordSafe } from "./validate";
import { requireDatabase } from "./rows";
import { databaseEndpoint, renderDatabaseStack, rerouteRequest } from "./stack";
import { resolveTeamServer } from "./server-ports";
import type { Database } from "../../types/database";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { translateError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

// postgres/mysql/mariadb/mongodb keep users INSIDE the data volume; redis/clickhouse rotate on re-render.
export function rotationExecCommand(
  db: Database,
  oldPassword: string,
  newPassword: string,
): string | null {
  const old = shellQuote(oldPassword);
  switch (db.type) {
    case "postgres":
      return `psql -U ${db.username} -d ${db.dbName} -c ${shellQuote(
        `ALTER USER "${db.username}" WITH PASSWORD ${sqlQuote(newPassword)}`,
      )}`;
    case "mysql":
    case "mariadb": {
      const stmts = [
        `ALTER USER IF EXISTS 'root'@'%' IDENTIFIED BY ${mysqlQuote(newPassword)};`,
        `ALTER USER IF EXISTS 'root'@'localhost' IDENTIFIED BY ${mysqlQuote(newPassword)};`,
        ...(db.username !== "root"
          ? [
              `ALTER USER IF EXISTS '${db.username}'@'%' IDENTIFIED BY ${mysqlQuote(newPassword)};`,
            ]
          : []),
        "FLUSH PRIVILEGES;",
      ].join(" ");
      // MariaDB 11 dropped the mysql* compatibility symlinks its images used to ship.
      const client = db.type === "mariadb" ? "mariadb" : "mysql";
      return `${client} -uroot -p${old} -e ${shellQuote(stmts)}`;
    }
    case "mongodb":
      return (
        `mongosh -u ${db.username} -p ${old} --authenticationDatabase admin --quiet ` +
        `--eval ${shellQuote(
          `db.getSiblingDB('admin').changeUserPassword(${jsQuote(db.username)}, ${jsQuote(newPassword)})`,
        )}`
      );
    case "redis":
    case "clickhouse":
      return null;
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

// MySQL and MariaDB read a backslash in a string as an escape; PostgreSQL does not.
function mysqlQuote(value: string): string {
  return sqlQuote(value.replace(/\\/g, "\\\\"));
}

function jsQuote(value: string): string {
  return JSON.stringify(value);
}

export async function rotateDatabasePassword(
  id: string,
  input: { password?: string } = {},
): Promise<string> {
  const teamId = (await requireCapability("configure_databases")).teamId;
  await assertNotPausedForMove("database", id);
  const actor = await actorName();

  const newPassword = input.password?.trim() || randomToken(24);
  assertPasswordSafe(newPassword);
  // The policy only bounds a password a person typed: a generated token is base64url and often fails it.
  if (input.password?.trim()) {
    assertPasswordPolicy(newPassword);
    await assertPasswordNotPwned(newPassword);
  }

  let newConn = "";
  let name = "";
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    name = cur.name;
    if (cur.status !== "running")
      throw userError("databases.password.notRunning");

    const oldPassword = parseConnectionPassword(
      decryptSecretOrThrow(cur.connectionStringEnc, "The database password"),
    );
    const execCmd = rotationExecCommand(cur, oldPassword, newPassword);

    if (execCmd) {
      const conn = await connectAgent(cur.serverId);
      try {
        const res = await conn.exec(
          cur.id,
          cur.host,
          execCmd,
          effectiveDatabaseImage(cur),
        );
        if (isDockerLevelStderr(res.stderr))
          throw userError("databases.password.runFailed", {
            error: res.stderr.trim(),
          });
        if (res.code !== 0)
          throw res.stderr.trim()
            ? userError("databases.password.rejected", {
                error: res.stderr.trim(),
              })
            : userError("databases.password.rejectedExit", {
                code: String(res.code),
              });
      } finally {
        conn.close();
      }
    }

    const exposedHostPort =
      cur.exposedPublicly && cur.exposedPort != null ? cur.exposedPort : null;
    const server =
      exposedHostPort != null
        ? await resolveTeamServer(teamId, cur.serverId)
        : null;
    newConn = buildConnectionString({
      type: cur.type,
      username: cur.username,
      password: newPassword,
      ...(server
        ? await databaseEndpoint(cur, server)
        : { host: cur.host, port: cur.port }),
      dbName: cur.dbName,
    });
    await getDb()
      .update(databasesTable)
      .set({ connectionStringEnc: encryptSecret(newConn) })
      .where(eq(databasesTable.id, id));

    const updated: Database = {
      ...cur,
      connectionStringEnc: encryptSecret(newConn),
    };
    const yaml = await renderDatabaseStack(updated, newPassword);
    const conn = await connectAgent(cur.serverId);
    try {
      const res = await conn.reroute(rerouteRequest(cur, yaml));
      if (!res.ok)
        throw userError("databases.password.notSynced", {
          error:
            res.error ||
            ((locale) => translateError(locale, "databases.agentError")),
        });
    } finally {
      conn.close();
    }
    publishDatabaseChanged(id);
  });
  await recordActivity(
    "database",
    activityText("databases.passwordRotated", { database: name }),
    actor,
    null,
    teamId,
    null,
    id,
  );
  await markLinkedAppsPending(id);
  return newConn;
}
