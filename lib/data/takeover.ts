import "server-only";

import { cache } from "@/lib/request-cache";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { instanceSettings } from "../db/schema/control-plane/instance";
import {
  migrationRuns as runsTable,
  migrationRunItems as itemsTable,
  migrationRunTargets as targetsTable,
} from "../db/schema/control-plane/migration";
import { decryptSecretOrThrow } from "../crypto";
import { nowIso } from "../ids";
import { requireInstanceAdmin } from "../membership";
import { userError } from "../i18n/user-error";
import {
  isMigrationPlatform,
  isTakeoverPlatform,
  sourceClient,
} from "../migration/source";
import type { TakeoverPlatform } from "../migration/source";

const SETTINGS_ID = "default";

export const TAKEOVER_STATES = [
  "pending",
  "ready",
  "failed",
  "done",
  "removing",
  "removed",
  "cancelled",
] as const;
export type TakeoverState = (typeof TAKEOVER_STATES)[number];

const NEXT: Record<TakeoverState, readonly TakeoverState[]> = {
  pending: ["ready", "cancelled"],
  ready: ["done", "removing", "removed", "failed", "cancelled"],
  failed: ["ready", "cancelled"],
  done: ["removing", "removed"],
  removing: ["removed"],
  removed: [],
  cancelled: [],
};

export interface TakeoverStatus {
  platform: TakeoverPlatform;
  state: TakeoverState;
  runId: string | null;
  seenExternalRequest: boolean;
  error: string | null;
}

function isTakeoverState(v: unknown): v is TakeoverState {
  return (
    typeof v === "string" && (TAKEOVER_STATES as readonly string[]).includes(v)
  );
}

export const takeoverStatus = cache(
  async (): Promise<TakeoverStatus | null> => {
    const [row] = await getDb()
      .select({
        platform: instanceSettings.takeoverPlatform,
        state: instanceSettings.takeoverState,
        runId: instanceSettings.takeoverRunId,
        seenAt: instanceSettings.takeoverSeenExternalAt,
        error: instanceSettings.takeoverError,
      })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ID));
    if (!row || !isTakeoverPlatform(row.platform)) return null;
    if (!isTakeoverState(row.state)) return null;
    return {
      platform: row.platform,
      state: row.state,
      runId: row.runId,
      seenExternalRequest: Boolean(row.seenAt),
      error: row.error,
    };
  },
);

export async function takeoverAwaitsCutover(): Promise<boolean> {
  const t = await takeoverStatus();
  return (
    t != null &&
    (t.state === "pending" || t.state === "ready" || t.state === "failed")
  );
}

export async function takeoverBlocksDashboard(): Promise<boolean> {
  const t = await takeoverStatus();
  return t != null && t.state !== "removed" && t.state !== "cancelled";
}

async function writeState(
  patch: Partial<{
    takeoverPlatform: string;
    takeoverState: TakeoverState;
    takeoverRunId: string | null;
    takeoverSeenExternalAt: string;
    takeoverError: string | null;
  }>,
): Promise<void> {
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...patch, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { ...patch, updatedAt: now },
    });
}

export async function ensureTakeoverFromEnv(): Promise<void> {
  const platform = process.env.DEPLO_TAKEOVER?.trim().toLowerCase();
  if (!isTakeoverPlatform(platform)) return;
  const current = await takeoverStatus();
  if (current) return;
  await writeState({ takeoverPlatform: platform, takeoverState: "pending" });
}

async function advance(
  to: TakeoverState,
  opts: { runId?: string; error?: string } = {},
) {
  const current = await takeoverStatus();
  if (!current) throw userError("takeover.notTakingOver");
  if (current.state === to) return current;
  if (!NEXT[current.state].includes(to))
    throw userError(
      current.state === "removed" || current.state === "cancelled"
        ? "takeover.over"
        : "takeover.movedOn",
    );
  const error = to === "failed" ? (opts.error ?? "") : null;
  // Only from the state just checked: that read may be this request's cached copy, and the host's unit moves it too.
  const moved = await getDb()
    .update(instanceSettings)
    .set({
      takeoverState: to,
      takeoverError: error,
      ...(opts.runId ? { takeoverRunId: opts.runId } : {}),
      updatedAt: nowIso(),
    })
    .where(
      and(
        eq(instanceSettings.id, SETTINGS_ID),
        eq(instanceSettings.takeoverState, current.state),
      ),
    )
    .returning({ id: instanceSettings.id });
  if (moved.length === 0) throw userError("takeover.movedOn");
  return { ...current, state: to, runId: opts.runId ?? current.runId, error };
}

