import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { getCurrentUser } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { markLinkedAppsPending } from "../database-links";
import { encryptSecret } from "../../crypto";
import { connectAgent } from "../../infra/agent-client/connect";
import { waitForReturningLinks } from "../../infra/agent-link/registry";
import { buildConnectionString } from "../../deploy/database-compose";
import {
  migrateWorkloadData,
  stopStackOn,
  startStackOn,
  destroyStackOn,
} from "../volume-migration";
import { withKeyedLock } from "../keyed-mutex";
import { teardownOrQueue } from "../teardown-queue";
import { databaseHostClash, hostNameClaims } from "../host-name-claims";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import {
  MIN_USER_PORT,
  MAX_PORT,
  isValidExposePort,
} from "../../databases/ports";
import { assembleDatabase } from "../backup-rows";
import { assertNotMigrating } from "../migration-guard";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import type { Database } from "../../types/database";
import type { Server } from "../../types/server";
import { assertNotProvisioning, mountsFor, requireDatabase } from "./rows";
import {
  databasePassword,
  databaseEndpoint,
  dbVolumeHostName,
  renderDatabaseStack,
  rerouteRequest,
} from "./stack";
import {
  assertHostPortAvailable,
  assertMayPublishDatabase,
  resolveTeamServer,
} from "./server-ports";
import { listAllServers } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { mapLimit, messageOf } from "../../utils";
import {
  UserError,
  errorParam,
  translateError,
  userError,
} from "../../i18n/user-error";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";
import { isSuspended } from "../team-lifecycle/bounds";
import { stopIfSuspended } from "../team-lifecycle/suspension";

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
  if (input.exposedPublicly) await assertMayPublishDatabase(null);
  const load = () => requireDatabase(id, teamId);
  const db = await load();
  if (input.serverId && input.serverId !== db.serverId)
    await assertServerChoiceAllowed(teamId);
  const targetId = input.serverId ?? db.serverId;
  const targetServer = await resolveTeamServer(teamId, targetId);
  if (input.exposedPublicly)
    await assertMayPublishDatabase(targetServer.id, id);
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
      throw userError("databases.move.clash", {
        db: db.name,
        server: targetServer.name,
        clash: (locale) =>
          translateError(locale, `databases.hostClash.${clash.id}`, clash),
      });
  }

  let newExposedPort: number | null = null;
  if (exposed) {
    if (input.exposedPort == null) throw userError("databases.port.required");
    if (!isValidExposePort(input.exposedPort))
      throw userError("databases.port.invalid", {
        port: String(input.exposedPort),
        min: String(MIN_USER_PORT),
        max: String(MAX_PORT),
      });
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

  let moveWarning = null as ActivityText | null;
  await withKeyedLock(id, async () => {
    const cur = await load();
    // Everything above was decided on the server it was on: acting on that now would overwrite the moved copy.
    if (cur.serverId !== db.serverId)
      throw userError("databases.move.justMoved", { db: cur.name });
    assertNotProvisioning(cur, "edit");
    await assertNotPausedForMove("database", id);
    const password = databasePassword(cur);
    const connEnc = encryptSecret(
      buildConnectionString({
        type: cur.type,
        username: cur.username,
        password,
        ...(await databaseEndpoint(
          {
            ...cur,
            serverId: targetServer.id,
            exposedPublicly: exposed,
            exposedPort: newExposedPort,
          },
          targetServer,
        )),
        dbName: cur.dbName,
      }),
    );
    const yaml = await renderDatabaseStack(
      {
        ...cur,
        serverId: targetServer.id,
        exposedPublicly: exposed,
        exposedPort: newExposedPort,
      },
      password,
    );
    // Re-read under the server row lock: a revoke that landed during the move must win.
    const writeRow = () =>
      getDb().transaction(async (tx) => {
        if (movingFrom)
          await assertServerAccessibleTx(tx, targetServer.id, teamId);
        await tx
          .update(databasesTable)
          .set({
            serverId: targetServer.id,
            exposedPublicly: exposed,
            exposedPort: newExposedPort,
            connectionStringEnc: connEnc,
          })
          .where(
            and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)),
          );
      });
    const stopped = cur.status === "stopped";
    // Start renders a stopped one again; only a move needs its stack there now.
    if (movingFrom || !stopped) {
      const agent = await connectAgent(targetServer.id);
      try {
        const res = await agent.reroute(rerouteRequest(cur, yaml));
        if (!res.ok)
          throw new Error(res.error || "agent failed to update the database");
      } finally {
        agent.close();
      }
    }
    const staysDown = async () => stopped || (await isSuspended(teamId));

    if (movingFrom) {
      try {
        await stopStackOn(targetServer.id, cur.host);
        await stopStackOn(movingFrom, cur.host);
        const moved = await migrateWorkloadData(movingFrom, targetServer.id, {
          volumeNames: [dbVolumeHostName(cur.host)],
        });
        // A wrong volume name lands nothing rather than failing, so refuse before the old host is torn down.
        if (moved.missing.length > 0)
          throw userError("databases.move.nothingToMove", {
            volumes: moved.missing.join(", "),
          });
      } catch (copyErr) {
        await destroyStackOn(targetServer.id, cur.host).catch(() => {});
        const restored =
          (await staysDown()) ||
          (await startStackOn(movingFrom, cur.host).then(
            () => true,
            () => false,
          ));
        throw userError(
          restored
            ? "databases.move.copyFailed"
            : "databases.move.copyFailedStopped",
          {
            db: cur.name,
            server: targetServer.name,
            error: errorParam(copyErr),
          },
        );
      }
      try {
        await writeRow();
      } catch (e) {
        await destroyStackOn(targetServer.id, cur.host).catch(() => {});
        if (!(await staysDown()))
          await startStackOn(movingFrom, cur.host).catch(() => {});
        throw e;
      }
      try {
        // A stopped database, or a suspended team's, moves stopped and stays stopped, like an App.
        if (!(await staysDown())) await startStackOn(targetServer.id, cur.host);
      } catch (e) {
        moveWarning = activityText("databases.movedNotStarted", {
          database: cur.name,
          server: targetServer.name,
          error: e instanceof UserError ? e : messageOf(e),
        });
      }

      // Only reached once the copy landed: this removes the OLD data volume too, now or once it answers.
      const gone = await teardownOrQueue({
        serverId: movingFrom,
        deployKey: cur.host,
        projectLabel: cur.id,
        label: cur.name,
        teamId: cur.teamId,
        reclaimVolumes: [dbVolumeHostName(cur.host)],
      }).catch(() => false);
      if (!gone && !moveWarning)
        moveWarning = activityText("databases.movedOldKept", {
          database: cur.name,
          server: targetServer.name,
        });
    } else {
      await writeRow();
    }
    publishDatabaseChanged(id);
    // A move that failed may just have started the old copy again.
  }).finally(() => stopIfSuspended(teamId, { kind: "database", id }));
  if (moveWarning) console.warn(`[databases] ${moveWarning.english}`);
  await recordActivity(
    "database",
    movingFrom
      ? (moveWarning ??
          activityText("databases.moved", {
            database: db.name,
            server: targetServer.name,
            why: who.why || "none",
          }))
      : exposed
        ? activityText("databases.exposed", {
            database: db.name,
            port: String(newExposedPort),
          })
        : activityText("databases.unexposed", { database: db.name }),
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
  if (!row) throw userError("notFound");
  assertNotMigrating("database", row.name, row.migrationRunId);
  return assembleDatabase(row, await mountsFor(row.id));
}

