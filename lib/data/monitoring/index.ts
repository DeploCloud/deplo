import "server-only";

import { getServer, listServers } from "../servers/roster";
import {
  hasCapability,
  isInstanceAdmin,
  requireCapability,
  requireInstanceAdmin,
} from "../../membership";
import { isOriginProfile } from "../origin/profile";
import { connectAgent } from "../../infra/agent-client/connect";
import { markServerSeen, observedTraefik } from "../servers/agent-handshake";
import { healthFromHello, recordServerHealth } from "../servers/health";
import { reportedAgentVersion } from "../../version";
import { AGENT_VERSION } from "../../version";
import { nowIso } from "../../ids";
import { withDeadline } from "../../utils";
import { userError } from "../../i18n/user-error";
import {
  getMetricsHistory,
  HISTORY_WINDOW_MS,
  recordMetricsSample,
} from "../../monitoring/history";
import { downsample } from "../../monitoring/chart-geometry";
import { isMetricsSavingEnabled } from "./settings";
import type { Server, ServerUsage } from "../../types/server";

export interface ServerMetrics {
  serverId: string;
  online: boolean;
  traefik: boolean;
  cpu: number;
  cpuCores: number;
  memUsed: number;
  memTotal: number;
  memPct: number;
  memFree: number;
  memCache: number;
  diskUsed: number;
  diskTotal: number;
  diskPct: number;
  netRx: number;
  netTx: number;
  load: [number, number, number];
  uptimeSec: number;
  containers: number;
  agentVersion: string | null;
  expectedAgentVersion: string;
  source: string;
  ts: number;
}

function agentVersionFields(
  expected: string,
  server?: Server,
): Pick<ServerMetrics, "agentVersion" | "expectedAgentVersion"> {
  const agentVersion = server ? reportedAgentVersion(server) : null;
  return { agentVersion, expectedAgentVersion: expected };
}

function unavailable(
  serverId: string,
  expected: string,
  server?: Server,
): ServerMetrics {
  return {
    serverId,
    online: false,
    traefik: false,
    cpu: 0,
    cpuCores: server?.cpuCores ?? 0,
    memUsed: 0,
    memTotal: 0,
    memPct: 0,
    memFree: 0,
    memCache: 0,
    diskUsed: 0,
    diskTotal: 0,
    diskPct: 0,
    netRx: 0,
    netTx: 0,
    load: [0, 0, 0],
    uptimeSec: 0,
    containers: 0,
    ...agentVersionFields(expected, server),
    source: "",
    ts: Date.now(),
  };
}

async function measureRemote(
  server: Server,
  expected: string,
): Promise<ServerMetrics> {
  const observedAt = nowIso();
  const conn = await connectAgent(server.id);
  try {
    const m = await conn.metrics("");
    let traefik = server.traefikEnabled;
    let liveAgentVersion: string | null = reportedAgentVersion(server);
    try {
      const hello = await conn.hello();
      traefik = observedTraefik(hello) ?? traefik;
      if (hello.agentVersion) liveAgentVersion = hello.agentVersion;
      await markServerSeen(
        server.id,
        hello.agentVersion,
        observedTraefik(hello),
        {
          cpuCores: m.cpuCores,
          memoryMb: Math.round(Number(m.memTotal) / (1024 * 1024)),
          diskGb: Math.round(Number(m.diskTotal) / (1024 * 1024 * 1024)),
        },
        hello.dockerVersion,
        hello.hostArch,
      );
      await recordServerHealth(
        server.id,
        healthFromHello(server, hello),
        observedAt,
      );
    } catch {}
    return {
      serverId: server.id,
      online: true,
      traefik,
      cpu: m.cpu,
      cpuCores: m.cpuCores,
      memUsed: Number(m.memUsed),
      memTotal: Number(m.memTotal),
      memPct: m.memPct,
      memFree: Number(m.memFree),
      memCache: Number(m.memCache),
      diskUsed: Number(m.diskUsed),
      diskTotal: Number(m.diskTotal),
      diskPct: m.diskPct,
      netRx: Number(m.netRx),
      netTx: Number(m.netTx),
      load: [m.load1, m.load5, m.load15],
      uptimeSec: Number(m.uptimeSec),
      containers: m.runningContainers,
      agentVersion: liveAgentVersion,
      expectedAgentVersion: expected,
      source: "",
      ts: Date.now(),
    };
  } finally {
    conn.close();
  }
}

