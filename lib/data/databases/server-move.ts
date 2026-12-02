import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { getCurrentUser } from "../../auth/current-user";
import { requireCapability, canExposePorts } from "../../membership";
import { recordActivity } from "../activity";
import { markLinkedAppsPending } from "../database-links";
import { encryptSecret } from "../../crypto";
import { connectAgent } from "../../infra/agent-client/connect";
import { buildConnectionString } from "../../deploy/database-compose";
import {
  migrateWorkloadData,
  stopStackOn,
  startStackOn,
  destroyStackOn,
} from "../volume-migration";
import { withKeyedLock } from "../keyed-mutex";
import { databaseHostClash, hostNameClaims } from "../host-name-claims";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import {
  MIN_USER_PORT,
  MAX_PORT,
  isValidExposePort,
} from "../../databases/ports";
import { assembleDatabase } from "../backup-rows";
import { assertNotMigrating } from "../migration-guard";
import type { Database } from "../../types/database";
import type { Server } from "../../types/server";
import { assertNotProvisioning, mountsFor, requireDatabase } from "./rows";
import {
  databasePassword,
  dbVolumeHostName,
  renderDatabaseStackYaml,
  rerouteRequest,
} from "./stack";
import { assertHostPortAvailable, resolveTeamServer } from "./server-ports";

interface UpdateDatabaseInput {
  exposedPublicly: boolean;
  exposedPort?: number;
  serverId?: string;
}

export function updateDatabase(
  id: string,
  input: UpdateDatabaseInput,
): Promise<void> {
  return writeDatabasePlacement(id, input);
}

/** Who writes, with every gate already answered: built by the gated door, or by Deplo for its own moves. */
interface PlacementWriter {
  teamId: string;
  actor: string;
  load: () => Promise<Database>;
  targetServer: Server;
  /** Why Deplo moved it, for Activity. */
  why?: string;
}

/** The gated door: every write a person asks for passes here, and nothing here can switch a gate off. */
async function writeDatabasePlacement(
  id: string,
  input: UpdateDatabaseInput,
): Promise<void> {
  const { teamId } = (await requireCapability("configure_databases"))
    .membership;
  if (input.exposedPublicly && !(await canExposePorts()))
    throw new Error("You don't have permission to publish ports");
  const load = () => requireDatabase(id, teamId);
  const db = await load();
  const targetId = input.serverId ?? db.serverId;
  const targetServer = await resolveTeamServer(teamId, targetId);
  await applyDatabasePlacement(id, input, {
    teamId,
    actor: (await getCurrentUser())!.name,
    load,
    targetServer,
  });
}

