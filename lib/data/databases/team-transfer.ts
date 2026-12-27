import "server-only";

import { cache } from "@/lib/request-cache";
import { and, count, eq } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { recordWorkloadTransfer } from "../workload-transfers";
import { teamAvatarUrl } from "../../avatar";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
} from "../../db/schema/control-plane/backups";
import { cronJobs as cronJobsTable } from "../../db/schema/control-plane/crons";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { teamDatabaseOrder } from "../../db/schema/control-plane/display-order";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { environments as environmentsTable } from "../../db/schema/control-plane/projects";
import { getCurrentUser } from "../../auth/current-user";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import { requirePersonCapability } from "../../membership";
import { recordActivity } from "../activity";
import { relinkBackupRuns } from "../backups/target-lookup";
import { databaseUsesInTeam } from "../database-usage";
import { withKeyedLock } from "../keyed-mutex";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { assertServerAccessibleTx } from "../servers/team-access";
import {
  requireTransferDestination,
  serverAccess,
  transferCandidates,
} from "../team-transfer-targets";
import { heldByTeamOn, stopIfStillOn, waitFor } from "../ip-pool/foreign";
import { reapplyDatabaseNetwork } from "./environment-move";
import { requireDatabase } from "./rows";
import { databasePortAddress, rehostPublicDatabase } from "./stack";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export interface DatabaseTransferTarget {
  id: string;
  name: string;
  avatarUrl: string | null;
  serverAvailable: boolean;
  nameTaken: boolean;
}

export interface DatabaseTransferInfo {
  databaseName: string;
  serverName: string;
  environmentName: string | null;
  backupCount: number;
  cronCount: number;
  usedBy: string[];
  running: boolean;
  targets: DatabaseTransferTarget[];
}

export const databaseTransferInfo = cache(
  async (id: string): Promise<DatabaseTransferInfo> => {
    const { userId, teamId } = await requirePersonCapability("move_databases");
    const cur = await requireDatabase(id, teamId);
    const db = getDb();

    const candidates = await transferCandidates(
      userId,
      teamId,
      "move_databases",
    );
    const server = await serverAccess(cur.serverId);
    const sameName = new Set(
      (
        await db
          .select({ teamId: databasesTable.teamId })
          .from(databasesTable)
          .where(eq(databasesTable.name, cur.name))
      ).map((r) => r.teamId),
    );
    const environmentName = cur.environmentId
      ? ((
          await db
            .select({ name: environmentsTable.name })
            .from(environmentsTable)
            .where(eq(environmentsTable.id, cur.environmentId))
            .limit(1)
        )[0]?.name ?? null)
      : null;
    const [backups, crons, uses] = await Promise.all([
      db
        .select({ n: count() })
        .from(backupsTable)
        .where(
          and(eq(backupsTable.databaseId, id), eq(backupsTable.teamId, teamId)),
        ),
      db
        .select({ n: count() })
        .from(cronJobsTable)
        .where(
          and(
            eq(cronJobsTable.databaseId, id),
            eq(cronJobsTable.teamId, teamId),
          ),
        ),
      databaseUsesInTeam(teamId, { databaseIds: [id] }),
    ]);

    return {
      databaseName: cur.name,
      serverName: server.name,
      environmentName,
      backupCount: Number(backups[0]?.n ?? 0),
      cronCount: Number(crons[0]?.n ?? 0),
      usedBy: uses.map((u) => u.appName),
      running: cur.status === "running",
      targets: candidates.map((c) => ({
        id: c.id,
        name: c.name,
        avatarUrl: teamAvatarUrl(c.image),
        serverAvailable: server.teamIds ? server.teamIds.has(c.id) : true,
        nameTaken: sameName.has(c.id),
      })),
    };
  },
);

export interface DatabaseTransferPlan {
  id: string;
  assertFree: () => Promise<void>;
  write: (tx: DbTx) => Promise<void>;
  finish: () => Promise<void>;
}

export async function transferDatabaseToTeam(
  id: string,
  destTeamId: string,
): Promise<void> {
  const plan = await planDatabaseTransfer(id, destTeamId);
  await withNetworkLock({ teamId: destTeamId, environmentId: null }, () =>
    withKeyedLock(id, async () => {
      await plan.assertFree();
      await getDb().transaction(plan.write);
    }),
  );
  await plan.finish();
}