async function metricsFor(
  server: Server,
  expected: string,
): Promise<ServerMetrics> {
  try {
    return await measureRemote(server, expected);
  } catch {
    return unavailable(server.id, expected, server);
  }
}

/** A server's load is the whole machine's: on a Deplo with Origin only an admin reads it, never a customer. */
async function mayReadServerLoad(): Promise<boolean> {
  return (
    (await hasCapability("view_metrics")) &&
    (!(await isOriginProfile()) || (await isInstanceAdmin()))
  );
}

export async function getServerMetrics(
  serverId: string,
): Promise<ServerMetrics> {
  await requireCapability("view_metrics");
  if (await isOriginProfile()) await requireInstanceAdmin();
  const server = await getServer(serverId);
  if (!server) throw userError("apps.server.notFound");
  const m = await metricsFor(server, AGENT_VERSION);
  if (await isMetricsSavingEnabled()) recordMetricsSample(m);
  return m;
}

export async function getServerMetricsHistory(
  serverId: string,
): Promise<ServerMetrics[]> {
  if (!(await mayReadServerLoad())) return [];
  const server = await getServer(serverId);
  if (!server) throw userError("apps.server.notFound");
  return getMetricsHistory(serverId);
}

const FLEET_SPARK_POINTS = 30;

export interface FleetSpark {
  ts: number;
  cpu: number;
  mem: number;
}

export interface FleetServerMetrics {
  serverId: string;
  online: boolean;
  ts: number;
  cpu: number;
  memPct: number;
  diskPct: number;
  containers: number;
  agentVersion: string | null;
  expectedAgentVersion: string;
  source: string;
  spark: FleetSpark[];
}

export async function getFleetMetrics(): Promise<FleetServerMetrics[]> {
  if (!(await mayReadServerLoad())) return [];
  const servers = await listServers();
  return servers
    .filter((s) => !s.importOnly)
    .map((server) => {
      const history = getMetricsHistory(server.id);
      const last = history[history.length - 1];
      return {
        serverId: server.id,
        online: Boolean(last),
        ts: last?.ts ?? 0,
        cpu: last?.cpu ?? 0,
        memPct: last?.memPct ?? 0,
        diskPct: last?.diskPct ?? 0,
        containers: last?.containers ?? 0,
        agentVersion: reportedAgentVersion(server),
        expectedAgentVersion: last?.expectedAgentVersion ?? "",
        source: last?.source ?? "",
        spark: downsample(history, FLEET_SPARK_POINTS).map((h) => ({
          ts: h.ts,
          cpu: h.cpu,
          mem: h.memPct,
        })),
      };
    });
}

export const measureServerForCollector = metricsFor;

export async function hydrateServerSpecs(servers: Server[]): Promise<Server[]> {
  const measurable = (s: Server) =>
    s.cpuCores === 0 && Boolean(s.agent?.certFingerprint) && !s.importOnly;
  if (!servers.some(measurable)) return servers;
  return Promise.all(
    servers.map(async (s) => {
      if (!measurable(s)) return s;
      try {
        const expected = AGENT_VERSION;
        const m = await withDeadline(measureRemote(s, expected), 4000);
        if (m.cpuCores <= 0) return s;
        return {
          ...s,
          cpuCores: m.cpuCores,
          memoryMb: Math.round(m.memTotal / (1024 * 1024)),
          diskGb: Math.round(m.diskTotal / (1024 * 1024 * 1024)),
          traefikEnabled: m.traefik,
        };
      } catch {
        return s;
      }
    }),
  );
}

/** Each server's newest reading from the collector's buffer. Dials nothing, so a slow server never slows the page. */
export async function serverUsages(
  serverIds: string[],
): Promise<Map<string, ServerUsage>> {
  await requireInstanceAdmin();
  const fresh = Date.now() - HISTORY_WINDOW_MS;
  const out = new Map<string, ServerUsage>();
  for (const id of serverIds) {
    const history = getMetricsHistory(id);
    const last = history[history.length - 1];
    if (!last?.online || last.ts < fresh || last.cpuCores <= 0) continue;
    out.set(id, {
      cpu: last.cpu,
      cores: last.cpuCores,
      memUsed: last.memUsed,
      memTotal: last.memTotal,
      diskUsed: last.diskUsed,
      diskTotal: last.diskTotal,
    });
  }
  return out;
}