/**
 * At startup: a move a restart cut short left its database stopped on both servers, still said to be running. It starts
 * again on the server its row names. A stopped one with no second stack is somebody's own doing, and stays as it is.
 */
export async function startAfterCutMoves(): Promise<string[]> {
  const rows = await getDb()
    .select({
      id: databasesTable.id,
      name: databasesTable.name,
      host: databasesTable.host,
      teamId: databasesTable.teamId,
      serverId: databasesTable.serverId,
    })
    .from(databasesTable)
    .where(eq(databasesTable.status, "running"));
  const reachable = (await listAllServers())
    .filter((s) => s.agent?.certFingerprint)
    .map((s) => s.id);
  const started: string[] = [];
  await mapLimit(rows, 4, async (db) => {
    try {
      await waitForReturningLinks([db.serverId]);
      if ((await stackStateOn(db.serverId, db)) !== "stopped") return;
      await waitForReturningLinks(reachable);
      const elsewhere = await Promise.all(
        reachable
          .filter((id) => id !== db.serverId)
          .map((id) => stackStateOn(id, db).catch(() => "none" as const)),
      );
      if (!elsewhere.includes("stopped")) return;
      await withKeyedLock(db.id, async () => {
        const now = await loadForDeplo(db.id);
        if (now.status !== "running" || now.serverId !== db.serverId) return;
        await assertNotPausedForMove("database", db.id);
        if (await isSuspended(db.teamId)) return;
        await startStackOn(db.serverId, db.host);
        started.push(db.id);
      });
      if (started.includes(db.id))
        await recordActivity(
          "database",
          activityText("databases.moveCut", { database: db.name }),
          "system",
          null,
          db.teamId,
          null,
          db.id,
        );
    } catch (e) {
      console.warn(`[deplo] ${db.name}, after a move cut short:`, e);
    }
  });
  return started;
}

async function stackStateOn(
  serverId: string,
  db: { id: string; host: string },
): Promise<"none" | "stopped" | "up"> {
  const agent = await connectAgent(serverId);
  try {
    const found = await agent.listInstances(db.id, db.host, "");
    if (found.length === 0) return "none";
    return found.some((c) => c.running || c.state === "restarting")
      ? "up"
      : "stopped";
  } finally {
    agent.close();
  }
}