export async function noteBrowserReached(): Promise<void> {
  const t = await takeoverStatus();
  if (!t || t.seenExternalRequest) return;
  await writeState({ takeoverSeenExternalAt: nowIso() });
}

export async function takeoverDataLoss(runId?: string): Promise<string[]> {
  const runs = runId
    ? [runId]
    : (
        await getDb()
          .select({ id: runsTable.id })
          .from(runsTable)
          .where(eq(runsTable.status, "done"))
      ).map((r) => r.id);
  if (runs.length === 0) return [];
  const rows = await getDb()
    .select({
      name: itemsTable.sourceName,
      kind: itemsTable.targetKind,
      target: itemsTable.targetId,
    })
    .from(itemsTable)
    .where(
      and(
        inArray(itemsTable.runId, runs),
        inArray(itemsTable.targetKind, ["app", "database"]),
        inArray(itemsTable.outcome, ["created", "skipped", "failed"]),
      ),
    );
  const ids = (kind: string) => [
    ...new Set(
      rows.filter((r) => r.kind === kind && r.target).map((r) => r.target!),
    ),
  ];
  const marked = new Set<string>();
  const appIds = ids("app");
  if (appIds.length > 0)
    for (const a of await getDb()
      .select({ id: appsTable.id })
      .from(appsTable)
      .where(
        and(inArray(appsTable.id, appIds), ne(appsTable.dataCopyError, "")),
      ))
      marked.add(a.id);
  const dbIds = ids("database");
  if (dbIds.length > 0)
    for (const d of await getDb()
      .select({ id: databasesTable.id })
      .from(databasesTable)
      .where(
        and(
          inArray(databasesTable.id, dbIds),
          ne(databasesTable.dataCopyError, ""),
        ),
      ))
      marked.add(d.id);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const r of rows) {
    if (!r.target || !marked.has(r.target) || seen.has(r.target)) continue;
    seen.add(r.target);
    names.push(r.name);
  }
  return names;
}

async function migrationInFlight(): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: runsTable.id })
    .from(runsTable)
    .where(eq(runsTable.status, "running"))
    .limit(1);
  return Boolean(row);
}

export async function requestTakeover(
  runId: string | null,
  opts: {
    noOtherTeams?: boolean;
    discardData?: boolean;
    acceptDataLoss?: boolean;
  } = {},
): Promise<TakeoverStatus> {
  await requireInstanceAdmin();
  if (await migrationInFlight()) throw userError("takeover.migrationRunning");
  if (opts.discardData) return advance("ready");
  if (!runId) throw userError("takeover.migrationMissing");
  const [run] = await getDb()
    .select({
      status: runsTable.status,
      keepSources: runsTable.keepSources,
      sessionId: runsTable.sessionId,
    })
    .from(runsTable)
    .where(eq(runsTable.id, runId));
  if (!run) throw userError("takeover.migrationMissing");
  if (run.status !== "done")
    throw userError("takeover.migrationNotDone", { status: run.status });
  const owed = run.sessionId
    ? (
        await getDb()
          .select({ id: runsTable.id })
          .from(runsTable)
          .where(
            and(
              eq(runsTable.sessionId, run.sessionId),
              inArray(runsTable.status, ["queued", "running"]),
            ),
          )
          .limit(1)
      ).length > 0
    : run.keepSources;
  if (owed && !opts.noOtherTeams) throw userError("takeover.teamsLeft");
  const lost = await takeoverDataLoss();
  if (lost.length > 0 && !opts.acceptDataLoss)
    throw userError("takeover.dataLoss", {
      count: lost.length,
      services: lost.join(", "),
    });
  return advance("ready", { runId });
}

