import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { serverAnswers } from "../../infra/agent-link/registry";
import { reachesWholeTeam, requireActiveTeamId } from "../../membership";
import { appCapabilitiesForTeam } from "../node-access";
import { inAppScope } from "../../auth/request-context";
import { GAP_MS } from "../../monitoring/chart-gaps";
import {
  latestContainerInstances,
  latestContainerSample,
} from "../../monitoring/container-history";
import { metricsStreamUnsupported } from "../../monitoring/stream-modes";
import { HEALTH_CHECK_DEFAULTS } from "../../deploy/health-check";
import type { AppStatus } from "../../types/app";
import type { AppRuntime } from "./runtime-summary";

export type OverviewRuntime = Pick<
  AppRuntime,
  "total" | "running" | "restarting" | "unhealthy" | "unreachable"
> & {
  maxRestartCount: number;
  unhealthyContainers: string[];
};

export interface OverviewAppState {
  appId: string;
  status: AppStatus;
  neverDeployed: boolean;
  restartsPaused: boolean;
  runtime: OverviewRuntime | null;
}

export interface OverviewDatabaseState {
  databaseId: string;
  runtime: OverviewRuntime | null;
}

type RuntimeProbe = (appId: string) => Promise<AppRuntime>;

interface FallbackEntry {
  value: AppRuntime;
  // When the probe was asked, so a reading started before the App's last change never stands for it.
  at: number;
  refreshAt: number;
  intervalMs: number;
}

interface FallbackJob {
  appId: string;
  intervalMs: number;
  probe: RuntimeProbe;
}

interface FallbackState {
  cache: Map<string, FallbackEntry>;
  queue: FallbackJob[];
  queued: Set<string>;
  running: Set<string>;
}

const FALLBACK_KEY = Symbol.for("deplo.overview-runtime-fallback");
const globalFallback = globalThis as unknown as {
  [FALLBACK_KEY]?: FallbackState;
};
const fallback: FallbackState = (globalFallback[FALLBACK_KEY] ??= {
  cache: new Map(),
  queue: [],
  queued: new Set(),
  running: new Set(),
});

const PROBE_CONCURRENCY = 4;
const DATABASE_PROBE_MS = 15_000;
const MAX_ID_PARAMS = 1_000;

/** The latest sample, unless it is older than `since`: a sample from before a start says the App is down. */
export function fromTelemetry(
  appId: string,
  now: number,
  since: number,
): OverviewRuntime | null {
  const sample = latestContainerSample(appId);
  if (!sample || now - sample.ts > GAP_MS || sample.ts < since) return null;

  const instances = latestContainerInstances(appId);
  const unhealthy = instances.filter(
    (container) => container.running && container.health === "unhealthy",
  );
  return {
    total: sample.containers,
    running: sample.running,
    restarting: instances.filter((c) => c.state === "restarting").length,
    unhealthy: unhealthy.length,
    maxRestartCount: Math.max(...instances.map((c) => c.restartCount), 0),
    unhealthyContainers: unhealthy.map((c) => c.name),
    unreachable: false,
  };
}

function fromFallback(runtime: AppRuntime): OverviewRuntime {
  const unhealthy = runtime.containers.filter(
    (container) => container.running && container.health === "unhealthy",
  );
  return {
    total: runtime.total,
    running: runtime.running,
    restarting: runtime.restarting,
    unhealthy: runtime.unhealthy,
    maxRestartCount: Math.max(
      ...runtime.containers.map((c) => c.restartCount),
      0,
    ),
    unhealthyContainers: unhealthy.map((c) => c.name),
    unreachable: runtime.unreachable,
  };
}

function mergeHealth(
  telemetry: OverviewRuntime,
  fallbackRuntime: AppRuntime,
): OverviewRuntime {
  if (fallbackRuntime.unreachable) return fromFallback(fallbackRuntime);
  if (
    !fallbackRuntime.containers.some((container) =>
      ["healthy", "unhealthy", "starting"].includes(container.health),
    )
  )
    return telemetry;

  const direct = fromFallback(fallbackRuntime);
  return {
    ...telemetry,
    unhealthy: direct.unhealthy,
    unhealthyContainers: direct.unhealthyContainers,
  };
}

// Telemetry carries the server agent's verdict only from an agent new enough to send it. The agent is still
// asked for an App with its own http check, and for one it restarted, until it says the App answers again.
function asksTheAgent(row: {
  healthCheckEnabled: boolean;
  healthCheckType: string | null;
  recoveryAlertOwed: boolean;
}): boolean {
  return (
    (row.healthCheckEnabled && row.healthCheckType === "http") ||
    row.recoveryAlertOwed
  );
}

