import "server-only";

import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { getDb, type DbTx } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  backupDestination as backupDestinationTable,
  backupRuns as backupRunsTable,
} from "../db/schema/control-plane/backups";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import { appPreviews as appPreviewsTable } from "../db/schema/control-plane/deployments";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { dispatchServerAlert } from "../notify/dispatch";
import { localized } from "../notify/text";
import { currentIdentity } from "../auth/request-context";
import {
  isInstanceAdmin,
  requirePersonMembership,
  setActiveTeam,
  teamsForUser,
} from "../membership";
import { mapLimit } from "../utils";
import { userError } from "../i18n/user-error";
import { leftStacksOf } from "./apps/left-stacks";
import { releaseOrphanAddresses } from "./ip-pool/orphans";
import { withKeyedLock } from "./keyed-mutex";
import { loadAppsByTeam } from "./app-graph-load";
import {
  getDestinationWithSecretsForTeam,
  type DestinationWithSecrets,
} from "./destinations/credentials";
import {
  deleteFromDestination,
  deleteManyFromDestination,
} from "./backup-transport";
import { ownsArtifact } from "./backups/copied-runs";
import {
  enqueueTeardowns,
  teardownOrQueue,
  type TeardownEntry,
} from "./teardown-queue";
import { removeUploads } from "../deploy/upload";
import { deleteReleasedDns, takeAppDns } from "./dns-providers/provision";
import { stopInFlight } from "./team-lifecycle/running";
import { syncSuspendedPagesSoon } from "./team-lifecycle/suspended-page";
import { mayCreateTeams } from "./teams";

interface DeleteTeamContext {
  userId: string;
  teamId: string;
  allowed: boolean;
  onlyTeam: boolean;
}

// Deleting a team removes every membership including the founder's, so the gate is founder-or-instance-admin, not manage_team.
async function deleteTeamContext(): Promise<DeleteTeamContext> {
  const { userId, teamId, membership } = await requirePersonMembership();
  const override = currentIdentity();
  if (override && override.teamId !== teamId) {
    throw userError("tokens.teamLeft");
  }
  const rows = await getDb()
    .select({ founderUserId: teamsTable.founderUserId })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId))
    .limit(1);
  if (!rows[0]) throw new Error("No team");
  const founderId = rows[0].founderUserId;
  const allowed =
    (await isInstanceAdmin()) ||
    ((founderId ? userId === founderId : membership.role === "owner") &&
      membership.capabilities.includes("delete_team"));
  const onlyTeam = (await teamsForUser(userId)).length <= 1;
  return { userId, teamId, allowed, onlyTeam };
}

export async function canDeleteTeam(): Promise<{
  allowed: boolean;
  onlyTeam: boolean;
}> {
  try {
    const { allowed, onlyTeam } = await deleteTeamContext();
    return { allowed, onlyTeam };
  } catch {
    return { allowed: false, onlyTeam: false };
  }
}

