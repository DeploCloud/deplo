import "server-only";

import { blocker, type Note } from "../../migration/note";
import { sourceClient, type SourceCredential } from "../../migration/source";
import type { SourceEnvironment, SourceProject } from "../../migration/model";
import type { Report } from "./run-report";
import { importSharedVars, type SharedIndex } from "./shared-vars-import";
import { reason, reportText } from "../../migration/report-text";

interface LevelPass {
  c: SourceCredential;
  teamId: string;
  created: Set<string>;
  shared: SharedIndex;
  report: Report;
}

/** The variables shared by the team, the project and each machine its services run on. */
export async function importSharedLevels(
  source: SourceProject,
  machinesUsed: Set<string>,
  {
    c,
    teamId,
    projectId,
    created,
    shared,
    report,
  }: LevelPass & { projectId: string | null },
): Promise<void> {
  try {
    const team = await sourceClient(c).teamSharedEnv();
    await importSharedVars(
      team,
      {
        secretKeys: team?.secretEnvKeys,
        teamId,
        label: reportText("label.team"),
        level: "team",
        created,
        environmentIds: [],
        projectIds: [],
        teamWide: true,
        scopeNote: reportText("shared.offered", { scope: "team" }),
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
        created,
        environmentIds: [],
        projectIds: [projectId],
        scopeNote: reportText("shared.offered", { scope: "project" }),
        report,
      },
      shared,
    );
  for (const sourceServerId of machinesUsed) {
    try {
      const machine = await sourceClient(c).serverSharedEnv(sourceServerId);
      await importSharedVars(
        machine,
        {
          secretKeys: machine?.secretEnvKeys,
          teamId,
          label: reportText("label.server", { name: source.name }),
          level: "server",
          created,
          environmentIds: [],
          projectIds: projectId ? [projectId] : [],
          scopeNote: reportText("shared.fromServer"),
          report,
        },
        shared,
      );
    } catch (e) {
      await levelRefused(report, "server", sourceServerId, e);
    }
  }
}

export async function importEnvironmentLevel(
  source: SourceProject,
  env: SourceEnvironment,
  environmentId: string,
  { c, teamId, created, shared, report }: LevelPass,
): Promise<void> {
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
      created,
      environmentIds: [environmentId],
      projectIds: [],
      scopeNote: reportText("shared.offered", {
        scope: "environment",
        name: env.name,
      }),
      report,
    },
    shared,
  );
}

export async function noteLevel(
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
  await report.notes(
    "shared-var",
    level === "team" ? reportText("label.team") : name || "Server",
    [
      blocker(
        reportText("shared.unread", {
          level,
          name: name || "{panel}",
          error: reason(e),
        }),
      ),
    ],
    { kind: "shared-var" },
  );
}