function intervalMs(row: {
  healthCheckEnabled: boolean;
  healthCheckType: string | null;
  healthCheckIntervalS: number | null;
}): number {
  return row.healthCheckEnabled && row.healthCheckType === "http"
    ? Math.max(
        5_000,
        (row.healthCheckIntervalS ?? HEALTH_CHECK_DEFAULTS.intervalS) * 1_000,
      )
    : GAP_MS;
}

function pump(): void {
  while (fallback.running.size < PROBE_CONCURRENCY && fallback.queue.length) {
    const job = fallback.queue.shift()!;
    fallback.queued.delete(job.appId);
    fallback.running.add(job.appId);
    const at = Date.now();
    void job
      .probe(job.appId)
      .then(
        (value) => {
          fallback.cache.set(job.appId, {
            value,
            at,
            refreshAt: Date.now() + job.intervalMs,
            intervalMs: job.intervalMs,
          });
        },
        () => undefined,
      )
      .finally(() => {
        fallback.running.delete(job.appId);
        pump();
      });
  }
}

function enqueue(appId: string, interval: number, probe: RuntimeProbe): void {
  const hit = fallback.cache.get(appId);
  if (hit && hit.intervalMs === interval && Date.now() < hit.refreshAt) return;
  if (fallback.queued.has(appId) || fallback.running.has(appId)) return;
  fallback.queued.add(appId);
  // Run it as the request that asked: a slot freed by another request would lend it that identity.
  const asCaller = AsyncLocalStorage.snapshot();
  fallback.queue.push({
    appId,
    intervalMs: interval,
    probe: (id) => asCaller(probe, id),
  });
  pump();
}

function prune(activeIds: ReadonlySet<string>): void {
  const now = Date.now();
  for (const [id, entry] of fallback.cache) {
    if (
      !activeIds.has(id) &&
      now >= entry.refreshAt + GAP_MS &&
      !fallback.queued.has(id) &&
      !fallback.running.has(id)
    )
      fallback.cache.delete(id);
  }
}

const UNREACHABLE: OverviewRuntime = {
  total: 0,
  running: 0,
  restarting: 0,
  unhealthy: 0,
  maxRestartCount: 0,
  unhealthyContainers: [],
  unreachable: true,
};

