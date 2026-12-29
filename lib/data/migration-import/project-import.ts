import "server-only";

import { blocker, type Note } from "../../migration/note";
import { errorMessage } from "../../utils";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  migrationRunDbHosts as dbHostsTable,
  migrationRunItems as itemsTable,
  migrationRuns as runsTable,
  migrationRunTargets as targetsTable,
} from "../../db/schema/control-plane/migration";
import { getCurrentUser } from "../../auth/current-user";
import { canExposePorts } from "../../membership";
import { sourceClient } from "../../migration/source";
import type { SourceDbKind } from "../../migration/model";
import type {
  SourceApplication,
  SourceCompose,
  SourceDatabase,
  SourceEnvironment,
} from "../../migration/model";
import { deploEngineFor } from "../../migration/map/databases";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { recordActivity } from "../activity";
import { markDataCopyFailed } from "../data-copy";
import { runAsMigration } from "../migration-guard";
import { assertImportGate, credentialFor, type ConnectInput } from "./gates";
import {
  Report,
  countOutcomes,
  ownRun,
  refreshCounts,
  type ImportItemDTO,
} from "./run-report";
import {
  loadService,
  nameOf,
  nameOfService,
  servicesOf,
  truncateName,
} from "./source-tree";
import { migrationMachines } from "./source-machines";
import { capsServerChoice } from "../team-lifecycle/ceiling";
import {
  resolvePlacements,
  resolveServers,
  type ServerChoice,
  type ServicePlacement,
} from "./target-servers";
import { importSharedVars, type SharedIndex } from "./shared-vars-import";
import { importRegistries } from "./registry-import";
import { importBackupDestinations } from "./source-backups";
import { importAppService } from "./app-import";
import { importDatabaseService } from "./database-import";
import { isLiveCopy } from "./live-copy-schedules";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import {
  ensureEnvironment,
  ensureProject,
  finishEnvironments,
  landOutsideProjects,
} from "./project-landing";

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

  // Every run from this panel counts: an app brought over later still names a database an earlier one moved.
  const dbHosts = new Map(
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
          and(eq(runsTable.teamId, teamId), eq(runsTable.sourceUrl, c.baseUrl)),
        )
        .orderBy(asc(runsTable.seq))
    ).map((h) => [h.from, h.to]),
  );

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

  const wanted = input.serviceIds ? new Set(input.serviceIds) : null;
  const picked = (env: SourceEnvironment) =>
    servicesOf(env).filter((s) => !wanted || wanted.has(s.id));

  const shared: SharedIndex = new Map();
  const createdVars = new Set<string>();
  await noteLevel(report, source.platformNotes);
  try {
    const team = await sourceClient(c).teamSharedEnv();
    await importSharedVars(
      team,
      {
        secretKeys: team?.secretEnvKeys,
        teamId,
        label: "Team",
        level: "team",
        created: createdVars,
        environmentIds: [],
        projectIds: [],
        teamWide: true,
        scopeNote: "Offered to your whole team.",
        report,
      },
      shared,
    );
  } catch (e) {
    await levelRefused(report, "team", "", e);
  }
  if (projectId)
    await importSharedVars(
      source,
      {
        secretKeys: source.secretEnvKeys,
        teamId,
        label: source.name,
        level: "project",
        created: createdVars,
        environmentIds: [],
        projectIds: [projectId],
        scopeNote: "Offered to this project.",
        report,
      },
      shared,
    );
  for (const sourceServerId of new Set(
    (projectId ? (source.environments ?? []) : []).flatMap((env) =>
      picked(env).map((s) => s.serverId ?? ""),
    ),
  )) {
    try {
      const machine = await sourceClient(c).serverSharedEnv(sourceServerId);
      await importSharedVars(
        machine,
        {
          secretKeys: machine?.secretEnvKeys,
          teamId,
          label: `${source.name} (server)`,
          level: "server",
          created: createdVars,
          environmentIds: [],
          projectIds: projectId ? [projectId] : [],
          scopeNote:
            "{panel} shared this across everything on one machine. Deplo has no server scope, so it is offered to this project instead.",
          report,
        },
        shared,
      );
    } catch (e) {
      await levelRefused(report, "server", sourceServerId, e);
    }
  }

  for (const env of source.environments ?? []) {
    const chosen = servicesOf(env)
      .filter((s) => !wanted || wanted.has(s.id))
      .sort(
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
          message: `${svc.name || svc.id} did not come across: its environment ${env.name} could not be created. Create it in the project, then run the migration again.`,
        });
      continue;
    }
    await noteLevel(envReport, env.platformNotes);

    // Each environment sees its own variables, never a sibling's of the same name.
    const envShared: SharedIndex = new Map(shared);
    if (environmentId) {
      const envLevel =
        env.env != null || env.envEntries != null
          ? env
          : await sourceClient(c).getEnvironment(env.environmentId);
      await importSharedVars(
        envLevel,
        {
          secretKeys: envLevel?.secretEnvKeys,
          teamId,
          label: `${source.name} / ${env.name}`,
          level: "environment",
          created: createdVars,
          environmentIds: [environmentId],
          projectIds: [],
          scopeNote: `Offered to ${env.name}.`,
          report: envReport,
        },
        envShared,
      );
    }

    const appIds: string[] = [];

    for (const svc of chosen) {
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
        continue;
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
          message:
            e instanceof Error ? e.message : "{panel} would not return it.",
        });
        continue;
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

      const half = await halfLanded(input.runId, svc.id);
      try {
        if (isApp) {
          const appId = await importAppService(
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
              shared: envShared,
              destinations,
              liveCopy,
            },
            svcReport,
          );
          if (appId) appIds.push(appId);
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
              projectName: source.name,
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
          and(
            eq(targetsTable.runId, input.runId),
            eq(targetsTable.serviceId, svc.id),
          ),
        );
    }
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

async function noteLevel(
  report: Report,
  notes: Note[] | null | undefined,
): Promise<void> {
  await report.notes("shared-var", "Shared variables", notes ?? [], {
    kind: "shared-var",
  });
}

async function levelRefused(
  report: Report,
  level: "team" | "server",
  name: string,
  e: unknown,
): Promise<void> {
  const why = errorMessage(e, "it refused the request");
  await report.notes(
    "shared-var",
    level === "team" ? "Team" : name || "Server",
    [
      blocker(
        `{panel} would not answer for the ${level} shared variables (${why}). None of them came across - copy them in under Variables.`,
      ),
    ],
    { kind: "shared-var" },
  );
}
