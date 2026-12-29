import "server-only";

import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  notInArray,
  sql,
} from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import type { ContainerStat as PbContainerStat } from "../../agent/gen/index.deplo.agent.v1";
import type { Deployment } from "../../types/deployment";
import { storeHold } from "../app-store/guard";
import { reportAppHealth, reportOutOfMemory } from "../../notify/apps";
import { stopLoopingWorkloads } from "../restarts/loop-guard";
import { stopWhatCameBack } from "../team-lifecycle/sweep";

const IN_PROGRESS: Deployment["status"][] = ["queued", "building"];

export function telemetrySaysRunning(
  stats: readonly PbContainerStat[],
): boolean {
  if (stats.length === 0) return false;
  if (stats.some((s) => s.state === "restarting")) return false;
  return stats.some((s) => (s.state ? s.state === "running" : s.running));
}

export async function reconcileAppStatusFromTelemetry(
  serverId: string,
  byProject: ReadonlyMap<string, readonly PbContainerStat[]>,
): Promise<string[]> {
  const running: string[] = [];
  const crashing: string[] = [];
  for (const [id, stats] of byProject) {
    if (telemetrySaysRunning(stats)) running.push(id);
    else if (stats.some((s) => s.state === "restarting")) crashing.push(id);
  }
  void reportAppHealth(serverId, crashing, running).catch((e) =>
    console.error("[deplo] app health alerting failed:", e),
  );
  void reportOutOfMemory(serverId, byProject).catch((e) =>
    console.error("[deplo] out-of-memory alerting failed:", e),
  );
  void stopLoopingWorkloads(serverId, byProject).catch((e) =>
    console.error("[deplo] restart-loop guard failed:", e),
  );
  const up = [...running, ...crashing];
  if (up.length > 0)
    void stopWhatCameBack(serverId, up).catch((e) =>
      console.error("[deplo] stopping what is suspended failed:", e),
    );
  if (running.length === 0) return [];

  try {
    const corrected = await getDb()
      .update(appsTable)
      .set({
        status: "active",
        restartLoopStoppedAt: null,
        updatedAt: nowIso(),
      })
      .where(
        and(
          inArray(appsTable.id, running),
          eq(appsTable.serverId, serverId),
          eq(appsTable.status, "error"),
          isNull(appsTable.migrateFromServerId),
          // Up on data that is still to be put back is no recovery.
          isNull(storeHold),
          // Suspended: it is about to be stopped.
          isNull(appsTable.suspendedAt),
          notInArray(
            appsTable.teamId,
            getDb()
              .select({ id: teamsTable.id })
              .from(teamsTable)
              .where(isNotNull(teamsTable.suspendedAt)),
          ),
          notExists(
            getDb()
              .select({ one: sql`1` })
              .from(deploymentsTable)
              .where(
                and(
                  eq(deploymentsTable.appId, appsTable.id),
                  inArray(deploymentsTable.status, IN_PROGRESS),
                ),
              ),
          ),
        ),
      )
      .returning({ id: appsTable.id });

    for (const row of corrected) publishAppChanged(row.id);
    if (corrected.length > 0) {
      console.log(
        `[deplo] telemetry cleared a stale "error" on ${corrected.length} app(s): ` +
          corrected.map((r) => r.id).join(", "),
      );
    }
    return corrected.map((r) => r.id);
  } catch (e) {
    console.error("[deplo] reconcileAppStatusFromTelemetry failed:", e);
    return [];
  }
}
