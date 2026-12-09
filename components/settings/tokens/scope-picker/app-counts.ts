import type {
  ScopeTreeApp,
  ScopeTreeFolder,
  ScopeTreeTeam,
} from "@/lib/data/tokens/scope-tree";

export function countApps(node: {
  environments?: { apps: ScopeTreeApp[] }[];
  folders: ScopeTreeFolder[];
  apps: ScopeTreeApp[];
}): number {
  return (
    node.apps.length +
    (node.environments ?? []).reduce((n, e) => n + e.apps.length, 0) +
    node.folders.reduce((n, f) => n + countApps(f), 0)
  );
}

export const teamApps = (t: ScopeTreeTeam) =>
  t.projects.reduce((n, p) => n + countApps(p), 0) +
  t.folders.reduce((n, f) => n + countApps(f), 0) +
  t.looseApps.length;
