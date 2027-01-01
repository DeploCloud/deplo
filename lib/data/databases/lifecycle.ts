import "server-only";

import { eq } from "drizzle-orm";

import { getServerById } from "../servers/roster";
import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { deleteBackupsWithTarget } from "../backups/artifact-delete";
import { connectAgent } from "../../infra/agent-client/connect";
import { withKeyedLock } from "../keyed-mutex";
import { releasesWaitingOn } from "../ip-pool/binding";
import { forgetRow } from "../team-lifecycle/running";
import { enqueueTeardowns } from "../teardown-queue";
import { assertDataCopyIntact, clearDataCopyError } from "../data-copy";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import { assertNotProvisioning, databaseExists, requireDatabase } from "./rows";
import {
  databasePassword,
  databaseRendered,
  renderDatabaseStack,
  rerouteDatabase,
  rerouteRequest,
  teardownDatabaseStack,
} from "./stack";
import { REROUTE_PULL_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { translateError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function setDatabaseRunning(
  id: string,
  running: boolean,
): Promise<void> {
  const teamId = (await requireCapability("control_databases")).teamId;
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    assertNotProvisioning(cur, "start");
    await assertNotPausedForMove("database", id);
    if (!running) await forgetRow({ kind: "database", id });
    await switchDatabaseStack(cur, running);
  });
}

/** Ungated: what Start and Stop do to a database's stack, for a caller that resolved it through its own gate. */
export async function switchDatabaseStack(
  db: { id: string; host: string; serverId: string },
  running: boolean,
): Promise<void> {
  const { id, host, serverId } = db;
  // Reroute before starting: compose start returns the container to the network it was CREATED on.
  if (running && (await rerouteDatabase(id, { start: true })) === "rerouted") {
    await getDb()
      .update(databasesTable)
      .set({ status: "running", restartLoopStoppedAt: null })
      .where(eq(databasesTable.id, id));
    publishDatabaseChanged(id);
    return;
  }
  const conn = await connectAgent(serverId);
  try {
    const res = running
      ? await conn.startStack(host)
      : await conn.stopStack(host);
    if (!res.ok)
      throw new Error(
        res.error ||
          userError("databases.agentFailed", {
            action: running ? "start" : "stop",
          }).message,
      );
  } finally {
    conn.close();
  }
  await getDb()
    .update(databasesTable)
    .set({
      status: running ? "running" : "stopped",
      ...(running ? { restartLoopStoppedAt: null } : {}),
    })
    .where(eq(databasesTable.id, id));
  publishDatabaseChanged(id);
}

export async function restartDatabase(id: string): Promise<void> {
  const teamId = (await requireCapability("control_databases")).teamId;
  const actor = await actorName();
  let name = "";
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    name = cur.name;
    assertNotProvisioning(cur, "restart");
    assertDataCopyIntact(cur.name, cur.dataCopyError);
    await assertNotPausedForMove("database", id);
    // A stopped one starts as Start does: rendered again, so on the address its team holds now.
    if (cur.status !== "running") return switchDatabaseStack(cur, true);
    const conn = await connectAgent(cur.serverId);
    try {
      const stop = await conn.stopStack(cur.host);
      if (!stop.ok)
        throw new Error(
          stop.error ||
            userError("databases.agentFailed", { action: "stop" }).message,
        );
      const start = await conn.startStack(cur.host);
      if (!start.ok)
        throw new Error(
          start.error ||
            userError("databases.agentFailed", { action: "start" }).message,
        );
    } finally {
      conn.close();
    }
    await getDb()
      .update(databasesTable)
      .set({ status: "running", restartLoopStoppedAt: null })
      .where(eq(databasesTable.id, id));
    publishDatabaseChanged(id);
  });
  await recordActivity(
    "database",
    activityText("databases.restarted", { database: name }),
    actor,
    null,
    teamId,
    null,
    id,
  );
}

// `pull` is a security update: the same tag, pulled again for its latest build (ADR-0038).
export async function redeployDatabase(
  id: string,
  opts: { pull?: boolean } = {},
): Promise<void> {
  const teamId = (await requireCapability("control_databases")).teamId;
  const actor = await actorName();
  let name = "";
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    name = cur.name;
    assertNotProvisioning(cur, "redeploy");
    assertDataCopyIntact(cur.name, cur.dataCopyError);
    await assertNotPausedForMove("database", id);
    // Redis auth rides a --requirepass flag re-applied on every boot, so an empty password disables it.
    const password = databasePassword(cur);
    const waiting = await releasesWaitingOn("database", id, cur.serverId);
    const yaml = await renderDatabaseStack(cur, password);
    const conn = await connectAgent(cur.serverId);
    try {
      // A HARD gate: an older agent ignores pull_images and would report an update it never made.
      if (
        opts.pull &&
        !(await conn.hello()).capabilities?.includes(REROUTE_PULL_CAPABILITY)
      )
        throw userError("databases.agentTooOld");
      const res = await conn.reroute(
        rerouteRequest(cur, yaml, { pull: opts.pull }),
      );
      if (!res.ok)
        throw new Error(
          res.error ||
            userError("databases.agentFailed", { action: "redeploy" }).message,
        );
    } finally {
      conn.close();
    }
    await databaseRendered(cur, waiting);
    await getDb()
      .update(databasesTable)
      .set({ status: "running" })
      .where(eq(databasesTable.id, id));
    publishDatabaseChanged(id);
  });
  if (opts.pull)
    void import("../../security-updates/scheduler").then((m) => m.checkSoon());
  await recordActivity(
    "database",
    opts.pull
      ? activityText("databases.imageUpdated", { database: name })
      : activityText("databases.redeployed", { database: name }),
    actor,
    null,
    teamId,
    null,
    id,
  );
}

