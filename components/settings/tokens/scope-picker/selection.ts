import type {
  ScopeTreeFolder,
  ScopeTreeTeam,
} from "@/lib/data/tokens/scope-tree";

export interface ScopeSelection {
  teamIds: string[];
  projectIds: string[];
  environmentIds?: string[];
  folderIds: string[];
  appIds: string[];
}

export function everythingSelection(tree: ScopeTreeTeam[]): ScopeSelection {
  return {
    teamIds: [],
    projectIds: tree.flatMap((t) => t.projects.map((p) => p.id)),
    folderIds: tree.flatMap((t) => t.folders.map((f) => f.id)),
    appIds: tree.flatMap((t) => t.looseApps.map((a) => a.id)),
  };
}

export function coversEverything(
  tree: ScopeTreeTeam[],
  selection: ScopeSelection,
): boolean {
  const all = everythingSelection(tree);
  const has = (picked: string[], required: string[]) =>
    required.every((id) => picked.includes(id));
  return (
    has(selection.projectIds, all.projectIds) &&
    has(selection.folderIds, all.folderIds) &&
    has(selection.appIds, all.appIds)
  );
}

export function openForSelection(
  tree: ScopeTreeTeam[],
  selection: ScopeSelection,
): Set<string> {
  const picked = new Set([
    ...selection.projectIds,
    ...selection.folderIds,
    ...selection.appIds,
  ]);
  const out = new Set<string>(tree.map((t) => t.id));
  const walkFolder = (f: ScopeTreeFolder): boolean => {
    const inside =
      f.apps.some((a) => picked.has(a.id)) ||
      f.folders.map(walkFolder).some(Boolean);
    if (picked.has(f.id) || inside) {
      if (inside) out.add(f.id);
      return true;
    }
    return false;
  };
  for (const team of tree) {
    for (const p of team.projects) {
      const inside =
        p.apps.some((a) => picked.has(a.id)) ||
        p.folders.map(walkFolder).some(Boolean);
      if (inside) out.add(p.id);
    }
    team.folders.forEach(walkFolder);
  }
  return out;
}

export function sameSelection(a: ScopeSelection, b: ScopeSelection): boolean {
  const same = (x: string[], y: string[]) =>
    x.length === y.length && x.every((id) => y.includes(id));
  return (
    same(a.teamIds, b.teamIds) &&
    same(a.projectIds, b.projectIds) &&
    same(a.environmentIds ?? [], b.environmentIds ?? []) &&
    same(a.folderIds, b.folderIds) &&
    same(a.appIds, b.appIds)
  );
}
