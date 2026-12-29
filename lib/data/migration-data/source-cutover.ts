import "server-only";

import { and, eq, isNotNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { migrationRunTargets as targetsTable } from "../../db/schema/control-plane/migration";
import { nowIso } from "../../ids";
import { requireActiveTeamId } from "../../membership";
import type { Locale } from "../../i18n/locales";
import {
  translateError,
  userError,
  type ErrorKey,
  type ErrorParams,
} from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";

import { sourceClient } from "../../migration/source";
import type {
  SourceCredential,
  SourceDataExport,
} from "../../migration/source";

import { sourceAgentReachable } from "../servers/agent-reach";
import { listServersForTeam } from "../servers/roster";
import {
  migrationMachines,
  machinesHolding,
} from "../migration-import/source-machines";
import { servicesOf } from "../migration-import/source-tree";

/**
 * Which of `names` that host actually HAS. `null` when it could not be asked -
 * an agent too old answers that way too, and refusing a copy over a question
 * nobody could answer is the worse mistake.
 *
 * ponytail: `volumeUsage` SIZES each volume (a `du`) to answer a yes/no. A
 * dedicated exists-RPC if this ever runs anywhere hot.
 */
export async function volumesOnHost(
  serverId: string,
  names: string[],
): Promise<Set<string> | null> {
  if (names.length === 0) return new Set();
  try {
    const conn = await connectAgent(serverId);
    try {
      return new Set((await conn.volumeUsage(names)).keys());
    } finally {
      conn.close();
    }
  } catch {
    return null;
  }
}

export async function recordSourceStopped(
  runId: string,
  serviceId: string,
  kind: string,
): Promise<void> {
  await getDb()
    .update(targetsTable)
    .set({ stoppedKind: kind, stoppedAt: nowIso() })
    .where(
      and(eq(targetsTable.runId, runId), eq(targetsTable.serviceId, serviceId)),
    );
}

export async function forgetSourceStopped(
  runId: string,
  serviceId: string,
): Promise<void> {
  await getDb()
    .update(targetsTable)
    .set({ stoppedAt: null, stoppedKind: null })
    .where(
      and(eq(targetsTable.runId, runId), eq(targetsTable.serviceId, serviceId)),
    );
}

export async function sourceStoppedByRun(
  runId: string,
  serviceId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ id: targetsTable.id })
    .from(targetsTable)
    .where(
      and(
        eq(targetsTable.runId, runId),
        eq(targetsTable.serviceId, serviceId),
        isNotNull(targetsTable.stoppedAt),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function assertMigrationMachinesReady(
  c: SourceCredential,
  serviceIds: Iterable<string>,
): Promise<void> {
  const panelData = sourceClient(c).dataExport;
  if (panelData) return assertPanelServesData(c, panelData, serviceIds);
  const teamId = await requireActiveTeamId();
  const machines = await migrationMachines(
    c,
    teamId,
    await machinesHolding(c, serviceIds),
  );
  const notReady: { key: ErrorKey; name: ErrorParams[string] }[] = [];
  for (const m of machines) {
    const name =
      m.name ||
      m.ipAddress ||
      ((l: Locale) => translateError(l, "migrations.machine.panelHost"));
    if (!m.deploServerId)
      notReady.push({ key: "migrations.machine.noAgent", name });
    else if (!(await sourceAgentReachable(m.deploServerId)))
      notReady.push({ key: "migrations.machine.silent", name });
  }
  if (notReady.length > 0)
    throw userError("migrations.machine.notReady", {
      machines: (l) =>
        notReady
          .map((r) => translateError(l, r.key, { name: r.name }))
          .join(", "),
    });
}

async function assertPanelServesData(
  c: SourceCredential,
  panelData: SourceDataExport,
  serviceIds: Iterable<string>,
): Promise<void> {
  const wanted = new Set(serviceIds);
  const silent: string[] = [];
  for (const p of await sourceClient(c).listProjects())
    for (const env of p.environments ?? [])
      for (const svc of servicesOf(env)) {
        if (!wanted.has(svc.id)) continue;
        const answer = await panelData.check(svc, []).catch(() => null);
        if (!answer?.reachable) silent.push(svc.name || svc.id);
      }
  if (silent.length > 0)
    throw userError("migrations.machine.panelCantReach", {
      panel: sourceClient(c).displayName,
      services: silent.join(", "),
      count: silent.length,
    });
}

// `keep`: a service whose data did come across stays stopped there.
export async function restartSourcesStoppedByRun(
  runId: string,
  c: SourceCredential,
  keep: (serviceId: string) => boolean = () => false,
): Promise<{ restarted: number; left: string[] }> {
  const stopped = await getDb()
    .select({
      serviceId: targetsTable.serviceId,
      kind: targetsTable.stoppedKind,
      name: targetsTable.projectName,
    })
    .from(targetsTable)
    .where(
      and(eq(targetsTable.runId, runId), isNotNull(targetsTable.stoppedAt)),
    );
  let restarted = 0;
  const left: string[] = [];
  for (const t of stopped) {
    if (keep(t.serviceId)) continue;
    try {
      await sourceClient(c).startService(t.kind ?? "application", t.serviceId);
      await forgetSourceStopped(runId, t.serviceId);
      restarted++;
    } catch (e) {
      left.push(
        `${t.name}: ${e instanceof Error ? e.message : "would not start"}`,
      );
    }
  }
  return { restarted, left };
}

export async function resolveSourceServer(
  c: SourceCredential,
  teamId: string,
  platformServerId: string,
): Promise<string> {
  const machine = (await migrationMachines(c, teamId)).find(
    (m) => m.sourceId === platformServerId,
  );
  if (!machine)
    throw userError("migrations.machine.gone", {
      panel: sourceClient(c).displayName,
    });
  if (!machine.deploServerId) throw userError("migrations.machine.noAgentHost");
  const usable = (await listServersForTeam(teamId)).some(
    (s) => s.id === machine.deploServerId && !s.storageOnly,
  );
  if (!usable) throw userError("migrations.serverNotInTeam");
  return machine.deploServerId;
}
