import "server-only";

import { and, eq, lte } from "drizzle-orm";
import { getDb, type DbTx } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { currentIdentity } from "../../auth/request-context";
import {
  isInstanceAdmin,
  requirePersonMembership,
  setActiveTeam,
  teamsForUser,
} from "../../membership";
import { userError } from "../../i18n/user-error";
import { leftStacksOf } from "../apps/left-stacks";
import { withKeyedLock } from "../keyed-mutex";
import { loadAppsByTeam } from "../app-graph-load";
import { enqueueTeardowns } from "../teardown-queue";
import { deleteReleasedDns, takeAppDns } from "../dns-providers/provision";
import { stopInFlight } from "../team-lifecycle/running";
import { tellStateChanged } from "../../notify/dispatch";
import { syncSuspendedPagesSoon } from "../team-lifecycle/suspended-page";
import { mayCreateTeams } from "./index";
import {
  standingPreviewStacks,
  teardownEntries,
  type TeardownPlan,
  teardownTeamResources,
} from "./teardown-plan";
import { backupSweepsForTeam, enqueueBackupSweeps } from "./backup-sweeps";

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
      const previewStacks = await standingPreviewStacks(
        eq(appsTable.teamId, teamId),
        db,
      );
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
      // A restart after this commit still finds every stack and backup: the queues drain them.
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
        await enqueueBackupSweeps(backupSweeps, tx);
        await tx.delete(teamsTable).where(eq(teamsTable.id, teamId));
        return held;
      });
      if (!heldDns) return null;
      void deleteReleasedDns(heldDns).catch(() => null);
      return plan;
    },
  );
  if (!plan) return false;
  tellStateChanged(teamId);
  teardownTeamResources(plan);
  if (suspended) void syncSuspendedPagesSoon();
  return true;
}