/** The Apps whose server does not answer: their last telemetry or probe is history, not their state. */
async function serversCutOff(
  rows: { id: string; serverId: string }[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const ids = [...new Set(rows.map((r) => r.serverId))];
  const servers = await getDb()
    .select({ id: serversTable.id, status: serversTable.status })
    .from(serversTable)
    .where(inArray(serversTable.id, ids));
  // The link says it now; the stored status only where this process has no link door.
  const offline = new Set(
    servers
      .filter((s) => (serverAnswers(s.id) ?? s.status !== "offline") === false)
      .map((s) => s.id),
  );
  return new Set(rows.filter((r) => offline.has(r.serverId)).map((r) => r.id));
}

export async function loadOverviewAppStates(
  requestedIds: string[],
  probe: RuntimeProbe,
): Promise<OverviewAppState[]> {
  const ids = [...new Set(requestedIds.map(String))];
  if (ids.length === 0) return [];

  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({
      id: appsTable.id,
      serverId: appsTable.serverId,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
      status: appsTable.status,
      restartsPausedAt: appsTable.restartsPausedAt,
      recoveryAlertOwed: appsTable.recoveryAlertOwed,
      latestDeploymentId: appsTable.latestDeploymentId,
      healthCheckEnabled: appsTable.healthCheckEnabled,
      healthCheckType: appsTable.healthCheckType,
      healthCheckIntervalS: appsTable.healthCheckIntervalS,
      updatedAt: appsTable.updatedAt,
    })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        // A longer list reads the whole team: a statement takes only so many parameters.
        ids.length <= MAX_ID_PARAMS ? inArray(appsTable.id, ids) : undefined,
        isNull(appsTable.deletingAt),
      ),
    );
  const asked = new Set(ids);
  const scoped = rows.filter((row) => asked.has(row.id) && inAppScope(row));
  const capabilities = await appCapabilitiesForTeam(teamId, scoped);
  const visible = scoped.filter(
    (row) => (capabilities.get(row.id)?.length ?? 0) > 0,
  );
  const cutOff = await serversCutOff(
    visible.filter((row) => row.status === "active"),
  );
  const activeIds = new Set(
    visible.filter((row) => row.status === "active").map((row) => row.id),
  );
  const now = Date.now();
  for (const row of visible) {
    const hit = fallback.cache.get(row.id);
    if (hit && hit.at < Date.parse(row.updatedAt))
      fallback.cache.delete(row.id);
  }
  const telemetry = new Map(
    visible
      .filter((row) => row.status === "active")
      .map((row) => [
        row.id,
        fromTelemetry(row.id, now, Date.parse(row.updatedAt)),
      ]),
  );
  const fallbackIds = new Set(
    visible
      .filter((row) => {
        const legacy = metricsStreamUnsupported(row.serverId);
        if (
          row.status !== "active" ||
          cutOff.has(row.id) ||
          (!legacy && telemetry.get(row.id) != null && !asksTheAgent(row))
        )
          return false;
        const cached = fallback.cache.get(row.id);
        const fresh =
          cached &&
          cached.intervalMs === intervalMs(row) &&
          now < cached.refreshAt;
        return (
          !fresh &&
          !fallback.queued.has(row.id) &&
          !fallback.running.has(row.id)
        );
      })
      .map((row) => row.id),
  );
  for (const row of visible)
    if (fallbackIds.has(row.id)) enqueue(row.id, intervalMs(row), probe);

  const states = visible.map((row): OverviewAppState => {
    const active = row.status === "active";
    const live = telemetry.get(row.id) ?? null;
    const legacy = metricsStreamUnsupported(row.serverId);
    if (!active) {
      return {
        appId: row.id,
        status: row.status as AppStatus,
        neverDeployed: row.status === "idle" && row.latestDeploymentId == null,
        restartsPaused: false,
        runtime: null,
      };
    }
    if (cutOff.has(row.id))
      return {
        appId: row.id,
        status: row.status as AppStatus,
        neverDeployed: false,
        restartsPaused: row.restartsPausedAt != null,
        runtime: UNREACHABLE,
      };
    if (live && !legacy && !asksTheAgent(row))
      return {
        appId: row.id,
        status: row.status as AppStatus,
        neverDeployed: false,
        restartsPaused: row.restartsPausedAt != null,
        runtime: live,
      };

    const cached = fallback.cache.get(row.id);
    if (cached && live && !legacy) {
      return {
        appId: row.id,
        status: row.status as AppStatus,
        neverDeployed: false,
        restartsPaused: row.restartsPausedAt != null,
        runtime: mergeHealth(live, cached.value),
      };
    }
    if (cached) {
      return {
        appId: row.id,
        status: row.status as AppStatus,
        neverDeployed: false,
        restartsPaused: row.restartsPausedAt != null,
        runtime: fromFallback(cached.value),
      };
    }
    return {
      appId: row.id,
      status: row.status as AppStatus,
      neverDeployed: false,
      restartsPaused: row.restartsPausedAt != null,
      runtime: live,
    };
  });

  prune(activeIds);
  const byId = new Map(states.map((state) => [state.appId, state]));
  return ids.flatMap((id) => {
    const state = byId.get(id);
    return state ? [state] : [];
  });
}

/** The same read for the databases of the Storage page, so a team's list is one request. */
export async function loadOverviewDatabaseStates(
  requestedIds: string[],
  probe: RuntimeProbe,
): Promise<OverviewDatabaseState[]> {
  const asked = new Set(requestedIds);
  const teamId = await requireActiveTeamId();
  // A database belongs to the whole team: who reaches only part of it sees none.
  if (asked.size === 0 || !(await reachesWholeTeam())) return [];
  const rows = await getDb()
    .select({
      id: databasesTable.id,
      serverId: databasesTable.serverId,
      status: databasesTable.status,
    })
    .from(databasesTable)
    .where(eq(databasesTable.teamId, teamId));
  const visible = rows.filter((row) => asked.has(row.id));
  const running = visible.filter((row) => row.status === "running");
  const cutOff = await serversCutOff(running);
  const now = Date.now();
  prune(new Set(running.map((row) => row.id)));
  return visible.map(({ id, serverId, status }) => {
    if (status !== "running") {
      fallback.cache.delete(id);
      return { databaseId: id, runtime: null };
    }
    if (cutOff.has(id)) return { databaseId: id, runtime: UNREACHABLE };
    const live = fromTelemetry(id, now, 0);
    // Nothing running may be a sample from before the last start: only the server agent knows.
    if (live && live.running > 0 && !metricsStreamUnsupported(serverId))
      return { databaseId: id, runtime: live };
    enqueue(id, DATABASE_PROBE_MS, probe);
    const probed = fallback.cache.get(id);
    return {
      databaseId: id,
      runtime: probed ? fromFallback(probed.value) : null,
    };
  });
}
