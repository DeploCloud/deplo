import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { connectedAppsLabel, markLinkedAppsPending } from "../database-links";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { environmentInTeam } from "../environments";
import { withKeyedLock } from "../keyed-mutex";
import { requireDatabase } from "./rows";
import { rerouteDatabase } from "./stack";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export async function moveDatabaseToEnvironment(
  id: string,
  environmentId: string | null,
): Promise<void> {
  const { teamId } = await requireCapability("configure_databases");
  const actor = await actorName();
  const cur = await requireDatabase(id, teamId);
  const env = environmentId
    ? await environmentInTeam(environmentId, teamId)
    : null;
  if (environmentId && !env) throw userError("projects.environment.notFound");
  if ((cur.environmentId ?? null) === (env?.id ?? null)) return;
  // A connected app reaches it only from its own environment (ADR-0028).
  const connected = await connectedAppsLabel(id, teamId, env?.id ?? null);
  if (connected)
    throw userError("databases.environmentConnected", {
      db: cur.name,
      apps: connected,
    });

  await withNetworkLock(
    { teamId, environmentId: env?.id ?? null },
    async () => {
      await assertNoNameClash({
        to: { teamId, environmentId: env?.id ?? null, serverId: cur.serverId },
        claims: [cur.host],
        exceptId: id,
        subject: CLASH_SUBJECT.database,
      });
      await getDb()
        .update(databasesTable)
        .set({ environmentId: env?.id ?? null })
        .where(
          and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)),
        );
    },
  );
  await reapplyDatabaseNetwork([id]);
  await recordActivity(
    "database",
    env
      ? activityText("databases.environmentMoved", { database: cur.name })
      : activityText("databases.environmentLeft", { database: cur.name }),
    actor,
    null,
    teamId,
  );
  await markLinkedAppsPending(id);
}

async function isRunning(id: string): Promise<boolean | null> {
  const [row] = await getDb()
    .select({ status: databasesTable.status })
    .from(databasesTable)
    .where(eq(databasesTable.id, id))
    .limit(1);
  return row ? row.status === "running" : null;
}

export async function reapplyDatabaseNetwork(ids: string[]): Promise<number> {
  let failed = 0;
  for (const id of ids) {
    try {
      // Asked before the lock too: one being created holds it for the whole pull.
      let running = await isRunning(id);
      if (running)
        // A server move or a restore holds it: applying now would start the copy being read.
        await withKeyedLock(id, async () => {
          running = await isRunning(id);
          if (running) await rerouteDatabase(id);
        });
      if (running === false) failed++;
    } catch (e) {
      failed++;
      console.warn(
        `[deplo] ${id} was moved but could not be put on its new network: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }
  return failed;
}
