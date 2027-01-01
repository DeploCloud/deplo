import "server-only";

import { eq, sql, type SQL } from "drizzle-orm";

import type { AppStatus } from "../../types/app";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { isDeploHostServer } from "../../deploy/domains";
import { ownContainerHint } from "../../infra/own-container";
import { recordActivity } from "../activity";
import { isPausedForMove } from "../deplo-move/source-guard";
import { hasPendingLock, withKeyedLock } from "../keyed-mutex";
import { assertNotMigrationSource, requireAdminServer } from "./roster";
import { heldByStoreUpdate } from "../app-store/guard";
import { stopStackOn, startStackOn } from "../volume-migration";
import { userError } from "../../i18n/user-error";
import { messageOf } from "../../utils";
import { activityText } from "../../i18n/activity-text";

export type ServerHostInfo = {
  cpuModel: string;
  cpuCores: number;
  cpuThreads: number;
  memTotalBytes: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  osPretty: string;
  kernel: string;
  arch: string;
  dockerVersion: string;
  dockerRootDir: string;
  uptimeSec: number;
  timezone: string;
  timeUnixMs: number;
  controlPlaneTimeUnixMs: number;
  utcOffsetMinutes: number;
  canRestartControlPlane: boolean;
};

export type RestartedWorkload = {
  kind: "app" | "database";
  name: string;
  error: string | null;
};

export type ServerRestartReport = {
  restarted: number;
  skipped: number;
  failures: RestartedWorkload[];
};

export async function serverHostInfo(id: string): Promise<ServerHostInfo> {
  await requireAdminServer(id);

  const { fetchHostInfo } = await import("../../infra/agent-client/host-ops");
  const info = await fetchHostInfo(id, {
    controlPlaneHint: ownContainerHint(),
  });
  return toHostInfo(info);
}

export async function setServerTimezone(
  id: string,
  timezone: string,
): Promise<ServerHostInfo> {
  const { teamId, user, server } = await requireAdminServer(id);

  const tz = canonicalTimezone(timezone);
  if (!tz)
    throw timezone.trim()
      ? userError("servers.timezone.invalid", { timezone: timezone.trim() })
      : userError("servers.timezone.empty");

  const { setHostTimezone } = await import("../../infra/agent-client/host-ops");
  const info = await setHostTimezone(id, tz, {
    controlPlaneHint: ownContainerHint(),
  });
  await recordActivity(
    "server",
    activityText("servers.timezone", { server: server.name, timezone: tz }),
    user.name,
    null,
    teamId,
  );
  return toHostInfo(info);
}

export function canonicalTimezone(input: string): string | null {
  const tz = input.trim();
  if (!tz) return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
    }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  return /^[+-]/.test(resolved) ? null : resolved;
}

export async function restartServerWorkloads(
  id: string,
): Promise<ServerRestartReport> {
  const { teamId, user, server } = await requireAdminServer(id);
  assertNotMigrationSource(server);

  const targets = [
    ...(await appTargets(eq(appsTable.serverId, id))),
    ...(await databaseTargets(eq(databasesTable.serverId, id))),
  ];

  const { AgentUnreachableError } =
    await import("../../infra/agent-client/errors");
  const failures: RestartedWorkload[] = [];
  let restarted = 0;
  let skipped = 0;
  const restartOne = async (listed: RestartTarget): Promise<void> => {
    // Read again: the others took minutes, and it may have been stopped, moved or deleted since.
    const [target] =
      listed.kind === "app"
        ? await appTargets(eq(appsTable.id, listed.id))
        : await databaseTargets(eq(databasesTable.id, listed.id));
    // One lent to a copy of this Deplo starts again when the copy gives it back.
    if (
      target?.serverId !== id ||
      !target.restart ||
      (await isPausedForMove(target.kind, target.id)) ||
      (target.kind === "app" && (await heldByStoreUpdate(target.id)))
    ) {
      skipped++;
      return;
    }
    try {
      await stopStackOn(id, target.slug);
    } catch (e) {
      if (e instanceof AgentUnreachableError && typeof e.code === "number")
        throw e;
      failures.push({
        kind: target.kind,
        name: target.name,
        error: messageOf(e),
      });
      return;
    }
    try {
      await startStackOn(id, target.slug);
      restarted++;
    } catch (e) {
      failures.push({
        kind: target.kind,
        name: target.name,
        error: userError("servers.restartedHalfway", { error: messageOf(e) })
          .message,
      });
    }
  };
  for (const target of targets) {
    const lock =
      target.kind === "app" ? `app-lifecycle:${target.id}` : target.id;
    // A deploy, a restore or a move holds it, and brings it up itself.
    if (hasPendingLock(lock)) skipped++;
    else await withKeyedLock(lock, () => restartOne(target));
  }

  await recordActivity(
    "server",
    activityText("servers.workloadsRestarted", {
      count: restarted,
      server: server.name,
    }),
    user.name,
    null,
    teamId,
  );
  return { restarted, skipped, failures };
}

