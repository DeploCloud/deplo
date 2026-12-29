import type { SourceFolder } from "../../model";
import type { DeploExport } from "../export-shape";

export interface Placement {
  projectId: string;
  environmentId: string;
}

const TOP = "top";

// Apps outside any project are grouped per folder (and the top level); the import lands each group where it was.
export function placementOf(
  x: DeploExport,
  w: {
    projectId?: string | null;
    environmentId: string | null;
    folderId?: string | null;
  },
): Placement {
  if (w.environmentId) {
    const project = x.projects.find((p) =>
      p.environments.some((e) => e.id === w.environmentId),
    );
    if (project)
      return { projectId: project.id, environmentId: w.environmentId };
  }
  if (w.projectId) {
    const project = x.projects.find((p) => p.id === w.projectId);
    const env =
      project?.environments.find((e) => e.isDefault) ??
      project?.environments[0];
    if (project && env) return { projectId: project.id, environmentId: env.id };
  }
  const group = w.folderId ? `folder:${w.folderId}` : `${TOP}:${x.team.id}`;
  return { projectId: group, environmentId: `${group}:production` };
}

export function folderChain(x: DeploExport, id: string): SourceFolder[] {
  const chain: SourceFolder[] = [];
  const seen = new Set<string>();
  for (let at: string | null = id; at && !seen.has(at);) {
    seen.add(at);
    const f = x.folders.find((r) => r.id === at);
    if (!f) break;
    chain.unshift({ sourceId: f.id, name: f.name, color: f.color ?? null });
    at = f.parentId;
  }
  return chain;
}

export function folderPath(x: DeploExport, id: string): string {
  return (
    folderChain(x, id)
      .map((f) => f.name)
      .join(" / ") || "Folder"
  );
}
