import "server-only";

import { eq, isNotNull } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  backupDestination as backupDestinationTable,
  backupRuns as backupRunsTable,
  pendingBackupSweeps,
} from "../../db/schema/control-plane/backups";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { dispatchServerAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { mapLimit, messageOf } from "../../utils";
import { newId, nowIso } from "../../ids";
import { decryptSecretOrThrow, encryptSecret } from "../../crypto";
import {
  getDestinationWithSecretsForTeam,
  type DestinationWithSecrets,
} from "../destinations/credentials";
import {
  deleteFromDestination,
  deleteManyFromDestination,
} from "../backups/transport";
import { ownsArtifact } from "../backups/copied-runs";

export interface BackupSweep {
  id: string;
  creds: DestinationWithSecrets;
  prefix: string;
  // Exact keys instead of the prefix: another Deplo may write under it too (ADR-0035).
  keys?: string[];
  viaServerId: string;
}

export interface BackupLeftover {
  destination: string;
  prefix: string;
  viaServerId: string;
  error: string;
}

// Read before the team row goes: its destinations are deleted with it.
export async function backupSweepsForTeam(
  teamId: string,
): Promise<{ sweeps: BackupSweep[]; leftovers: BackupLeftover[] }> {
  const db = getDb();
  const destinations = await db
    .select({
      id: backupDestinationTable.id,
      name: backupDestinationTable.name,
      serverId: backupDestinationTable.serverId,
    })
    .from(backupDestinationTable)
    .where(eq(backupDestinationTable.teamId, teamId));
  if (destinations.length === 0) return { sweeps: [], leftovers: [] };
  const teamVia = await relayServerFor(teamId);
  const runs = await db
    .select({
      destinationId: backupRunsTable.destinationId,
      objectKey: backupRunsTable.objectKey,
      status: backupRunsTable.status,
      copiedFrom: backupRunsTable.copiedFrom,
    })
    .from(backupRunsTable)
    .where(eq(backupRunsTable.teamId, teamId));
  // A copied Deplo keeps this team's id, so its backups may sit under the same prefix of a shared bucket.
  const ownKeysOnly =
    (await db.$count(deploMoves)) > 0 ||
    (await db.$count(backupRunsTable, isNotNull(backupRunsTable.copiedFrom))) >
      0;
  const prefix = `deplo/${teamId}/`;
  const sweeps: BackupSweep[] = [];
  const leftovers: BackupLeftover[] = [];
  for (const d of destinations) {
    const viaServerId = d.serverId ?? teamVia;
    try {
      const creds = await getDestinationWithSecretsForTeam(teamId, d.id);
      const here = runs.filter((r) => r.destinationId === d.id);
      sweeps.push({
        id: newId("bsw"),
        creds,
        prefix,
        keys: ownKeysOnly
          ? here.filter(ownsArtifact).map((r) => r.objectKey)
          : undefined,
        viaServerId,
      });
    } catch (e) {
      leftovers.push({
        destination: d.name,
        prefix,
        viaServerId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { sweeps, leftovers };
}

// A bucket is reached through any server agent: the team's own, else the one Deplo runs on.
async function relayServerFor(teamId: string): Promise<string> {
  const db = getDb();
  const [app] = await db
    .select({ id: appsTable.serverId })
    .from(appsTable)
    .where(eq(appsTable.teamId, teamId))
    .limit(1);
  if (app) return app.id;
  const [database] = await db
    .select({ id: databasesTable.serverId })
    .from(databasesTable)
    .where(eq(databasesTable.teamId, teamId))
    .limit(1);
  if (database) return database.id;
  const [host] = await db
    .select({ id: serversTable.id })
    .from(serversTable)
    .where(eq(serversTable.deploHost, true))
    .limit(1);
  return host?.id ?? "";
}

/** Backups a delete past its point of no return could not remove: staff hear of them and clear them by hand. */
export function announceLeftoverBackups(
  tag: string,
  left: BackupLeftover,
  of: "team" | "app" = "team",
): void {
  const copy = localized((t) => ({
    title: t("backups.leftover.title"),
    body: t(
      of === "app" ? "backups.leftover.appBody" : "backups.leftover.body",
      {
        destination: left.destination,
        error: left.error,
        prefix: left.prefix,
      },
    ),
  }));
  console.warn(`[${tag}] ${copy.body}`);
  dispatchServerAlert(left.viaServerId, {
    key: "teardown_abandoned",
    ...copy,
    path: "/activity",
  });
}

/** In the transaction that drops the rows: past it, this is all that still names those backups. */
export async function enqueueBackupSweeps(
  sweeps: BackupSweep[],
  tx: DbTx,
): Promise<void> {
  if (sweeps.length === 0) return;
  const createdAt = nowIso();
  await tx.insert(pendingBackupSweeps).values(
    sweeps.map((s) => ({
      id: s.id,
      sweepEnc: encryptSecret(JSON.stringify(withoutRecoveryKey(s))),
      createdAt,
    })),
  );
}

// Deleting needs no recovery key, so a deleted team's is not kept.
const withoutRecoveryKey = (s: BackupSweep): BackupSweep => ({
  ...s,
  creds: {
    ...s.creds,
    ageIdentity: "",
    destination: { ...s.creds.destination, ageIdentityEnc: null },
  },
});

export async function runBackupSweep(sweep: BackupSweep): Promise<void> {
  const results = sweep.keys
    ? await deleteManyFromDestination(
        sweep.creds,
        sweep.viaServerId,
        sweep.keys.map((key) => ({ key })),
      )
    : [
        await deleteFromDestination(
          sweep.creds,
          sweep.viaServerId,
          sweep.prefix,
          true,
        ),
      ];
  const refused = results.find((r) => !r.ok);
  if (refused)
    throw new Error(refused.error || "the destination refused the delete");
  // A row that stays is swept again, and finds nothing.
  await dropBackupSweep(sweep.id).catch(() => null);
}

const dropBackupSweep = (id: string) =>
  getDb().delete(pendingBackupSweeps).where(eq(pendingBackupSweeps.id, id));

export const leftoverOf = (sweep: BackupSweep, e: unknown): BackupLeftover => ({
  destination: sweep.creds.destination.name,
  prefix: sweep.prefix,
  viaServerId: sweep.viaServerId,
  error: messageOf(e),
});

const SWEEP_GIVE_UP_MS = 7 * 24 * 60 * 60_000;

/** The sweeps a restart cut off or a destination refused, tried again at boot and every day for a week. */
export async function drainBackupSweeps(now = new Date()): Promise<void> {
  const rows = await getDb().select().from(pendingBackupSweeps);
  await mapLimit(rows, 2, async (row) => {
    try {
      const sweep = JSON.parse(
        decryptSecretOrThrow(row.sweepEnc, "A deleted team's destination"),
      ) as BackupSweep;
      const { serverId, teamId } = sweep.creds.destination;
      // The team's own server may have gone with it; a bucket is reached from the one Deplo runs on too.
      if (!serverId)
        sweep.viaServerId = (await relayServerFor(teamId)) || sweep.viaServerId;
      await runBackupSweep(sweep).catch(async (e) => {
        if (now.getTime() - Date.parse(row.createdAt) < SWEEP_GIVE_UP_MS)
          throw e;
        announceLeftoverBackups("team-delete", leftoverOf(sweep, e));
        await dropBackupSweep(row.id);
      });
    } catch (e) {
      console.warn(
        `[team-delete] backup sweep ${row.id} will be tried again: ${messageOf(e)}`,
      );
    }
  });
}