interface RestartTarget {
  kind: "app" | "database";
  id: string;
  serverId: string;
  slug: string;
  name: string;
  restart: boolean;
}

async function appTargets(where: SQL): Promise<RestartTarget[]> {
  const rows = await getDb()
    .select({
      id: appsTable.id,
      serverId: appsTable.serverId,
      slug: appsTable.slug,
      name: appsTable.name,
      status: appsTable.status,
      suspended: sql<boolean>`${appsTable.suspendedAt} is not null or ${teamsTable.suspendedAt} is not null`,
    })
    .from(appsTable)
    .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId))
    .where(where);
  return rows.map(({ status, suspended, ...a }) => ({
    ...a,
    kind: "app",
    restart: !suspended && !LEAVE_ALONE_APP_STATUSES.has(status),
  }));
}

async function databaseTargets(where: SQL): Promise<RestartTarget[]> {
  const rows = await getDb()
    .select({
      id: databasesTable.id,
      serverId: databasesTable.serverId,
      slug: databasesTable.host,
      name: databasesTable.name,
      status: databasesTable.status,
      suspended: sql<boolean>`${teamsTable.suspendedAt} is not null`,
    })
    .from(databasesTable)
    .innerJoin(teamsTable, eq(teamsTable.id, databasesTable.teamId))
    .where(where);
  return rows.map(({ status, suspended, ...d }) => ({
    ...d,
    kind: "database",
    restart: !suspended && !LEAVE_ALONE_DB_STATUSES.has(status),
  }));
}

const LEAVE_ALONE_APP_STATUSES: ReadonlySet<string> = new Set<AppStatus>([
  "idle",
  "starting",
  "stopping",
  "building",
  "queued",
  "restoring",
]);

const LEAVE_ALONE_DB_STATUSES: ReadonlySet<string> = new Set([
  "stopped",
  "provisioning",
]);

export async function restartServerTraefik(id: string): Promise<void> {
  const { teamId, user, server } = await requireAdminServer(id);
  assertNotMigrationSource(server);

  const { applyTraefikConfig } =
    await import("../../infra/agent-client/host-ops");
  const res = await applyTraefikConfig(id, { restartOnly: true });
  if (!res.ok)
    throw res.error
      ? new Error(res.error)
      : userError("servers.traefikRestartFailed", { server: server.name });
  await recordActivity(
    "server",
    activityText("servers.traefikRestarted", { server: server.name }),
    user.name,
    null,
    teamId,
  );
}

export async function restartDeploPanel(id: string): Promise<void> {
  const { teamId, user, server } = await requireAdminServer(id);
  if (!isDeploHostServer(server))
    throw userError("servers.panelRestart.notDeploHost", {
      server: server.name,
    });

  const { restartControlPlaneOn } =
    await import("../../infra/agent-client/host-ops");
  const res = await restartControlPlaneOn(id, ownContainerHint());
  if (!res.ok)
    throw res.error
      ? new Error(res.error)
      : userError("servers.panelRestart.failed");
  await recordActivity(
    "server",
    activityText("servers.panelRestarted"),
    user.name,
    null,
    teamId,
  );
}

function toHostInfo(info: {
  cpuModel: string;
  cpuCores: number;
  cpuThreads: number;
  memTotalBytes: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  osPretty: string;
  kernel: string;
  arch: string;
  dockerVersion: string;
  dockerRootDir: string;
  uptimeSec: number;
  timezone: string;
  timeUnixMs: number;
  utcOffsetMinutes: number;
  controlPlaneContainer: string;
}): ServerHostInfo {
  return {
    cpuModel: info.cpuModel,
    cpuCores: info.cpuCores,
    cpuThreads: info.cpuThreads,
    memTotalBytes: Number(info.memTotalBytes),
    diskTotalBytes: Number(info.diskTotalBytes),
    diskUsedBytes: Number(info.diskUsedBytes),
    osPretty: info.osPretty,
    kernel: info.kernel,
    arch: info.arch,
    dockerVersion: info.dockerVersion,
    dockerRootDir: info.dockerRootDir,
    uptimeSec: Number(info.uptimeSec),
    timezone: info.timezone,
    timeUnixMs: Number(info.timeUnixMs),
    controlPlaneTimeUnixMs: Date.now(),
    utcOffsetMinutes: info.utcOffsetMinutes,
    canRestartControlPlane: Boolean(info.controlPlaneContainer),
  };
}
