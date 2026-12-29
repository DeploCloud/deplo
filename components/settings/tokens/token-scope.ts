import type { ScopeSelection } from "@/components/settings/tokens/scope-picker/selection";
import {
  scopeCounts,
  type ScopeWords,
} from "@/components/settings/tokens/scope-label";
import type {
  ScopeTreeFolder,
  ScopeTreeTeam,
} from "@/lib/data/tokens/scope-tree";

export function describeScope(
  t: ScopeWords,
  scope: ScopeSelection,
  tree: ScopeTreeTeam[],
): string {
  const total =
    scope.teamIds.length +
    scope.projectIds.length +
    scope.folderIds.length +
    scope.appIds.length;
  if (total === 0) return t("everything");
  if (total === 1) {
    const only =
      scope.teamIds[0] ??
      scope.projectIds[0] ??
      scope.folderIds[0] ??
      scope.appIds[0];
    return nameOf(tree, only) ?? t("oneItem");
  }
  return scopeCounts(t, scope);
}

function nameOf(tree: ScopeTreeTeam[], id: string): string | null {
  const inFolder = (f: ScopeTreeFolder): string | null => {
    if (f.id === id) return f.name;
    return (
      f.apps.find((a) => a.id === id)?.name ??
      f.folders.reduce<string | null>((hit, c) => hit ?? inFolder(c), null)
    );
  };
  for (const t of tree) {
    if (t.id === id) return t.name;
    for (const p of t.projects) {
      if (p.id === id) return p.name;
      const inProject =
        p.apps.find((a) => a.id === id)?.name ??
        p.folders.reduce<string | null>((hit, f) => hit ?? inFolder(f), null);
      if (inProject) return inProject;
    }
    const inTeam =
      t.looseApps.find((a) => a.id === id)?.name ??
      t.folders.reduce<string | null>((hit, f) => hit ?? inFolder(f), null);
    if (inTeam) return inTeam;
  }
  return null;
}
