import "server-only";

import { inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { requireInstanceAdmin } from "../../membership";
import { connectAgent } from "../../infra/agent-client/connect";
import { runAgentCleanup } from "../../infra/agent-client/docker-cleanup";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { loadAppsByIds } from "../app-graph-load";
import { appOwnVolumeNames } from "../project-backup-descriptor";
import { dbVolumeHostName } from "../databases/stack";
import {
  liveNetworkNames,
  liveStackSlugs,
  rollbackKeepBySlug,
} from "../docker-cleanup/live-inventory";
import { loadPolicy } from "../docker-cleanup/policy";
import { SCOPE_TO_WIRE, scopesWithInventory } from "../docker-cleanup/scopes";
import { listServerWorkloads, type ServerWorkload } from "./workloads";

export type DiskWorkload = Pick<
  ServerWorkload,
  "id" | "kind" | "name" | "logo" | "logoTone" | "engine" | "href"
> & { bytes: number };

export interface ServerDiskUsage {
  workloads: DiskWorkload[];
  /** What a cleanup would free now; null when the server could not say. */
  cleanableBytes: number | null;
  measuredAt: number;
}

// Measuring walks every volume on the disk, so one answer serves every viewer for a while.
const TTL_MS = 5 * 60_000;
const cache = new Map<string, Promise<ServerDiskUsage | null>>();
const cachedAt = new Map<string, number>();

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

async function volumeNamesOf(
  workloads: ServerWorkload[],
): Promise<Map<string, string[]>> {
  const appIds = workloads.filter((w) => w.kind === "app").map((w) => w.id);
  const dbIds = workloads.filter((w) => w.kind === "database").map((w) => w.id);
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
    const policy = await loadPolicy();
    const [liveSlugs, liveNetworks] = await Promise.all([
      liveStackSlugs(),
      liveNetworkNames(),
    ]);
    const resp = await runAgentCleanup(serverId, {
      scopes: scopesWithInventory(policy.scopes, liveSlugs, liveNetworks).map(
        (s) => SCOPE_TO_WIRE[s],
      ),
      dryRun: true,
      minAgeHours: policy.minAgeHours,
      keepImagesPerApp: policy.keepImagesPerApp,
      keepPerSlug: await rollbackKeepBySlug(serverId),
      liveSlugs,
      liveNetworks,
    });
    return resp.ok ? Number(resp.reclaimedBytes ?? 0) : null;
  } catch {
    return null;
  }
}

async function measure(serverId: string): Promise<ServerDiskUsage | null> {
  const workloads = await listServerWorkloads(serverId);
  const volumes = await volumeNamesOf(workloads);
  const conn = await connectAgent(serverId);
  let usage: Map<string, number>;
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return null;
    usage = await conn.volumeUsage([...new Set([...volumes.values()].flat())]);
  } finally {
    conn.close();
  }
  const bytes = bytesByWorkload(volumes, usage);
  return {
    workloads: workloads
      .map((w) => ({
        id: w.id,
        kind: w.kind,
        name: w.name,
        logo: w.logo,
        logoTone: w.logoTone,
        engine: w.engine,
        href: w.href,
        bytes: bytes.get(w.id) ?? 0,
      }))
      .filter((w) => w.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes),
    cleanableBytes: await cleanableBytes(serverId),
    measuredAt: Date.now(),
  };
}

/** What takes a server's disk: its apps and databases, and what a cleanup would free. Null when its agent cannot measure. */
export async function getServerDiskUsage(
  serverId: string,
): Promise<ServerDiskUsage | null> {
  await requireInstanceAdmin();
  const at = cachedAt.get(serverId) ?? 0;
  let pending = cache.get(serverId);
  if (!pending || Date.now() - at > TTL_MS) {
    pending = measure(serverId).catch(() => null);
    cache.set(serverId, pending);
    cachedAt.set(serverId, Date.now());
    void pending.then((r) => {
      if (r === null) cache.delete(serverId);
    });
  }
  return pending;
}
