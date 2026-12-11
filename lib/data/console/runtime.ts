import "server-only";

import { composeServiceNames } from "../../deploy/compose-stack/compose-read";
import { readAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { requireActiveTeamId } from "../../membership";
import { sweepStale } from "../../stale-sweep";
import type { App } from "../../types/app";
import { loadTeamApp } from "../app-graph-load";
import { primaryDomainApp } from "../domains/primary-domain";
import { hasAppCapability } from "../node-access";
import { healthOf } from "../../monitoring/answer-health";
import { containerName, orderInstances } from "./instances";
import {
  loadOverviewAppStates,
  type OverviewAppState,
} from "./overview-app-states";

export interface RuntimeContainer {
  name: string;
  service: string;
  state: string;
  health: string;
  restartCount: number;
  startedAtUnix: number;
  running: boolean;
  exposed: boolean;
}

export interface AppRuntime {
  total: number;
  running: number;
  restarting: number;
  unhealthy: number;
  missing: string[];
  containers: RuntimeContainer[];
  unreachable: boolean;
}

const RUNTIME_TTL_MS = 3_000;
const runtimeCache = new Map<string, { at: number; value: AppRuntime }>();

export async function getAppRuntime(appId: string): Promise<AppRuntime | null> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p || !(await hasAppCapability(appId, "view"))) return null;

  const hit = runtimeCache.get(p.id);
  // A reading from before the App's last change (a start, a stop) is not its state now.
  if (
    hit &&
    Date.now() - hit.at < RUNTIME_TTL_MS &&
    hit.at >= Date.parse(p.updatedAt)
  )
    return hit.value;

  const at = Date.now();
  const value = await probeRuntime(p);
  runtimeCache.set(p.id, { at, value });
  sweepStale(runtimeCache, (e) => e.at, RUNTIME_TTL_MS);
  return value;
}

async function probeRuntime(p: App): Promise<AppRuntime> {
  const exposeService = await primaryDomainApp(p.id);
  let conn: AgentConnection;
  try {
    conn = await readAgent(p.serverId);
  } catch {
    return unknownRuntime();
  }
  try {
    const instances = orderInstances(
      p,
      await conn.listInstances(p.id, p.slug, exposeService),
    );

    let legacySoloState = "";
    const agentReportsState = instances.some((i) => i.state !== "");
    if (
      !agentReportsState &&
      instances.length === 1 &&
      instances[0].name === containerName(p)
    ) {
      try {
        const seen = await conn.inspect(p.slug);
        if (seen.exists) legacySoloState = seen.state;
      } catch {}
    }

    const containers: RuntimeContainer[] = instances.map((i, idx) => ({
      name: i.name,
      service: i.service,
      state: i.state || (idx === 0 ? legacySoloState : ""),
      health: healthOf(i),
      restartCount: i.restartCount,
      startedAtUnix: i.startedAtUnix,
      running: i.running,
      exposed: i.exposed,
    }));

    const declared = p.compose ? composeServiceNames(p.compose) : [p.slug];
    const present = new Set(containers.map((c) => c.service));
    // With replicas an image App's service is its stack name, not its slug.
    if (!p.compose && present.has(containerName(p))) present.add(p.slug);
    const missing = declared.filter((s) => !present.has(s));

    return {
      total: containers.length,
      running: containers.filter((c) => c.running).length,
      restarting: containers.filter((c) => c.state === "restarting").length,
      unhealthy: containers.filter((c) => c.running && c.health === "unhealthy")
        .length,
      missing,
      containers,
      unreachable: false,
    };
  } catch (e) {
    if (e instanceof AgentUnreachableError) return unknownRuntime();
    throw e;
  } finally {
    conn.close();
  }
}

function unknownRuntime(): AppRuntime {
  return {
    total: 0,
    running: 0,
    restarting: 0,
    unhealthy: 0,
    missing: [],
    containers: [],
    unreachable: true,
  };
}

export async function getOverviewAppStates(
  requestedIds: string[],
): Promise<OverviewAppState[]> {
  return loadOverviewAppStates(requestedIds, async (appId) => {
    try {
      return (await getAppRuntime(appId)) ?? unknownRuntime();
    } catch {
      return unknownRuntime();
    }
  });
}
