import "server-only";

import { errorMessage } from "../../utils";
import type {
  SourceEnvironment,
  SourceLanding,
  SourceProject,
} from "../../migration/model";
import {
  createEnvironment,
  deleteEnvironment,
  listEnvironmentsForProject,
  renameEnvironment,
  setDefaultEnvironment,
  setEnvironmentBranch,
} from "../environments";
import { createFolder, listFolders } from "../folders";
import { createProject } from "../projects/lifecycle";
import type { Environment } from "../../types/team";
import { listProjects } from "../projects/read";
import { Report } from "./run-report";
import { folderNamed } from "./source-tree";

// A project this run created is shaped like the source's; one already here is left as it is.
interface ProjectLanding {
  projectId: string;
  fresh: boolean;
  seeded: Environment[];
  landed: Map<string, string>;
}

export async function ensureProject(
  source: SourceProject,
  report: Report,
): Promise<ProjectLanding | null> {
  const key = source.name.trim().toLowerCase();
  for (const p of await listProjects())
    if (p.name.trim().toLowerCase() === key) {
      await report.add({
        sourceKind: "project",
        sourceId: source.projectId,
        sourceName: source.name,
        outcome: "skipped",
        targetKind: "project",
        targetId: p.id,
        message: "A project with this name is already here.",
      });
      return { projectId: p.id, fresh: false, seeded: [], landed: new Map() };
    }
  try {
    const created = await createProject(source.name, source.color ?? null);
    await report.add({
      sourceKind: "project",
      sourceId: source.projectId,
      sourceName: source.name,
      outcome: "created",
      targetKind: "project",
      targetId: created.id,
    });
    return {
      projectId: created.id,
      fresh: true,
      seeded: await listEnvironmentsForProject(created.id),
      landed: new Map(),
    };
  } catch (e) {
    await report.add({
      sourceKind: "project",
      sourceId: source.projectId,
      sourceName: source.name,
      outcome: "failed",
      targetKind: "project",
      message: e instanceof Error ? e.message : "Could not create the project.",
    });
    return null;
  }
}

interface OutsideLanding {
  folderId: string | null;
}

// A folder chain is matched by name under the same parent, so a second run reuses what the first made.
export async function landOutsideProjects(
  landing: SourceLanding,
  report: Report,
): Promise<OutsideLanding | null> {
  if (landing.kind === "top") return { folderId: null };
  let parentId: string | null = null;
  for (const f of landing.folders) {
    const here: { id: string } | undefined = folderNamed(
      await listFolders(),
      parentId,
      f.name,
    );
    if (here) {
      await report.add({
        sourceKind: "folder",
        sourceId: f.sourceId,
        sourceName: f.name,
        outcome: "skipped",
        targetKind: "folder",
        targetId: here.id,
        message: "A folder with this name is already here.",
      });
      parentId = here.id;
      continue;
    }
    try {
      const created = await createFolder(f.name, f.color, parentId);
      await report.add({
        sourceKind: "folder",
        sourceId: f.sourceId,
        sourceName: f.name,
        outcome: "created",
        targetKind: "folder",
        targetId: created.id,
      });
      parentId = created.id;
    } catch (e) {
      await report.add({
        sourceKind: "folder",
        sourceId: f.sourceId,
        sourceName: f.name,
        outcome: "failed",
        targetKind: "folder",
        message: `The ${f.name} folder could not be created (${errorMessage(
          e,
          "Deplo refused it",
        )}), so nothing in it came across. Create it, then run the migration again.`,
      });
      return null;
    }
  }
  return { folderId: parentId };
}

export async function ensureEnvironment(
  landing: ProjectLanding,
  env: SourceEnvironment,
  report: Report,
): Promise<string | null> {
  const id = await landEnvironment(landing, env, report);
  if (id) landing.landed.set(env.environmentId, id);
  return id;
}

async function landEnvironment(
  { projectId, fresh, seeded, landed }: ProjectLanding,
  env: SourceEnvironment,
  report: Report,
): Promise<string | null> {
  const key = env.name.trim().toLowerCase();
  const existing = await listEnvironmentsForProject(projectId);
  const taken = new Set(landed.values());
  const same = existing.find(
    (e) => !taken.has(e.id) && e.name.trim().toLowerCase() === key,
  );
  // The source's own production may be named differently: it takes over the one Deplo just made.
  const stand =
    !same && fresh && env.kind && env.kind !== "custom"
      ? seeded.find(
          (s) =>
            s.kind === env.kind &&
            !taken.has(s.id) &&
            existing.some((e) => e.id === s.id),
        )
      : undefined;
  try {
    if (same) {
      if (fresh && env.gitBranch && same.gitBranch !== env.gitBranch)
        await setEnvironmentBranch(same.id, env.gitBranch);
      await report.add({
        sourceKind: "environment",
        sourceId: env.environmentId,
        sourceName: env.name,
        outcome: "skipped",
        targetKind: "environment",
        targetId: same.id,
        message: "This environment already exists in the project.",
      });
      return same.id;
    }
    if (stand) {
      await renameEnvironment(stand.id, env.name);
      if (env.gitBranch) await setEnvironmentBranch(stand.id, env.gitBranch);
    }
    const id =
      stand?.id ??
      (
        await createEnvironment(projectId, env.name, {
          kind: env.kind,
          gitBranch: env.gitBranch,
        })
      ).id;
    await report.add({
      sourceKind: "environment",
      sourceId: env.environmentId,
      sourceName: env.name,
      outcome: "created",
      targetKind: "environment",
      targetId: id,
    });
    return id;
  } catch (e) {
    await report.add({
      sourceKind: "environment",
      sourceId: env.environmentId,
      sourceName: env.name,
      outcome: "failed",
      targetKind: "environment",
      message: `${env.name} could not be created: ${errorMessage(
        e,
        "Deplo refused it.",
      )}`,
    });
    return null;
  }
}

// On a project this run created: the source's default, and none of the environments it never had.
export async function finishEnvironments(
  { fresh, seeded, landed }: ProjectLanding,
  envs: SourceEnvironment[],
): Promise<void> {
  if (!fresh) return;
  const def = envs.find((e) => e.isDefault);
  const target = def && landed.get(def.environmentId);
  if (!target) return;
  await setDefaultEnvironment(target);
  // Only a source that names each kind made its projects the way Deplo does; what it lacks it deleted.
  if (envs.length === 0 || envs.some((e) => !e.kind)) return;
  const kept = new Set(landed.values());
  const named = new Set(envs.map((e) => e.name.trim().toLowerCase()));
  for (const s of seeded)
    if (!kept.has(s.id) && !named.has(s.name.trim().toLowerCase()))
      await deleteEnvironment(s.id).catch(() => {});
}
