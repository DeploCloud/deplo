import "server-only";

import { inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { requireInstanceAdmin } from "../../membership";
import { connectAgent } from "../../infra/agent-client/connect";
import { runAgentCleanup } from "../../infra/agent-client/docker-cleanup";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { loadAppsByIds } from "../app-graph-load";
import { appOwnVolumeNames } from "../backups/project-descriptor";
import { dbVolumeHostName } from "../databases/stack";
import { fullCleanupRequest } from "../docker-cleanup/sweep";
import { listServerWorkloads, type ServerWorkload } from "./workloads";

export type DiskWorkload = Pick<
  ServerWorkload,
  "id" | "kind" | "name" | "logo" | "logoTone" | "engine" | "href"
> & { bytes: number };

export interface ServerDiskUsage {
  workloads: DiskWorkload[];
  /** What a cleanup would free now; null when the server could not say. */
  cleanableBytes: number | null;
  measuredAt: string;
  /** A newer measurement is running; this one stays until it lands. */
  refreshing: boolean;
}

interface Measured {
  bytes: Map<string, number>;
  cleanableBytes: number | null;
  measuredAt: string;
}

// Measuring walks every volume on the disk, so one answer serves every viewer for a while; links stay each viewer's.
const TTL_MS = 5 * 60_000;
const last = new Map<string, Measured>();
const running = new Map<string, Promise<Measured | null>>();
const startedAt = new Map<string, number>();

function remeasure(serverId: string): Promise<Measured | null> {
  let run = running.get(serverId);
  if (!run) {
    startedAt.set(serverId, Date.now());
    run = measure(serverId)
      .catch(() => null)
      .then((m) => {
        if (m) last.set(serverId, m);
        running.delete(serverId);
        return m;
      });
    running.set(serverId, run);
  }
  return run;
}

/** Bytes each workload keeps on disk: the sum of its volumes that exist. */
export function bytesByWorkload(
  volumes: Map<string, string[]>,
  usage: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, names] of volumes)
    out.set(
      id,
      names.reduce((sum, n) => sum + (usage.get(n) ?? 0), 0),
    );
  return out;
}

/** The volumes each App and database keeps on its server. */
export async function volumeNamesFor(
  appIds: string[],
  dbIds: string[],
): Promise<Map<string, string[]>> {
  const [apps, dbs] = await Promise.all([
    loadAppsByIds(appIds),
    dbIds.length
      ? getDb()
          .select({ id: databasesTable.id, host: databasesTable.host })
          .from(databasesTable)
          .where(inArray(databasesTable.id, dbIds))
      : [],
  ]);
  const out = new Map<string, string[]>();
  for (const a of apps) out.set(a.id, appOwnVolumeNames(a));
  for (const d of dbs) out.set(d.id, [dbVolumeHostName(d.host)]);
  return out;
}

async function cleanableBytes(serverId: string): Promise<number | null> {
  try {
    const resp = await runAgentCleanup(
      serverId,
      await fullCleanupRequest(serverId, true),
    );
    return resp.ok ? Number(resp.reclaimedBytes ?? 0) : null;
  } catch {
    return null;
  }
}

async function measure(serverId: string): Promise<Measured | null> {
  const workloads = await listServerWorkloads(serverId);
  const idsOf = (kind: DiskWorkload["kind"]) =>
    workloads.filter((w) => w.kind === kind).map((w) => w.id);
  const volumes = await volumeNamesFor(idsOf("app"), idsOf("database"));
  const names = [...new Set([...volumes.values()].flat())];
  // No volume is an answer (nothing on disk), not a failure to measure.
  let usage = new Map<string, number>();
  if (names.length) {
    const conn = await connectAgent(serverId);
    try {
      const hello = await conn.hello();
      if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return null;
      usage = await conn.volumeUsage(names);
    } finally {
      conn.close();
    }
  }
  return {
    bytes: bytesByWorkload(volumes, usage),
    cleanableBytes: await cleanableBytes(serverId),
    measuredAt: new Date().toISOString(),
  };
}

/** What takes a server's disk: the last measurement at once, a newer one started once it is old. Null when its agent cannot measure. */
export async function getServerDiskUsage(
  serverId: string,
): Promise<ServerDiskUsage | null> {
  await requireInstanceAdmin();
  const kept = last.get(serverId);
  // From the end of the last measurement: on a big disk one takes minutes.
  const since = Math.max(
    startedAt.get(serverId) ?? 0,
    kept ? Date.parse(kept.measuredAt) : 0,
  );
  const due = Date.now() - since > TTL_MS;
  const run = !kept || due ? remeasure(serverId) : undefined;
  const measured = kept ?? (await run);
  if (!measured) return null;
  return {
    workloads: (await listServerWorkloads(serverId))
      .map((w) => ({
        id: w.id,
        kind: w.kind,
        name: w.name,
        logo: w.logo,
        logoTone: w.logoTone,
        engine: w.engine,
        href: w.href,
        bytes: measured.bytes.get(w.id) ?? 0,
      }))
      .filter((w) => w.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes),
    cleanableBytes: measured.cleanableBytes,
    measuredAt: measured.measuredAt,
    refreshing: running.has(serverId),
  };
}
