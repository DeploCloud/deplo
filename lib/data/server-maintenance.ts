import "server-only";

import { eq, sql } from "drizzle-orm";

import type { AppStatus } from "../types/app";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { teams as teamsTable } from "../db/schema/control-plane/identity";
import { isDeploHostServer } from "../deploy/domains";
import { ownContainerHint } from "../infra/own-container";
import { recordActivity } from "./activity";
import { isPausedForMove } from "./deplo-move/source-guard";
import { assertNotMigrationSource, requireAdminServer } from "./servers/roster";
import { stopStackOn, startStackOn } from "./volume-migration";
import { userError } from "../i18n/user-error";
import { brandName } from "../branding/current";
import { messageOf } from "../utils";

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

  const { fetchHostInfo } = await import("../infra/agent-client/host-ops");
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

  const { setHostTimezone } = await import("../infra/agent-client/host-ops");
  const info = await setHostTimezone(id, tz, {
    controlPlaneHint: ownContainerHint(),
  });
  await recordActivity(
    "server",
    `Set the timezone on ${server.name} to ${tz}`,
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

  const db = getDb();
  const [appRows, dbRows] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        slug: appsTable.slug,
        name: appsTable.name,
        status: appsTable.status,
        suspended: sql<boolean>`${appsTable.suspendedAt} is not null or ${teamsTable.suspendedAt} is not null`,
      })
      .from(appsTable)
      .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId))
      .where(eq(appsTable.serverId, id)),
    db
      .select({
        id: databasesTable.id,
        host: databasesTable.host,
        name: databasesTable.name,
        status: databasesTable.status,
        suspended: sql<boolean>`${teamsTable.suspendedAt} is not null`,
      })
      .from(databasesTable)
      .innerJoin(teamsTable, eq(teamsTable.id, databasesTable.teamId))
      .where(eq(databasesTable.serverId, id)),
  ]);

  const targets: Array<{
    kind: "app" | "database";
    id: string;
    slug: string;
    name: string;
    restart: boolean;
  }> = [
    ...appRows.map((a) => ({
      kind: "app" as const,
      id: a.id,
      slug: a.slug,
      name: a.name,
      restart: !a.suspended && !LEAVE_ALONE_APP_STATUSES.has(a.status),
    })),
    ...dbRows.map((d) => ({
      kind: "database" as const,
      id: d.id,
      slug: d.host,
      name: d.name,
      restart: !d.suspended && !LEAVE_ALONE_DB_STATUSES.has(d.status),
    })),
  ];

  const { AgentUnreachableError } =
    await import("../infra/agent-client/errors");
  const failures: RestartedWorkload[] = [];
  let restarted = 0;
  let skipped = 0;
  for (const target of targets) {
    // One lent to a copy of this Deplo starts again when the copy gives it back.
    if (!target.restart || (await isPausedForMove(target.kind, target.id))) {
      skipped++;
      continue;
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
      continue;
    }
    try {
      await startStackOn(id, target.slug);
      restarted++;
    } catch (e) {
      failures.push({
        kind: target.kind,
        name: target.name,
        error: `stopped, but did not start again: ${messageOf(e)}`,
      });
    }
  }

  await recordActivity(
    "server",
    `Restarted ${restarted} workload${restarted === 1 ? "" : "s"} on ${server.name}`,
    user.name,
    null,
    teamId,
  );
  return { restarted, skipped, failures };
}

const LEAVE_ALONE_APP_STATUSES: ReadonlySet<string> = new Set<AppStatus>([
  "idle",
  "starting",
  "stopping",
  "building",
  "queued",
]);

const LEAVE_ALONE_DB_STATUSES: ReadonlySet<string> = new Set([
  "stopped",
  "provisioning",
]);

export async function restartServerTraefik(id: string): Promise<void> {
  const { teamId, user, server } = await requireAdminServer(id);
  assertNotMigrationSource(server);

  const { applyTraefikConfig } = await import("../infra/agent-client/host-ops");
  const res = await applyTraefikConfig(id, { restartOnly: true });
  if (!res.ok)
    throw res.error
      ? new Error(res.error)
      : userError("servers.traefikRestartFailed", { server: server.name });
  await recordActivity(
    "server",
    `Restarted Traefik on ${server.name}`,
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
    await import("../infra/agent-client/host-ops");
  const res = await restartControlPlaneOn(id, ownContainerHint());
  if (!res.ok)
    throw res.error
      ? new Error(res.error)
      : userError("servers.panelRestart.failed");
  await recordActivity(
    "server",
    `Restarted the ${brandName()} panel`,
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
