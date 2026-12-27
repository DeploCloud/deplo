import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { dockerCleanupRuns } from "../../db/schema/control-plane/docker-cleanup";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { newId, nowIso } from "../../ids";
import { isHostingProfile } from "../hosting/profile";
import { recordActivity } from "../activity";
import { dispatchAlert, dispatchServerAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { getServerById, requireAdminServer } from "../servers/roster";
import { runAgentCleanup } from "../../infra/agent-client/docker-cleanup";
import { unreachableMessage } from "../../infra/server-health";
import { formatBytes } from "../../utils";
import {
  forgetOldRollbackImages,
  liveNetworkNames,
  liveStackSlugs,
  rollbackKeepBySlug,
} from "./live-inventory";
import { CLEANUP_POLICY } from "./policy";
import {
  failCleanupRunIfOpen,
  pruneCleanupRunHistory,
  type CleanupRunDTO,
} from "./run-history";
import {
  SCOPE_TO_WIRE,
  scopesWithInventory,
  type CleanupRunStatus,
  type CleanupTrigger,
} from "./scopes";
import type { DockerCleanupRequest } from "../../agent/gen/index.deplo.agent.v1";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

/** Every scope the instance has inventory for, with the fixed age and per-app retention. */
export async function fullCleanupRequest(
  serverId: string,
  dryRun: boolean,
  mostRollbacks?: number,
): Promise<DockerCleanupRequest> {
  const [liveSlugs, liveNetworks] = await Promise.all([
    liveStackSlugs(),
    liveNetworkNames(),
  ]);
  return {
    scopes: scopesWithInventory(
      CLEANUP_POLICY.scopes,
      liveSlugs,
      liveNetworks,
    ).map((s) => SCOPE_TO_WIRE[s]),
    dryRun,
    minAgeHours: CLEANUP_POLICY.minAgeHours,
    keepImagesPerApp: CLEANUP_POLICY.keepImagesPerApp,
    keepPerSlug: await rollbackKeepBySlug(serverId, mostRollbacks),
    liveSlugs,
    liveNetworks,
  };
}

function notProvisionedMessage(serverName: string): string {
  return `${serverName} is not provisioned yet - its agent has never called home. Finish provisioning the server, then clean up Docker.`;
}

async function beginCleanupRun(args: {
  serverId: string;
  serverName: string;
  actor: string;
  trigger: CleanupTrigger;
}): Promise<CleanupRunDTO> {
  const { serverId, serverName, actor, trigger } = args;
  const startedAt = nowIso();
  const runId = newId("dcr");

  await getDb().transaction(async (tx) => {
    // Under the server row lock, so a manual run and the scheduler cannot both start one.
    await tx
      .select({ id: serversTable.id })
      .from(serversTable)
      .where(eq(serversTable.id, serverId))
      .for("update");
    const running = await tx
      .select({ id: dockerCleanupRuns.id })
      .from(dockerCleanupRuns)
      .where(
        and(
          eq(dockerCleanupRuns.serverId, serverId),
          eq(dockerCleanupRuns.status, "running"),
        ),
      )
      .limit(1);
    if (running.length > 0)
      throw userError("servers.cleanup.running", { server: serverName });
    await tx.insert(dockerCleanupRuns).values({
      id: runId,
      serverId,
      serverName,
      trigger,
      actor,
      status: "running",
      error: null,
      reclaimedBytes: 0,
      startedAt,
      finishedAt: null,
    });
  });

  return {
    id: runId,
    serverId,
    serverName,
    trigger,
    actor,
    status: "running",
    error: null,
    reclaimedBytes: 0,
    startedAt,
    finishedAt: null,
  };
}

interface FinishArgs {
  runId: string;
  serverId: string;
  serverName: string;
  actor: string;
  teamId: string | null;
  diskFull?: boolean;
}

async function finishCleanupRun(args: FinishArgs): Promise<CleanupRunDTO> {
  try {
    return await settleCleanupRun(args);
  } catch (e) {
    await failCleanupRunIfOpen(
      args.runId,
      e instanceof Error ? e.message : String(e),
    ).catch(() => {});
    throw e;
  }
}

async function settleCleanupRun(args: FinishArgs): Promise<CleanupRunDTO> {
  const { runId, serverId, serverName, actor, teamId } = args;
  const mostRollbacks = args.diskFull
    ? CLEANUP_POLICY.fullDiskRollbacks
    : undefined;

  let failure: string | null = null;
  let reclaimedBytes = 0;
  try {
    const server = await getServerById(serverId);
    if (!server) throw new Error("Server not found");
    if (!server.agent?.certFingerprint)
      throw new Error(notProvisionedMessage(serverName));

    if (mostRollbacks !== undefined)
      await forgetOldRollbackImages(serverId, mostRollbacks);
    const resp = await runAgentCleanup(
      serverId,
      await fullCleanupRequest(serverId, false, mostRollbacks),
    );
    reclaimedBytes = Number(resp.reclaimedBytes ?? 0);
    if (!resp.ok) failure = resp.error || "the agent reported a failed cleanup";
  } catch (e) {
    failure =
      unreachableMessage(e) ?? (e instanceof Error ? e.message : String(e));
  }

  const finishedAt = nowIso();
  const [row] = await getDb()
    .update(dockerCleanupRuns)
    .set({
      status: failure ? "failed" : "success",
      error: failure,
      reclaimedBytes,
      finishedAt,
    })
    .where(eq(dockerCleanupRuns.id, runId))
    .returning();
  const finished: CleanupRunDTO = {
    id: row!.id,
    serverId: row!.serverId,
    serverName: row!.serverName,
    trigger: row!.trigger as CleanupTrigger,
    actor: row!.actor,
    status: row!.status as CleanupRunStatus,
    error: row!.error,
    reclaimedBytes: row!.reclaimedBytes,
    startedAt: row!.startedAt,
    finishedAt: row!.finishedAt,
  };

  try {
    await pruneCleanupRunHistory();
  } catch (e) {
    console.warn(
      `[cleanup] could not prune the run history: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  await recordActivity(
    "cleanup",
    failure
      ? activityText("servers.cleanupFailed", {
          server: serverName,
          error: failure,
        })
      : activityText("servers.cleanupDone", {
          server: serverName,
          size: formatBytes(reclaimedBytes),
        }),
    actor,
    null,
    teamId,
  );
  if (failure) {
    const alert = {
      key: "cleanup_failed" as const,
      ...localized((t) => ({
        title: t("servers.cleanupFailed", { name: serverName }),
        body: failure,
      })),
      path: "/settings/servers",
      dedupe: { id: `cleanup:${serverId}`, state: "failed" },
    };
    // In a hosting Deplo the team the admin ran it from may be a customer's.
    if (teamId && !(await isHostingProfile()))
      dispatchAlert({ ...alert, teamId });
    else dispatchServerAlert(serverId, alert);
  }

  return finished;
}

const detachedSweeps = new Map<string, Promise<void>>();

function detachSweep(runId: string, work: Promise<CleanupRunDTO>): void {
  const tracked = work
    .then((run) => {
      if (run.status === "failed") {
        console.warn(
          `[cleanup] sweep on ${run.serverName} failed: ${run.error}`,
        );
      }
    })
    .catch((e) => {
      console.error(
        `[cleanup] could not settle run ${runId}: ${e instanceof Error ? e.message : String(e)}`,
      );
    })
    .finally(() => {
      detachedSweeps.delete(runId);
    });
  detachedSweeps.set(runId, tracked);
}

export async function __settleCleanupSweeps(): Promise<void> {
  while (detachedSweeps.size > 0) {
    await Promise.all([...detachedSweeps.values()]);
  }
}

export async function runCleanupNow(serverId: string): Promise<CleanupRunDTO> {
  const { teamId, user, server } = await requireAdminServer(serverId);
  if (server.importOnly)
    throw userError("servers.cleanup.migrationSource", { server: server.name });

  const run = await beginCleanupRun({
    serverId,
    serverName: server.name,
    actor: user.name,
    trigger: "manual",
  });
  detachSweep(
    run.id,
    finishCleanupRun({
      runId: run.id,
      serverId,
      serverName: server.name,
      actor: user.name,
      teamId,
    }),
  );
  return run;
}

export async function runScheduledCleanup(
  serverId: string,
  serverName: string,
  diskFull = false,
): Promise<void> {
  try {
    const server = await getServerById(serverId);
    if (!server?.agent?.certFingerprint) return;
    const run = await beginCleanupRun({
      serverId,
      serverName,
      actor: "Scheduler",
      trigger: "scheduled",
    });
    await finishCleanupRun({
      runId: run.id,
      serverId,
      serverName,
      actor: "Scheduler",
      teamId: null,
      diskFull,
    });
  } catch (e) {
    console.warn(
      `[cleanup] scheduled sweep on ${serverName} could not be recorded: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
