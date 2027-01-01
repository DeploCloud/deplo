import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  migrationRunDbHosts as dbHostsTable,
  migrationRuns as runsTable,
} from "../../db/schema/control-plane/migration";
import { getCurrentUser } from "../../auth/current-user";
import { canExposePorts } from "../../membership";
import { sourceClient } from "../../migration/source";
import type { SourceEnvironment } from "../../migration/model";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { recordActivity } from "../activity";
import { runAsMigration } from "../migration-guard";
import { assertImportGate, credentialFor, type ConnectInput } from "./gates";
import {
  Report,
  countOutcomes,
  ownRun,
  refreshCounts,
  type ImportItemDTO,
} from "./run-report";
import { servicesOf } from "./source-tree";
import { migrationMachines } from "./source-machines";
import { capsServerChoice } from "../team-lifecycle/ceiling";
import {
  resolvePlacements,
  resolveServers,
  type ServerChoice,
  type ServicePlacement,
} from "./target-servers";
import { type SharedIndex } from "./shared-vars-import";
import { importRegistries } from "./registry-import";
import { importBackupDestinations } from "./source-backups";
import { isLiveCopy } from "./live-copy-schedules";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import {
  ensureEnvironment,
  ensureProject,
  finishEnvironments,
  landOutsideProjects,
} from "./project-landing";
import { type ProjectPass, importService } from "./service-import";
import {
  noteLevel,
  importSharedLevels,
  importEnvironmentLevel,
} from "./shared-levels";
import { reportText } from "../../migration/report-text";

export interface ImportProjectResult {
  projectName: string;
  created: number;
  skipped: number;
  failed: number;
  manual: number;
  blocking: number;
  items: ImportItemDTO[];
}

export interface ImportProjectInput extends ConnectInput {
  runId: string;
  projectId: string;
  servers?: ServerChoice[];
  serviceIds?: string[];
  placements?: ServicePlacement[];
}

export async function importMigrationProject(
  input: ImportProjectInput,
): Promise<ImportProjectResult> {
  return runAsMigration(() => runImportMigrationProject(input));
}