export async function markTakeoverProgress(
  to: "done" | "removing" | "removed" | "failed",
  error?: string,
): Promise<TakeoverStatus> {
  return advance(to, { error });
}

export async function cancelTakeover(
  apiKey?: string,
): Promise<{ restarted: number; left: string[] }> {
  await requireInstanceAdmin();
  const current = await takeoverStatus();
  if (!current) throw userError("takeover.notTakingOver");
  if (
    current.state !== "pending" &&
    current.state !== "ready" &&
    current.state !== "failed"
  )
    throw userError("takeover.portsTaken");
  if (await migrationInFlight()) throw userError("takeover.stopMigrationFirst");

  const outcome = await restartStoppedSources(apiKey);
  await advance("cancelled");
  return outcome;
}

async function restartStoppedSources(
  apiKey?: string,
): Promise<{ restarted: number; left: string[] }> {
  const stopped = await getDb()
    .select({
      runId: targetsTable.runId,
      serviceId: targetsTable.serviceId,
      kind: targetsTable.stoppedKind,
      name: targetsTable.projectName,
      sourceUrl: runsTable.sourceUrl,
      platform: runsTable.platform,
      apiKeyEnc: runsTable.apiKeyEnc,
    })
    .from(targetsTable)
    .innerJoin(runsTable, eq(runsTable.id, targetsTable.runId))
    .where(isNotNull(targetsTable.stoppedAt));

  let restarted = 0;
  const left: string[] = [];
  for (const t of stopped) {
    const key = t.apiKeyEnc
      ? decryptSecretOrThrow(t.apiKeyEnc, "the panel's API token")
      : (apiKey ?? "");
    if (!isMigrationPlatform(t.platform) || !key) {
      left.push(`${t.name}: no API token to sign in with`);
      continue;
    }
    try {
      await sourceClient({
        kind: t.platform,
        baseUrl: t.sourceUrl,
        apiKey: key,
      }).startService(t.kind ?? "application", t.serviceId);
      restarted++;
    } catch (e) {
      left.push(
        `${t.name}: ${e instanceof Error ? e.message : "would not start"}`,
      );
    }
  }
  return { restarted, left };
}

export interface TakeoverPreflight {
  diskFreeBytes: number;
  diskTotalBytes: number;
  // ponytail: a `VolumeSize` RPC would make this a real comparison; it needs an
  // agent release, and the free space is the number that actually goes wrong.
  diskTight: boolean;
  agentReady: boolean;
  agentMessage: string;
}

const DISK_FLOOR_BYTES = 5 * 1024 * 1024 * 1024;
const DISK_FLOOR_RATIO = 0.1;

export async function takeoverPreflight(): Promise<TakeoverPreflight | null> {
  await requireInstanceAdmin();
  const { deploHostServer } =
    await import("./instance-settings/settings-store");
  const host = await deploHostServer();
  if (!host) return null;

  const { checkServerHealth } = await import("./server-health");
  const { fetchHostInfo } = await import("../infra/agent-client/host-ops");

  let agentReady = false;
  let agentMessage = "";
  try {
    const probed = await checkServerHealth(host.id, { force: true });
    agentReady = probed.status === "online";
    agentMessage = probed.statusMessage || "";
  } catch (e) {
    agentMessage = e instanceof Error ? e.message : "the agent did not answer";
  }

  let diskTotalBytes = 0;
  let diskFreeBytes = 0;
  if (agentReady) {
    try {
      const info = await fetchHostInfo(host.id);
      diskTotalBytes = info.diskTotalBytes;
      diskFreeBytes = Math.max(0, info.diskTotalBytes - info.diskUsedBytes);
    } catch {}
  }

  return {
    diskFreeBytes,
    diskTotalBytes,
    diskTight:
      diskTotalBytes > 0 &&
      (diskFreeBytes < DISK_FLOOR_BYTES ||
        diskFreeBytes / diskTotalBytes < DISK_FLOOR_RATIO),
    agentReady,
    agentMessage,
  };
}
