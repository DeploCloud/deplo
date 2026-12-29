import "server-only";

import { and, eq } from "drizzle-orm";

import { assertServerAccessibleTx } from "../servers/team-access";
import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { databaseToRow } from "../backups/rows";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { encryptSecret, randomToken } from "../../crypto";
import { connectAgent } from "../../infra/agent-client/connect";
import { buildConnectionString } from "../../deploy/database-compose";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { databaseHostClash, hostNameClaims } from "../host-name-claims";
import { environmentInTeam } from "../environments";
import {
  MIN_USER_PORT,
  MAX_PORT,
  isValidExposePort,
} from "../../databases/ports";
import { withKeyedLock } from "../keyed-mutex";
import { assertPasswordNotPwned } from "../../pwned-password";
import { assertPasswordPolicy } from "../../auth/credential-rules";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import {
  DEFAULT_PORTS,
  assertPasswordSafe,
  cleanDatabaseName,
  databaseSlug,
  defaultUserFor,
  assertCustomImage,
  sanitizeDbIdentifier,
} from "./validate";
import { databaseExists, toDTO, type DatabaseDTO } from "./rows";
import {
  databaseEndpoint,
  renderDatabaseStack,
  rerouteDatabase,
  rerouteRequest,
} from "./stack";
import { releasesWaitingOn } from "../ip-pool/binding";
import {
  assertHostPortAvailable,
  assertMayPublishDatabase,
  resolveTeamServer,
} from "./server-ports";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";
import {
  RETIRED_DATABASE_TYPES,
  type Database,
  type DatabaseType,
} from "../../types/database";
import { translateError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function createDatabase(
  input: {
    name: string;
    type: DatabaseType;
    version: string;
    serverId?: string;
    environmentId?: string | null;
    username?: string;
    dbName?: string;
    password?: string;
    passwordIsGenerated?: boolean;
    exposedPublicly?: boolean;
    exposedPort?: number;
    customImage?: string | null;
  },
  // `besideApp`: the server is its App's, so nobody picked it.
  opts: { imported?: boolean; besideApp?: boolean } = {},
): Promise<DatabaseDTO> {
  const { membership } = await requireCapability("create_databases");
  if (!opts.imported && RETIRED_DATABASE_TYPES.has(input.type))
    throw userError("databases.clickhouseTemplate");
  const teamId = membership.teamId;
  const actor = await actorName();
  const name = cleanDatabaseName(input.name);
  const slug = databaseSlug(name);
  if (!/^[A-Za-z0-9._-]+$/.test(input.version))
    throw userError("databases.versionInvalid");
  const customImage = input.customImage?.trim() || null;
  if (customImage) assertCustomImage(customImage);
  if (input.password) {
    assertPasswordSafe(input.password);
    // MySQL's image puts its first password in SQL unescaped; an imported one comes with its data.
    if (
      input.type === "mysql" &&
      !opts.imported &&
      /['\\]/.test(input.password)
    )
      throw userError("databases.password.mysqlUnsafe");
    if (!input.passwordIsGenerated) {
      assertPasswordPolicy(input.password);
      await assertPasswordNotPwned(input.password);
    }
  }

  const exposed = input.exposedPublicly ?? false;
  if (exposed) await assertMayPublishDatabase(null);

  if (input.serverId && !opts.besideApp)
    await assertServerChoiceAllowed(teamId);
  const server = await resolveTeamServer(teamId, input.serverId);
  if (exposed) await assertMayPublishDatabase(server.id);

  const nameTaken = await getDb()
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(
      and(eq(databasesTable.teamId, teamId), eq(databasesTable.name, name)),
    )
    .limit(1);
  if (nameTaken.length > 0) throw userError("databases.nameTaken", { name });

  const environmentId = input.environmentId
    ? ((await environmentInTeam(input.environmentId, teamId))?.id ??
      (() => {
        throw userError("projects.environment.notFound");
      })())
    : null;

  const id = newId("db");

  // db-<slug> is a stack on its server, and app slugs and volume names share that namespace.
  const clash = databaseHostClash(`db-${slug}`, server, await hostNameClaims());
  if (clash)
    throw userError("databases.nameClash", {
      clash: (locale) => {
        const text = translateError(
          locale,
          `databases.hostClash.${clash.id}`,
          clash,
        );
        return text[0].toUpperCase() + text.slice(1);
      },
    });

  let exposedPort: number | null = null;
  if (exposed) {
    if (input.exposedPort == null) throw userError("databases.port.required");
    if (!isValidExposePort(input.exposedPort))
      throw userError("databases.port.invalid", {
        port: String(input.exposedPort),
        min: String(MIN_USER_PORT),
        max: String(MAX_PORT),
      });
    await assertHostPortAvailable(server, input.exposedPort);
    exposedPort = input.exposedPort;
  }

  const port = DEFAULT_PORTS[input.type];
  const service = `db-${slug}`;

  const username =
    input.type === "redis"
      ? "default"
      : ((input.username ? sanitizeDbIdentifier(input.username) : null) ??
        defaultUserFor(input.type));
  const dbName =
    (input.dbName ? sanitizeDbIdentifier(input.dbName) : null) ??
    sanitizeDbIdentifier(service)!;
  const password =
    input.password && input.password.length > 0
      ? input.password
      : randomToken(12);

  const conn = buildConnectionString({
    type: input.type,
    username,
    password,
    ...(await databaseEndpoint(
      {
        id,
        teamId,
        serverId: server.id,
        host: service,
        port,
        exposedPublicly: exposed,
        exposedPort,
      },
      server,
    )),
    dbName,
  });

  const db: Database = {
    id,
    teamId,
    environmentId,
    name,
    dataCopyError: "",
    migrationRunId: null,
    logo: null,
    type: input.type,
    version: input.version,
    username,
    dbName,
    status: "provisioning",
    serverId: server.id,
    host: service,
    port,
    connectionStringEnc: encryptSecret(conn),
    exposedPublicly: exposed,
    exposedPort,
    resources: null,
    customImage,
    customCommand: null,
    cronEnabled: false,
    restartLoopGuard: true,
    restartLoopStoppedAt: null,
    mounts: [],
    sizeMb: 0,
    createdAt: nowIso(),
  };
  await withNetworkLock({ teamId, environmentId }, async () => {
    await assertNoNameClash({
      to: { teamId, environmentId, serverId: server.id },
      claims: [service],
      exceptId: "",
      subject: CLASH_SUBJECT.database,
    });
    await getDb().transaction(async (tx) => {
      // Re-asserted inside the tx (SHARE-locks the server row) against a concurrent access restrict.
      await assertServerAccessibleTx(tx, server.id, teamId);
      await tx.insert(databasesTable).values(databaseToRow(db));
    });
  });
  await recordActivity(
    "database",
    activityText("databases.created", { database: name, type: input.type }),
    actor,
    null,
    teamId,
    null,
    db.id,
  );

  void provisionDatabase(db, password).catch(async (e: unknown) => {
    const why = e instanceof Error ? e.message : String(e);
    console.error(
      `[deplo] database ${name} (${db.id}) failed to provision: ${why}`,
    );
    await getDb()
      .update(databasesTable)
      .set({ status: "error" })
      .where(eq(databasesTable.id, db.id));
    publishDatabaseChanged(db.id);
    dispatchAlert({
      teamId,
      key: "database_failed",
      ...localized((t) => ({
        title: t("databases.failed.title", { name }),
        body: t("databases.failed.body", { reason: why }),
      })),
      path: "/storage",
    });
  });

  return toDTO(db);
}

/** At startup: a database whose creation a restart cut short could be neither started nor redeployed. In error it can, with whatever data it has. */
export async function reconcileInterruptedDatabases(): Promise<number> {
  const cut = await getDb()
    .update(databasesTable)
    .set({ status: "error" })
    .where(eq(databasesTable.status, "provisioning"))
    .returning({ id: databasesTable.id });
  for (const { id } of cut) publishDatabaseChanged(id);
  if (cut.length > 0)
    console.warn(
      `[deplo] ${cut.length} database(s) were being created when Deplo stopped: redeploy them`,
    );
  return cut.length;
}

async function provisionDatabase(
  db: Database,
  password: string,
): Promise<void> {
  const yaml = await renderDatabaseStack(db, password);
  await withKeyedLock(db.id, async () => {
    if (!(await databaseExists(db.id))) return;
    const conn = await connectAgent(db.serverId);
    try {
      const res = await conn.reroute(rerouteRequest(db, yaml));
      if (!res.ok)
        throw new Error(res.error || "agent failed to provision the database");
    } finally {
      conn.close();
    }
    await getDb()
      .update(databasesTable)
      .set({ status: "running" })
      .where(eq(databasesTable.id, db.id));
    // An address given back meanwhile is still in the file that just came up.
    if ((await releasesWaitingOn("database", db.id, db.serverId)).length > 0)
      await rerouteDatabase(db.id).catch((e) =>
        console.warn(`[deplo] moving ${db.name} off a released address:`, e),
      );
    publishDatabaseChanged(db.id);
    dispatchAlert({
      teamId: db.teamId,
      key: "database_ready",
      ...localized((t) => ({
        title: t("databases.ready.title", { name: db.name }),
        body: t("databases.ready.body"),
      })),
      path: "/storage",
    });
  });
}