async function runImportMigrationProject(
  input: ImportProjectInput,
): Promise<ImportProjectResult> {
  const { teamId } = await assertImportGate();
  const c = await credentialFor(input);
  if (!(await ownRun(input.runId, teamId)))
    throw userError("migrations.runNotInTeam");

  const projects = await sourceClient(c).listProjects();
  const source = projects.find((p) => p.projectId === input.projectId);
  if (!source) throw userError("migrations.projectGone");

  const report = new Report(input.runId, sourceClient(c).displayName).at(
    source.name,
  );
  const serverMap = await resolveServers(
    teamId,
    input.servers ?? [],
    report,
    source.name,
  );
  const placed = await resolvePlacements(
    teamId,
    input.placements ?? [],
    report,
    source.name,
  );

  const mayExposePorts = await canExposePorts();
  const deploPicks = await capsServerChoice(teamId);
  const liveCopy = await isLiveCopy(report.id);

  let machineHosts: Map<string, string | null> | null = null;
  const hostOfMachine = async (sourceServerId: string) => {
    if (!machineHosts)
      machineHosts = new Map(
        (await migrationMachines(c, teamId)).map((m) => [
          m.sourceId,
          m.deploServerId,
        ]),
      );
    return machineHosts.get(sourceServerId) ?? null;
  };

  let soleServer: string | null | undefined;
  const targetServerFor = async (given: string | undefined) => {
    if (given) return given;
    if (soleServer === undefined) {
      const usable = (await listServersForTeam(teamId)).filter(
        canHostWorkloads,
      );
      soleServer = usable.length === 1 ? usable[0].id : null;
    }
    return soleServer ?? undefined;
  };

  const dbHosts = await movedDatabaseHosts(teamId, c.baseUrl);

  const place = source.landing
    ? await landOutsideProjects(source.landing, report)
    : await ensureProject(source, report);
  if (!place)
    return {
      projectName: source.name,
      ...countOutcomes(report.items),
      items: report.items,
    };
  const landing = "projectId" in place ? place : null;
  const projectId = landing?.projectId ?? null;
  const folderId = "folderId" in place ? place.folderId : null;

  const destinations = await importBackupDestinations(c, report, (id) =>
    targetServerFor(serverMap.get(id)),
  );
  await importRegistries(c, report);

  const pass: ProjectPass = {
    c,
    runId: input.runId,
    projectName: source.name,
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
  };

  const wanted = input.serviceIds ? new Set(input.serviceIds) : null;
  const picked = (env: SourceEnvironment) =>
    servicesOf(env).filter((s) => !wanted || wanted.has(s.id));

  const shared: SharedIndex = new Map();
  const createdVars = new Set<string>();
  const machinesUsed = new Set(
    (projectId ? (source.environments ?? []) : []).flatMap((env) =>
      picked(env).map((s) => s.serverId ?? ""),
    ),
  );
  await noteLevel(report, source.platformNotes);
  await importSharedLevels(source, machinesUsed, {
    c,
    teamId,
    projectId,
    created: createdVars,
    shared,
    report,
  });

  for (const env of source.environments ?? []) {
    const chosen = picked(env).sort(
      (a, b) =>
        Number(a.kind === "application" || a.kind === "compose") -
        Number(b.kind === "application" || b.kind === "compose"),
    );
    // An environment empty on the source still comes across; one whose services were all left out does not.
    if (chosen.length === 0 && servicesOf(env).length > 0) continue;

    // Outside a project there is no environment: the group's one only holds it together for the wizard.
    const envReport = landing ? report.at(env.name) : report;
    const environmentId = landing
      ? await ensureEnvironment(landing, env, envReport)
      : null;
    if (landing && !environmentId) {
      for (const svc of chosen)
        await envReport.at(svc.name || svc.id).add({
          sourceKind: svc.kind,
          sourceId: svc.id,
          sourceName: svc.name || svc.id,
          outcome: "failed",
          targetKind:
            svc.kind === "application" || svc.kind === "compose"
              ? "app"
              : "database",
          message: reportText("project.noEnvironment", {
            name: svc.name || svc.id,
            environment: env.name,
          }),
        });
      continue;
    }
    await noteLevel(envReport, env.platformNotes);

    // Each environment sees its own variables, never a sibling's of the same name.
    const envShared: SharedIndex = new Map(shared);
    if (environmentId)
      await importEnvironmentLevel(source, env, environmentId, {
        c,
        teamId,
        created: createdVars,
        shared: envShared,
        report: envReport,
      });

    for (const svc of chosen)
      await importService(pass, svc, environmentId, envShared, envReport);
  }

  if (landing) await finishEnvironments(landing, source.environments ?? []);
  await refreshCounts(input.runId, teamId);
  await recordActivity(
    "project",
    activityText("migrations.imported", {
      name: source.name,
      panel: sourceClient(c).displayName,
    }),
    (await getCurrentUser())?.name ?? "someone",
    null,
    teamId,
  );

  return {
    projectName: source.name,
    ...countOutcomes(report.items),
    items: report.items,
  };
}

// Every run from this panel counts: an app brought over later still names a database an earlier one moved.
async function movedDatabaseHosts(
  teamId: string,
  baseUrl: string,
): Promise<Map<string, string>> {
  return new Map(
    (
      await getDb()
        .select({ from: dbHostsTable.sourceHost, to: dbHostsTable.targetHost })
        .from(dbHostsTable)
        .innerJoin(runsTable, eq(runsTable.id, dbHostsTable.runId))
        .innerJoin(
          databasesTable,
          and(
            eq(databasesTable.host, dbHostsTable.targetHost),
            eq(databasesTable.teamId, runsTable.teamId),
          ),
        )
        .where(
          and(eq(runsTable.teamId, teamId), eq(runsTable.sourceUrl, baseUrl)),
        )
        .orderBy(asc(runsTable.seq))
    ).map((h) => [h.from, h.to]),
  );
}