export async function wipeDatabase(id: string): Promise<void> {
  const teamId = (await requireCapability("delete_databases")).teamId;
  const actor = await actorName();
  let name = "";
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    name = cur.name;
    assertNotProvisioning(cur, "rebuild");
    await assertNotPausedForMove("database", id);
    const password = databasePassword(cur);
    const waiting = await releasesWaitingOn("database", id, cur.serverId);
    const yaml = await renderDatabaseStack(cur, password);
    const conn = await connectAgent(cur.serverId);
    try {
      const down = await conn.destroyStack(cur.host, true);
      if (!down.ok)
        throw new Error(
          down.error ||
            userError("databases.agentFailed", { action: "remove" }).message,
        );
      const up = await conn.reroute(rerouteRequest(cur, yaml));
      if (!up.ok) {
        await getDb()
          .update(databasesTable)
          .set({ status: "error" })
          .where(eq(databasesTable.id, id));
        publishDatabaseChanged(id);
        throw new Error(
          up.error ||
            userError("databases.agentFailed", { action: "reprovision" })
              .message,
        );
      }
    } finally {
      conn.close();
    }
    await databaseRendered(cur, waiting);
    await getDb()
      .update(databasesTable)
      .set({ status: "running" })
      .where(eq(databasesTable.id, id));
    await clearDataCopyError({ kind: "database", id });
    publishDatabaseChanged(id);
  });
  await recordActivity(
    "database",
    activityText("databases.rebuilt", { database: name }),
    actor,
    null,
    teamId,
    "database_rebuilt",
    id,
  );
}

export async function deleteDatabase(
  id: string,
  opts: { force?: boolean } = {},
): Promise<void> {
  const { membership } = await requireCapability("delete_databases");
  const actor = await actorName();
  await requireDatabase(id, membership.teamId);
  await withKeyedLock(id, async () => {
    if (!(await databaseExists(id))) return;
    const db = await requireDatabase(id, membership.teamId);
    const server = await getServerById(db.serverId);
    const where = server ? server.name : "its server";
    let failure: {
      key: "notRemoved" | "unreachable";
      error: string;
      why: string;
    } | null = null;
    try {
      const reason = await teardownDatabaseStack(db);
      if (reason)
        failure = {
          key: "notRemoved",
          error: reason,
          why: `${where} could not remove it: ${reason}`,
        };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      failure = {
        key: "unreachable",
        error,
        why: `${where} could not be reached (${error})`,
      };
    }
    if (failure) {
      console.warn(`[databases] teardown of ${db.host} failed: ${failure.why}`);
      // Nothing is removed from Deplo unless the host proved the container and the volume are gone.
      if (!opts.force)
        throw userError(`databases.delete.${failure.key}`, {
          db: db.name,
          server:
            server?.name ??
            ((locale) => translateError(locale, "databases.delete.itsServer")),
          error: failure.error,
        });
      // Forced: the row goes now and the queue keeps retrying until the host confirms both are gone.
      await enqueueTeardowns([
        {
          serverId: db.serverId,
          deployKey: db.host,
          projectLabel: db.id,
          label: db.name,
          teamId: db.teamId,
        },
      ]);
    }
    // Only once the database is gone: a teardown that fails keeps it, and it keeps its backups too.
    // One that cannot be deleted keeps the row; forced, the orphan sweep reclaims it later.
    await deleteBackupsWithTarget({ kind: "database", targetId: id }).catch(
      (e) => {
        if (!opts.force) throw e;
      },
    );
    await getDb().delete(databasesTable).where(eq(databasesTable.id, id));
    publishDatabaseChanged(id);
    await recordActivity(
      "database",
      failure
        ? activityText(
            failure.key === "notRemoved"
              ? "databases.deletedNotRemoved"
              : "databases.deletedUnreachable",
            {
              database: db.name,
              server: server?.name ?? "none",
              error: failure.error,
            },
          )
        : activityText("databases.deleted", { database: db.name }),
      actor,
      null,
      db.teamId,
      "database_deleted",
      null,
    );
  });
}
