import "server-only";

import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { mapLimit } from "../../utils";
import { releaseOrphanAddresses } from "../ip-pool/orphans";
import { withKeyedLock } from "../keyed-mutex";
import { teardownOrQueue, type TeardownEntry } from "../teardown-queue";
import { removeUploads } from "../../deploy/upload";
import {
  announceLeftoverBackups,
  type BackupLeftover,
  type BackupSweep,
  leftoverOf,
  runBackupSweep,
} from "./backup-sweeps";

export interface TeardownPlan {
  services: { id: string; slug: string; serverId: string }[];
  previewStacks?: { id: string; deployKey: string; serverId: string }[];
  databases: { id: string; host: string; serverId: string }[];
  backupSweeps?: BackupSweep[];
  backupLeftovers?: BackupLeftover[];
}

/** What a team or user delete tears down; queued in the same transaction that drops the rows. */
export function teardownEntries(plan: TeardownPlan): {
  previews: TeardownEntry[];
  stacks: TeardownEntry[];
  dbs: TeardownEntry[];
} {
  const previews: TeardownEntry[] = (plan.previewStacks ?? []).map((p) => ({
    serverId: p.serverId,
    deployKey: p.deployKey,
    projectLabel: p.id,
    label: `the preview stack ${p.deployKey}`,
    teamId: null,
  }));
  const stacks: TeardownEntry[] = plan.services.map((service) => ({
    serverId: service.serverId,
    deployKey: service.slug,
    projectLabel: service.id,
    label: service.slug,
    teamId: null,
  }));
  const dbs: TeardownEntry[] = plan.databases.map((d) => ({
    serverId: d.serverId,
    deployKey: d.host,
    projectLabel: d.id,
    label: d.host,
    teamId: null,
  }));
  return { previews, stacks, dbs };
}

/** The preview stacks not torn down yet, each on the server it runs on. */
export async function standingPreviewStacks(
  of: SQL,
  db: DbTx | ReturnType<typeof getDb>,
): Promise<{ id: string; deployKey: string; serverId: string }[]> {
  return db
    .select({
      id: appPreviewsTable.id,
      deployKey: appPreviewsTable.deployKey,
      serverId: sql<string>`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId})`,
    })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(and(of, isNull(appPreviewsTable.tornDownAt)));
}

export function teardownTeamResources(
  plan: TeardownPlan,
  tag = "team-delete",
): void {
  void (async () => {
    const { previews, stacks, dbs } = teardownEntries(plan);

    await mapLimit(previews, 4, async (e) => {
      await teardownOrQueue(e).catch(() => false);
    });
    await mapLimit(stacks, 4, async (e) => {
      await teardownOrQueue(e).catch(() => false);
    });
    await mapLimit(plan.services, 4, async (service) => {
      await removeUploads(service.id).catch(() => {});
    });
    await mapLimit(dbs, 4, async (e) => {
      await withKeyedLock(e.projectLabel, async () => {
        await teardownOrQueue(e).catch(() => false);
      });
    });
    await releaseOrphanAddresses();
    // Backups last: a sweep can take minutes, and the stacks are what keeps serving.
    for (const left of plan.backupLeftovers ?? [])
      announceLeftoverBackups(tag, left);
    // One that fails stays queued, for `drainBackupSweeps`.
    await mapLimit(plan.backupSweeps ?? [], 2, (sweep) =>
      runBackupSweep(sweep).catch((e) =>
        announceLeftoverBackups(tag, leftoverOf(sweep, e)),
      ),
    );
  })().catch((e) =>
    console.warn(
      `[${tag}] background teardown failed: ${
        e instanceof Error ? e.message : String(e)
      }`,
    ),
  );
}
