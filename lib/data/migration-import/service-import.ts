import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  migrationRunItems as itemsTable,
  migrationRunTargets as targetsTable,
} from "../../db/schema/control-plane/migration";
import { deploEngineFor } from "../../migration/map/databases";
import type {
  SourceApplication,
  SourceCompose,
  SourceDatabase,
  SourceDbKind,
} from "../../migration/model";
import { blocker } from "../../migration/note";
import type { SourceCredential } from "../../migration/source";
import { markDataCopyFailed } from "../data-copy";
import { importAppService } from "./app-import";
import { importDatabaseService } from "./database-import";
import type { Report } from "./run-report";
import type { SharedIndex } from "./shared-vars-import";
import type { importBackupDestinations } from "./source-backups";
import {
  loadService,
  nameOf,
  nameOfService,
  truncateName,
  type SourceService,
} from "./source-tree";
import type { resolvePlacements, resolveServers } from "./target-servers";

/** What every service of one project's import shares. */
export interface ProjectPass {
  c: SourceCredential;
  runId: string;
  projectName: string;
  projectId: string | null;
  folderId: string | null;
  serverMap: Awaited<ReturnType<typeof resolveServers>>;
  placed: Awaited<ReturnType<typeof resolvePlacements>>;
  hostOfMachine: (sourceServerId: string) => Promise<string | null>;
  targetServerFor: (given: string | undefined) => Promise<string | undefined>;
  dbHosts: Map<string, string>;
  destinations: Awaited<ReturnType<typeof importBackupDestinations>>;
  liveCopy: boolean;
  mayExposePorts: boolean;
  deploPicks: boolean;
}

export async function importService(
  pass: ProjectPass,
  svc: SourceService,
  environmentId: string | null,
  shared: SharedIndex,
  envReport: Report,
): Promise<void> {
  const {
    c,
    runId,
    projectName,
    projectId,
    folderId,
    serverMap,
    placed,
    hostOfMachine,
    targetServerFor,
    dbHosts,
    destinations,
    liveCopy,
    mayExposePorts,
    deploPicks,
  } = pass;
  const isApp = svc.kind === "application" || svc.kind === "compose";
  const targetKind = isApp ? "app" : "database";

  if (!isApp && !deploEngineFor(svc.kind as SourceDbKind)) {
    const unsupportedName = await nameOfService(c, svc);
    await envReport.at(unsupportedName).add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: unsupportedName,
      outcome: "unsupported",
      targetKind,
      message: `Deplo has no ${svc.kind} engine.`,
    });
    return;
  }
  let detail: SourceApplication | SourceCompose | SourceDatabase;
  try {
    detail = await loadService(c, svc);
  } catch (e) {
    await envReport.at(svc.name || svc.id).add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: svc.name || svc.id,
      outcome: "failed",
      targetKind,
      message: e instanceof Error ? e.message : "{panel} would not return it.",
    });
    return;
  }

  const sourceServerId = detail.serverId?.trim() || svc.serverId;

  const fullName = nameOf(detail, svc);
  const name = truncateName(fullName);
  const svcReport = envReport.at(name);
  if (name !== fullName)
    await svcReport.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "manual",
      targetKind,
      message: `Its name is longer than Deplo allows, so it came across as "${name}". Rename it under Settings.`,
    });

  const half = await halfLanded(runId, svc.id);
  try {
    if (isApp) {
      await importAppService(
        c,
        svc,
        detail as SourceApplication & SourceCompose,
        name,
        {
          projectId,
          environmentId,
          folderId,
          serverId:
            placed.get(svc.id)?.serverId ?? serverMap.get(sourceServerId),
          buildServerId: placed.get(svc.id)?.buildServerId ?? null,
          sourceHost: await hostOfMachine(sourceServerId),
          servers: serverMap,
          dbHosts,
          shared,
          destinations,
          liveCopy,
        },
        svcReport,
      );
    } else {
      const placement = placed.get(svc.id);
      const serverId = deploPicks
        ? undefined
        : await targetServerFor(
            placement?.serverId ?? serverMap.get(sourceServerId),
          );
      await importDatabaseService(
        c,
        svc,
        detail as SourceDatabase,
        name,
        {
          serverId,
          projectName,
          environmentId,
          exposedPort: placement?.exposedPort,
          mayExposePorts,
          sourceIsTargetHost:
            serverId != null &&
            (await hostOfMachine(sourceServerId)) === serverId,
          dbHosts,
          destinations,
          liveCopy,
        },
        svcReport,
      );
    }
  } catch (e) {
    await svcReport.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "failed",
      targetKind,
      message: e instanceof Error ? e.message : "Import failed.",
    });
  }
  if (half) {
    await svcReport.notes(
      svc.kind,
      name,
      [
        blocker(
          `Deplo restarted while it was bringing ${name} over, so some of its settings may be missing: storage, domains, cron jobs. Delete it and import it again, or check each of them before deploying.`,
        ),
      ],
      half,
      svc.id,
    );
    if (half.kind === "app")
      await markDataCopyFailed(
        half,
        `Deplo restarted while it was bringing ${name} over, so its storage may be missing`,
      );
  }
  await getDb()
    .update(targetsTable)
    .set({ state: "done" })
    .where(
      and(eq(targetsTable.runId, runId), eq(targetsTable.serviceId, svc.id)),
    );
}

// What an earlier pass of this run made of the service without reaching its end.
async function halfLanded(
  runId: string,
  serviceId: string,
): Promise<{ kind: "app" | "database"; id: string } | null> {
  const [row] = await getDb()
    .select({ kind: itemsTable.targetKind, id: itemsTable.targetId })
    .from(itemsTable)
    .innerJoin(
      targetsTable,
      and(
        eq(targetsTable.runId, itemsTable.runId),
        eq(targetsTable.serviceId, itemsTable.sourceId),
      ),
    )
    .where(
      and(
        eq(itemsTable.runId, runId),
        eq(itemsTable.sourceId, serviceId),
        eq(itemsTable.outcome, "created"),
        inArray(itemsTable.targetKind, ["app", "database"]),
        eq(targetsTable.state, "pending"),
      ),
    )
    .limit(1);
  return row?.id ? { kind: row.kind as "app" | "database", id: row.id } : null;
}