export interface BackupSweep {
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

export interface TeardownPlan {
  services: { id: string; slug: string; serverId: string }[];
  previewStacks?: { id: string; deployKey: string; serverId: string }[];
  databases: { id: string; host: string; serverId: string }[];
  backupSweeps?: BackupSweep[];
  backupLeftovers?: BackupLeftover[];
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
    await mapLimit(plan.backupSweeps ?? [], 2, async (sweep) => {
      try {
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
          throw new Error(
            refused.error || "the destination refused the delete",
          );
      } catch (e) {
        announceLeftoverBackups(tag, {
          destination: sweep.creds.destination.name,
          prefix: sweep.prefix,
          viaServerId: sweep.viaServerId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    });
  })().catch((e) =>
    console.warn(
      `[${tag}] background teardown failed: ${
        e instanceof Error ? e.message : String(e)
      }`,
    ),
  );
}

async function onlyTeamRefusal() {
  return userError(
    (await mayCreateTeams())
      ? "teams.delete.onlyTeam"
      : "teams.delete.onlyTeamHosting",
  );
}

export async function deleteTeam(teamId: string): Promise<void> {
  const ctx = await deleteTeamContext();
  if (teamId !== ctx.teamId) throw userError("teams.delete.notActive");
  if (!ctx.allowed) throw userError("teams.delete.forbidden");
  if (ctx.onlyTeam) throw await onlyTeamRefusal();

  await withKeyedLock(
    // Serialized per USER: two concurrent deletes would each see the other team alive and strand the caller with zero teams.
    `team-delete:${ctx.userId}`,
    async () => {
      const mine = await teamsForUser(ctx.userId);
      if (!mine.some((t) => t.id === ctx.teamId)) return;
      if (mine.length <= 1) throw await onlyTeamRefusal();
      await purgeTeam(ctx.teamId);
    },
  );

  const remaining = await teamsForUser(ctx.userId);
  if (remaining[0]) await setActiveTeam(remaining[0].id).catch(() => {});
}

/**
 * Deletes a team and everything it holds, the stacks torn down behind it. Ungated: every caller holds its own gate.
 * `closingBy`: only a closure due by then, read again in the delete's own transaction.
 * `onlyIf`: asked again under the row lock, where no App can join the team any more.
 */
export async function purgeTeam(
  teamId: string,
  closingBy?: Date,
  onlyIf?: (q: ReturnType<typeof getDb> | DbTx) => Promise<boolean>,
): Promise<boolean> {
  const db = getDb();
  // A cancel on another process lands between any two reads, so only the row lock settles it.
  const stillThere = (q: ReturnType<typeof getDb> | DbTx) =>
    q
      .select({ id: teamsTable.id, suspendedAt: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(
        and(
          eq(teamsTable.id, teamId),
          closingBy
            ? lte(teamsTable.terminateAfter, closingBy.toISOString())
            : undefined,
        ),
      )
      .limit(1);
  let suspended = false;
  const plan = await withKeyedLock(
    `team-purge:${teamId}`,
    async (): Promise<TeardownPlan | null> => {
      const [alive] = await stillThere(db);
      if (!alive || (onlyIf && !(await onlyIf(db)))) return null;
      suspended = alive.suspendedAt !== null;
      const services = await loadAppsByTeam(teamId);
      const previewStacks = (
        await db
          .select({
            id: appPreviewsTable.id,
            deployKey: appPreviewsTable.deployKey,
            serverId: sql<string>`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId})`,
          })
          .from(appPreviewsTable)
          .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
          .where(
            and(
              eq(appsTable.teamId, teamId),
              isNull(appPreviewsTable.tornDownAt),
            ),
          )
      ).map((r) => ({
        id: r.id,
        deployKey: r.deployKey,
        serverId: r.serverId,
      }));
      const databases = await db
        .select({
          id: databasesTable.id,
          host: databasesTable.host,
          serverId: databasesTable.serverId,
        })
        .from(databasesTable)
        .where(eq(databasesTable.teamId, teamId));
      const { sweeps: backupSweeps, leftovers: backupLeftovers } =
        await backupSweepsForTeam(teamId);
      // A build still going would start its App after the teardown, with no screen left to stop it.
      await stopInFlight(services.map((a) => a.id));
      const plan: TeardownPlan = {
        services: [...services, ...(await leftStacksOf(services))],
        previewStacks,
        databases,
        backupSweeps,
        backupLeftovers,
      };
      // A restart after this commit still finds every stack: the queue drains them.
      const heldDns = await db.transaction(async (tx) => {
        const [due] = await stillThere(tx).for("update");
        if (!due || (onlyIf && !(await onlyIf(tx)))) return null;
        // A savepoint keeps the old best effort: a failed DNS read never blocks the delete.
        const held = await tx
          .transaction((sp) =>
            takeAppDns(
              services.map((a) => a.id),
              sp,
            ),
          )
          .catch(() => []);
        const { previews, stacks, dbs } = teardownEntries(plan);
        await enqueueTeardowns([...previews, ...stacks, ...dbs], tx);
        await tx.delete(teamsTable).where(eq(teamsTable.id, teamId));
        return held;
      });
      if (!heldDns) return null;
      void deleteReleasedDns(heldDns).catch(() => null);
      return plan;
    },
  );
  if (!plan) return false;
  teardownTeamResources(plan);
  if (suspended) void syncSuspendedPagesSoon();
  return true;
}