// Ungated: the caller holds the gate, or is Deplo itself. No resolver reaches this but through writeDatabasePlacement.
async function applyDatabasePlacement(
  id: string,
  input: UpdateDatabaseInput,
  who: PlacementWriter,
): Promise<void> {
  const { teamId, actor, load, targetServer } = who;
  const db = await load();
  const exposed = input.exposedPublicly;
  const movingFrom = targetServer.id !== db.serverId ? db.serverId : null;
  if (movingFrom) {
    const clash = databaseHostClash(
      db.host,
      targetServer,
      await hostNameClaims(),
    );
    if (clash)
      throw new Error(
        `${db.name} cannot move to ${targetServer.name}: ${clash}.`,
      );
  }

  let newExposedPort: number | null = null;
  if (exposed) {
    if (input.exposedPort == null)
      throw new Error(
        "A host port is required to expose the database publicly",
      );
    if (!isValidExposePort(input.exposedPort))
      throw new Error(
        `Port ${input.exposedPort} is invalid - choose an unprivileged port (${MIN_USER_PORT}-${MAX_PORT})`,
      );
    const reusingOwnPort =
      !movingFrom && db.exposedPublicly && db.exposedPort === input.exposedPort;
    if (!reusingOwnPort)
      await assertHostPortAvailable(targetServer, input.exposedPort, db.id);
    newExposedPort = input.exposedPort;
  }

  if (
    !movingFrom &&
    db.exposedPublicly === exposed &&
    db.exposedPort === newExposedPort
  )
    return;

  let moveWarning: string | null = null;
  await withKeyedLock(id, async () => {
    const cur = await load();
    assertNotProvisioning(cur, "editing it");
    const password = databasePassword(cur);
    const connEnc = encryptSecret(
      buildConnectionString({
        type: cur.type,
        username: cur.username,
        password,
        host: newExposedPort != null ? targetServer.host : cur.host,
        port: newExposedPort != null ? newExposedPort : cur.port,
        dbName: cur.dbName,
      }),
    );
    const yaml = renderDatabaseStackYaml(
      {
        ...cur,
        exposedPublicly: exposed,
        exposedPort: newExposedPort,
      },
      password,
    );
    const agent = await connectAgent(targetServer.id);
    try {
      const res = await agent.reroute(rerouteRequest(cur, yaml));
      if (!res.ok)
        throw new Error(res.error || "agent failed to update the database");
    } finally {
      agent.close();
    }

    if (movingFrom) {
      await stopStackOn(targetServer.id, cur.host);
      await stopStackOn(movingFrom, cur.host);
      try {
        const moved = await migrateWorkloadData(movingFrom, targetServer.id, {
          volumeNames: [dbVolumeHostName(cur.host)],
        });
        // A wrong volume name lands nothing rather than failing, so refuse before the old host is torn down.
        if (moved.missing.length > 0)
          throw new Error(
            `${moved.missing.join(", ")} is not on that server, so there was nothing to move`,
          );
      } catch (copyErr) {
        await destroyStackOn(targetServer.id, cur.host).catch(() => {});
        await startStackOn(movingFrom, cur.host).catch(() => {});
        throw new Error(
          `Failed to copy ${cur.name}'s data to ${targetServer.name}: ` +
            `${copyErr instanceof Error ? copyErr.message : String(copyErr)}. ` +
            `The move was rolled back - the database is still on its original server.`,
        );
      }
      try {
        await startStackOn(targetServer.id, cur.host);
      } catch (e) {
        moveWarning =
          `Moved ${cur.name}'s data to ${targetServer.name}, but its stack did not ` +
          `start there (${e instanceof Error ? e.message : String(e)}). ` +
          `Redeploy the database to bring it up.`;
      }

      try {
        const old = await connectAgent(movingFrom);
        try {
          // Only reached once the copy landed: this destroys the OLD data volume too.
          const r = await old.destroyStack(cur.host, true);
          if (!r.ok)
            moveWarning =
              `Moved ${cur.name} to ${targetServer.name}, but the old server did ` +
              `not cleanly tear down ${cur.host} (${r.error || "unknown error"}). ` +
              `Its old container/volume may need a manual sweep on that host.`;
        } finally {
          old.close();
        }
      } catch (e) {
        moveWarning =
          `Moved ${cur.name} to ${targetServer.name}, but the old server was ` +
          `unreachable to tear down ${cur.host} ` +
          `(${e instanceof Error ? e.message : String(e)}). Its old container/` +
          `volume may need a manual sweep on that host.`;
      }
    }

    await getDb()
      .update(databasesTable)
      .set({
        serverId: targetServer.id,
        exposedPublicly: exposed,
        exposedPort: newExposedPort,
        connectionStringEnc: connEnc,
      })
      .where(and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)));
    publishDatabaseChanged(id);
  });
  if (moveWarning) console.warn(`[databases] ${moveWarning}`);
  await recordActivity(
    "database",
    movingFrom
      ? moveWarning
        ? `Moved database ${db.name} to ${targetServer.name} (warning: ${moveWarning})`
        : `Moved database ${db.name} to ${targetServer.name}` +
          (who.why ? `: ${who.why}` : "")
      : exposed
        ? `Exposed database ${db.name} on port ${newExposedPort}`
        : `Unexposed database ${db.name}`,
    actor,
    null,
    teamId,
    null,
    db.id,
    { serverChange: Boolean(movingFrom) },
  );
  await markLinkedAppsPending(db.id);
}

/** An instance admin moving a database off a server being removed: it stays its team's, on a server the team can use. */
export async function relocateDatabaseOffServer(
  id: string,
  serverId: string,
  actor: string,
  why: string,
): Promise<void> {
  const db = await loadForDeplo(id);
  const targetServer = await resolveTeamServer(db.teamId, serverId);
  await applyDatabasePlacement(
    id,
    {
      exposedPublicly: db.exposedPublicly,
      exposedPort: db.exposedPort ?? undefined,
      serverId,
    },
    {
      teamId: db.teamId,
      actor,
      load: () => loadForDeplo(id),
      targetServer,
      why,
    },
  );
}

// Deplo acting for itself has no session, which the team-scoped loader requires.
async function loadForDeplo(id: string): Promise<Database> {
  const [row] = await getDb()
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.id, id))
    .limit(1);
  if (!row) throw new Error("Not found");
  assertNotMigrating("database", row.name, row.migrationRunId);
  return assembleDatabase(row, await mountsFor(row.id));
}