// Every check up front, then the writes on the caller's transaction: an app can take its database along.
export async function planDatabaseTransfer(
  id: string,
  destTeamId: string,
): Promise<DatabaseTransferPlan> {
  const { userId, teamId } = await requirePersonCapability("move_databases");
  const userName = (await getCurrentUser())?.name ?? "Someone";
  const cur = await requireDatabase(id, teamId);
  if (cur.status === "provisioning")
    throw userError("databases.transfer.provisioning", { db: cur.name });
  const destTeam = await requireTransferDestination({
    userId,
    fromTeamId: teamId,
    destTeamId,
    cap: "move_databases",
    noun: "database",
    serverId: cur.serverId,
  });
  const db = getDb();
  const address = await databasePortAddress(cur);
  const left =
    cur.exposedPublicly && cur.status === "running"
      ? (await heldByTeamOn(teamId, [cur.serverId])).filter(
          (h) => h.address === address,
        )
      : [];
  const assertNameFree = async () => {
    const taken = await db
      .select({ id: databasesTable.id })
      .from(databasesTable)
      .where(
        and(
          eq(databasesTable.teamId, destTeamId),
          eq(databasesTable.name, cur.name),
        ),
      )
      .limit(1);
    if (taken.length > 0)
      throw userError("databases.transfer.nameTaken", {
        team: destTeam.name,
        name: cur.name,
      });
  };
  await assertNameFree();
  const sourceTeam = (
    await db
      .select({ name: teamsTable.name })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1)
  )[0];

  return {
    id,
    assertFree: async () => {
      await assertNoNameClash({
        to: { teamId: destTeamId, environmentId: null, serverId: cur.serverId },
        claims: [cur.host],
        exceptId: id,
        subject: CLASH_SUBJECT.database,
      });
      await assertNameFree();
    },
    write: async (tx) => {
      const moved = await tx
        .update(databasesTable)
        .set({ teamId: destTeamId, environmentId: null })
        .where(
          and(eq(databasesTable.id, id), eq(databasesTable.teamId, teamId)),
        )
        .returning({ serverId: databasesTable.serverId });
      if (!moved[0]) throw userError("notFound");
      // Not the one it was planned on: a move may have ended while this waited for the lock.
      await assertServerAccessibleTx(tx, moved[0].serverId, destTeamId);
      await recordWorkloadTransfer(tx, {
        kind: "database",
        workloadId: id,
        fromTeamId: teamId,
        toTeamId: destTeamId,
      });
      await waitFor("database", id, left, tx);
      await tx
        .update(suspensionRunning)
        .set({ teamId: destTeamId })
        .where(
          and(
            eq(suspensionRunning.kind, "database"),
            eq(suspensionRunning.id, id),
          ),
        );
      await tx
        .delete(teamDatabaseOrder)
        .where(eq(teamDatabaseOrder.databaseId, id));
      await tx
        .delete(backupsTable)
        .where(
          and(eq(backupsTable.databaseId, id), eq(backupsTable.teamId, teamId)),
        );
      await tx
        .delete(cronJobsTable)
        .where(
          and(
            eq(cronJobsTable.databaseId, id),
            eq(cronJobsTable.teamId, teamId),
          ),
        );
      await tx
        .update(backupRunsTable)
        .set({ databaseId: null })
        .where(
          and(
            eq(backupRunsTable.databaseId, id),
            eq(backupRunsTable.teamId, teamId),
          ),
        );
      await relinkBackupRuns(tx, "database", id, destTeamId);
      await tx
        .update(activitiesTable)
        .set({ databaseId: null })
        .where(eq(activitiesTable.databaseId, id));
    },
    finish: async () => {
      await reapplyDatabaseNetwork([id]);
      await stopIfStillOn("database", id, left);
      await rehostPublicDatabase(id);
      publishDatabaseChanged(id);
      await recordActivity(
        "database",
        activityText("databases.transferred", {
          database: cur.name,
          team: destTeam.name,
        }),
        userName,
        null,
        teamId,
      );
      await recordActivity(
        "database",
        activityText("databases.received", {
          database: cur.name,
          team: sourceTeam?.name ?? "another team",
        }),
        userName,
        null,
        destTeamId,
        null,
        id,
      );
    },
  };
}
