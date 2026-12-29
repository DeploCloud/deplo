import "server-only";

import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  migrationRunItems as itemsTable,
  migrationRunServers as runServersTable,
  migrationRunTargets as targetsTable,
} from "../../db/schema/control-plane/migration";
import { importMigrationProject } from "../migration-import/project-import";
import { appendRunItem } from "../migration-import/run-report";
import type { ServicePlacement } from "../migration-import/target-servers";
import { probeServerHealth } from "../servers/health";
import { listServersForTeam } from "../servers/roster";
import { beat, setProgress } from "./heartbeat";
import type { RunCredential, RunRow } from "./runner-state";
import { panelNameFor } from "./runner-state";
import { stopped } from "./stop";

async function assertMachinesAnswer(row: RunRow): Promise<void> {
  const ids = new Set(
    (
      await getDb()
        .select({ to: runServersTable.toId })
        .from(runServersTable)
        .where(eq(runServersTable.runId, row.id))
    ).map((r) => r.to),
  );
  if (ids.size === 0) return;
  const known = new Map(
    (await listServersForTeam(row.teamId)).map((s) => [s.id, s.name]),
  );
  for (const id of ids) {
    if (!known.has(id))
      throw new Error(
        "A machine this run was given is no longer this team's. Nothing was created.",
      );
    const server = await probeServerHealth(id, { force: true });
    if (server.status !== "online")
      throw new Error(
        `${known.get(id) ?? "A machine"} is not answering: ${
          server.statusMessage || "no answer"
        }. Nothing was created.`,
      );
  }
}

interface ProjectGroup {
  projectId: string;
  projectName: string;
  rowIds: string[];
  serviceIds: string[];
  placements: ServicePlacement[];
}

async function pendingGroups(runId: string): Promise<ProjectGroup[]> {
  const rows = await getDb()
    .select()
    .from(targetsTable)
    .where(
      and(eq(targetsTable.runId, runId), eq(targetsTable.state, "pending")),
    )
    .orderBy(asc(targetsTable.seq));
  const byProject = new Map<string, ProjectGroup>();
  for (const r of rows) {
    let g = byProject.get(r.projectId);
    if (!g) {
      g = {
        projectId: r.projectId,
        projectName: r.projectName,
        rowIds: [],
        serviceIds: [],
        placements: [],
      };
      byProject.set(r.projectId, g);
    }
    g.rowIds.push(r.id);
    // A row with no service picks the project itself: it comes across even when empty.
    if (!r.serviceId) continue;
    g.serviceIds.push(r.serviceId);
    if (r.serverId)
      g.placements.push({
        serviceId: r.serviceId,
        serverId: r.serverId,
        buildServerId: r.buildServerId,
        ...(r.exposedPortSet ? { exposedPort: r.exposedPort } : {}),
      });
  }
  return [...byProject.values()];
}

async function markTargets(ids: string[], state: string): Promise<void> {
  if (ids.length === 0) return;
  await getDb()
    .update(targetsTable)
    .set({ state })
    .where(sql`${targetsTable.id} in ${ids}`);
}

export async function runConfigPhase(
  row: RunRow,
  c: RunCredential,
): Promise<void> {
  await assertMachinesAnswer(row);

  const servers = (
    await getDb()
      .select()
      .from(runServersTable)
      .where(eq(runServersTable.runId, row.id))
  ).map((r) => ({ from: r.fromId, to: r.toId }));

  let inARow = 0;
  const pending = await pendingGroups(row.id);
  let done = row.totalSteps - pending.reduce((n, g) => n + g.rowIds.length, 0);

  await appendRunItem(row.id, panelNameFor(row), {
    path: "{panel}",
    sourceKind: "organization",
    sourceName: row.orgName || "{panel}",
    outcome: "skipped",
    message:
      "An API key belongs to one organization, so this import covers that one only. Anything under another organization on {panel} needs a second import with a key from it.",
  });

  for (const g of pending) {
    if (await stopped(row.id)) return;
    await beat(row.id);
    await setProgress(row.id, { stepLabel: g.projectName });
    try {
      await importMigrationProject({
        url: c.url,
        apiKey: c.apiKey,
        kind: c.kind,
        runId: row.id,
        projectId: g.projectId,
        servers,
        serviceIds: g.serviceIds,
        placements: g.placements,
      });
      await markTargets(g.rowIds, "done");
      inARow = 0;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      await markTargets(g.rowIds, "failed");
      await appendRunItem(row.id, panelNameFor(row), {
        path: g.projectName,
        sourceKind: "project",
        sourceName: g.projectName,
        outcome: "failed",
        message: why,
      });
      if (++inARow >= 2)
        throw new Error(
          `Two projects in a row failed the same way, so Deplo stopped. Last error: ${why}`,
        );
    }
    done += g.rowIds.length;
    await setProgress(row.id, { doneSteps: done });
  }

  if (await stopped(row.id)) return;

  // Read off the items: a pass cut after its last service left the run's own counts unwritten.
  const [landed] = await getDb()
    .select({ id: itemsTable.id })
    .from(itemsTable)
    .where(
      and(
        eq(itemsTable.runId, row.id),
        inArray(itemsTable.outcome, ["created", "skipped"]),
        isNotNull(itemsTable.targetId),
      ),
    )
    .limit(1);
  if (!landed)
    throw new Error(
      "Nothing came across, so Deplo stopped before touching any data. The report says what refused.",
    );

  if (await stopped(row.id)) return;
  await setProgress(row.id, {
    phase: "data",
    doneSteps: 0,
    stepLabel: "Reading the volumes",
  });
}
