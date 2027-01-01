import type { EnvironmentKind } from "../../../types/team";
import type {
  SourceApplication,
  SourceDatabase,
  SourceEnvironment,
  SourceProject,
} from "../../model";
import type { DeploExport } from "../export-shape";
import { sourceApplication } from "./applications";
import { dbKindOf, sourceDatabase } from "./databases";
import { environmentShared, projectShared } from "./env";
import {
  folderChain,
  folderPath,
  type Placement,
  placementOf,
} from "./placement";
import { reportText } from "../../report-text";

export function sourceTree(x: DeploExport): SourceProject[] {
  const projects = new Map<string, SourceProject>();
  const envs = new Map<string, SourceEnvironment>();
  const projectOf = (at: Placement): SourceEnvironment => {
    let project = projects.get(at.projectId);
    if (!project) {
      const real = x.projects.find((p) => p.id === at.projectId);
      const folder = at.projectId.startsWith("folder:")
        ? at.projectId.slice("folder:".length)
        : null;
      const shared = real ? projectShared(x, real.id) : null;
      project = {
        projectId: at.projectId,
        name: real?.name ?? (folder ? folderPath(x, folder) : x.team.name),
        ...(real && real.color !== undefined ? { color: real.color } : {}),
        ...(real
          ? {}
          : {
              landing: folder
                ? { kind: "folder" as const, folders: folderChain(x, folder) }
                : { kind: "top" as const },
            }),
        envEntries: shared?.envEntries ?? null,
        secretEnvKeys: shared?.secretEnvKeys ?? null,
        platformNotes: [],
        environments: [],
      };
      projects.set(at.projectId, project);
    }
    let env = envs.get(at.environmentId);
    if (!env) {
      const real = x.projects
        .find((p) => p.id === at.projectId)
        ?.environments.find((e) => e.id === at.environmentId);
      const shared = environmentShared(x, at);
      env = {
        environmentId: at.environmentId,
        name: real?.name ?? "production",
        isDefault: real?.isDefault ?? true,
        ...(real?.kind !== undefined ? { kind: kindOf(real.kind) } : {}),
        ...(real?.gitBranch !== undefined ? { gitBranch: real.gitBranch } : {}),
        envEntries: shared?.envEntries ?? [],
        secretEnvKeys: shared?.secretEnvKeys ?? null,
        applications: [],
        compose: [],
      };
      envs.set(at.environmentId, env);
      project.environments!.push(env);
    }
    return env;
  };

  for (const p of x.projects)
    for (const e of p.environments)
      projectOf({ projectId: p.id, environmentId: e.id });
  for (const a of x.apps) {
    const env = projectOf(placementOf(x, a));
    const row = sourceApplication(x, a);
    if ("composeId" in row) env.compose!.push(row);
    else env.applications!.push(row as SourceApplication);
  }
  for (const d of x.databases) {
    const env = projectOf(placementOf(x, d));
    const kind = dbKindOf(d);
    ((env[kind] ??= []) as SourceDatabase[]).push(sourceDatabase(x, d));
  }
  const tree = [...projects.values()];
  if (tree[0] && x.projects.some((p) => p.color === undefined))
    tree[0].platformNotes = [
      ...(tree[0].platformNotes ?? []),
      reportText("old.projectDetails"),
    ];
  if (x.withheld > 0 && tree[0])
    tree[0].platformNotes = [
      ...(tree[0].platformNotes ?? []),
      reportText("withheldApps", { count: x.withheld }),
    ];
  return tree;
}

const KINDS: EnvironmentKind[] = [
  "development",
  "preview",
  "production",
  "custom",
];

function kindOf(kind: string): EnvironmentKind {
  return KINDS.find((k) => k === kind) ?? "custom";
}
