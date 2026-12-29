import {
  coversEverything,
  everythingSelection,
  type ScopeSelection,
} from "@/components/settings/tokens/scope-picker/selection";
import {
  PROJECT_SCOPED_CAPABILITIES,
  boundedBy,
} from "@/lib/membership-shared";
import type { Capability } from "@/lib/types/identity";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import type { UserTeamAccessDTO } from "@/lib/data/users/access-read";

export function reachOf(
  role: TeamRoleDTO | null,
  tree: ScopeTreeTeam[],
): ScopeSelection {
  if (!role?.scope) return everythingSelection(tree);
  return {
    teamIds: [],
    projectIds: role.scope.projectIds,
    folderIds: role.scope.folderIds,
    appIds: role.scope.appIds,
  };
}

export function effectiveCapabilities(role: TeamRoleDTO | null): Capability[] {
  if (!role) return ["view"];
  return role.scope
    ? boundedBy(role.capabilities, PROJECT_SCOPED_CAPABILITIES)
    : role.capabilities;
}

export function coversRoleReach(
  selection: ScopeSelection,
  role: TeamRoleDTO | null,
  tree: ScopeTreeTeam[],
): boolean {
  if (!role?.scope) return coversEverything(tree, selection);
  const picked = new Set(tickedIds(selection));
  return scopeIds(role.scope).every((id) => picked.has(id));
}

export const scopeIds = (scope: {
  projectIds: string[];
  environmentIds: string[];
  folderIds: string[];
  appIds: string[];
}) => [
  ...scope.projectIds,
  ...scope.environmentIds,
  ...scope.folderIds,
  ...scope.appIds,
];

export const tickedIds = (s: ScopeSelection) => [
  ...s.projectIds,
  ...s.folderIds,
  ...s.appIds,
];

export function hasPickableNodes(tree: ScopeTreeTeam[]): boolean {
  return tree.some(
    (t) =>
      t.projects.length > 0 || t.folders.length > 0 || t.looseApps.length > 0,
  );
}

export function union(a: ScopeSelection, b: ScopeSelection): ScopeSelection {
  const merge = (x: string[], y: string[]) => [...new Set([...x, ...y])];
  return {
    teamIds: [],
    projectIds: merge(a.projectIds, b.projectIds),
    folderIds: merge(a.folderIds, b.folderIds),
    appIds: merge(a.appIds, b.appIds),
  };
}

export function subtract(a: ScopeSelection, b: ScopeSelection): ScopeSelection {
  const less = (x: string[], y: string[]) => x.filter((id) => !y.includes(id));
  return {
    teamIds: [],
    projectIds: less(a.projectIds, b.projectIds),
    folderIds: less(a.folderIds, b.folderIds),
    appIds: less(a.appIds, b.appIds),
  };
}

export function toSelection(nodes: UserTeamAccessDTO["nodes"]): ScopeSelection {
  return {
    teamIds: [],
    projectIds: nodes.filter((n) => n.kind === "project").map((n) => n.nodeId),
    folderIds: nodes.filter((n) => n.kind === "folder").map((n) => n.nodeId),
    appIds: nodes.filter((n) => n.kind === "app").map((n) => n.nodeId),
  };
}

export interface NodeGroup {
  capabilities: Capability[];
  nodeIds: string[];
}

export function groupNodes(nodes: UserTeamAccessDTO["nodes"]): NodeGroup[] {
  const by = new Map<string, NodeGroup>();
  for (const n of nodes) {
    const key = [...n.capabilities].sort().join(",");
    const g = by.get(key) ?? { capabilities: n.capabilities, nodeIds: [] };
    g.nodeIds.push(n.nodeId);
    by.set(key, g);
  }
  return [...by.values()];
}

export function buildGrants(
  selection: ScopeSelection,
  groups: NodeGroup[],
  authored: Capability[],
  capsEdited: boolean,
): {
  projectIds: string[];
  folderIds: string[];
  appIds: string[];
  capabilities: Capability[];
}[] {
  const setOf = new Map(groups.flatMap((g) => g.nodeIds.map((id) => [id, g])));
  const kinds: [UserTeamAccessDTO["nodes"][number]["kind"], string[]][] = [
    ["project", selection.projectIds],
    ["folder", selection.folderIds],
    ["app", selection.appIds],
  ];
  const out = new Map<
    string,
    {
      projectIds: string[];
      folderIds: string[];
      appIds: string[];
      capabilities: Capability[];
    }
  >();
  for (const [kind, ids] of kinds) {
    for (const id of ids) {
      const own = setOf.get(id)?.capabilities;
      const caps = own && !capsEdited ? own : authored;
      const key = [...caps].sort().join(",");
      const entry = out.get(key) ?? {
        projectIds: [],
        folderIds: [],
        appIds: [],
        capabilities: caps,
      };
      if (kind === "project") entry.projectIds.push(id);
      else if (kind === "folder") entry.folderIds.push(id);
      else entry.appIds.push(id);
      out.set(key, entry);
    }
  }
  return [...out.values()];
}

export function savedGroups(
  targets: ReturnType<typeof buildGrants>,
): NodeGroup[] {
  return targets.map((g) => ({
    capabilities: g.capabilities,
    nodeIds: [...g.projectIds, ...g.folderIds, ...g.appIds],
  }));
}

export function sameSelection(a: ScopeSelection, b: ScopeSelection): boolean {
  const same = (x: string[], y: string[]) =>
    x.length === y.length && [...x].sort().join() === [...y].sort().join();
  return (
    same(a.projectIds, b.projectIds) &&
    same(a.folderIds, b.folderIds) &&
    same(a.appIds, b.appIds)
  );
}
