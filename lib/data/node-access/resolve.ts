import "server-only";

import { clampCapabilitiesToToken } from "../../membership";
import {
  appInScope,
  environmentInScope,
  folderInScope,
  projectInScope,
} from "./scope";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";
import { withinBounds } from "../team-lifecycle/bounds";
import { type GrantIndex } from "./grant-index";

export type NodeRef =
  | { kind: "app"; id: string }
  | { kind: "folder"; id: string }
  | { kind: "environment"; id: string }
  | { kind: "project"; id: string };

export function withView(caps: Capability[]): Capability[] {
  const set = new Set<Capability>(caps);
  set.add("view");
  return ALL_CAPABILITIES.filter((c) => set.has(c));
}

function ladder(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): {
  kind: NodeRef["kind"];
  id: string;
  owner: boolean;
  grants: Capability[];
}[] {
  const rungs: {
    kind: NodeRef["kind"];
    id: string;
    owner: boolean;
    grants: Capability[];
  }[] = [];
  let projectId = node.projectId ?? null;

  if (node.kind === "app") {
    rungs.push({
      kind: "app",
      id: node.id,
      owner: false,
      grants: index.appGrants.get(node.id) ?? [],
    });
  }

  const environmentId =
    node.kind === "environment" ? node.id : (node.environmentId ?? null);
  if (environmentId && node.kind !== "folder") {
    rungs.push({
      kind: "environment",
      id: environmentId,
      owner: false,
      grants: index.environmentGrants.get(environmentId) ?? [],
    });
    projectId = index.environmentProjects.get(environmentId) ?? projectId;
  }

  const start = node.kind === "folder" ? node.id : (node.folderId ?? null);
  const seen = new Set<string>();
  let cursor: string | null = start;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const f = index.folders.get(cursor);
    if (!f) break;
    rungs.push({
      kind: "folder",
      id: cursor,
      owner: f.ownerUserId === index.userId,
      grants: index.folderGrants.get(cursor) ?? [],
    });
    if (!projectId && f.projectId) projectId = f.projectId;
    cursor = f.parentId;
  }

  if (node.kind === "project") projectId = node.id;
  if (projectId && index.projectOwners.has(projectId)) {
    rungs.push({
      kind: "project",
      id: projectId,
      owner: index.projectOwners.get(projectId) === index.userId,
      grants: index.projectGrants.get(projectId) ?? [],
    });
  }
  return rungs;
}

function hasOwnGrant(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): boolean {
  return ladder(index, node).some((r) => r.owner || r.grants.length > 0);
}

function reachesNode(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): boolean {
  if (index.instanceAdmin || !index.roleScope) return true;
  if (node.kind === "app")
    return appInScope(index.roleScope, {
      id: node.id,
      folderId: node.folderId ?? null,
      projectId: node.projectId ?? null,
      environmentId: node.environmentId ?? null,
    });
  if (node.kind === "folder") return folderInScope(index.roleScope, node.id);
  if (node.kind === "environment")
    return (
      environmentInScope(index.roleScope, node.id) ||
      projectInScope(
        index.roleScope,
        index.environmentProjects.get(node.id) ?? null,
      )
    );
  return projectInScope(index.roleScope, node.id);
}

export function resolveFrom(
  index: GrantIndex,
  node: {
    kind: NodeRef["kind"];
    id: string;
    folderId?: string | null;
    projectId?: string | null;
    environmentId?: string | null;
  },
): Capability[] {
  // Bounded after the clamp: an extension's badge, which the clamp hands back, stays inside the team's bounds too.
  const clamp = (caps: Capability[]) =>
    withView(
      withinBounds(
        clampCapabilitiesToToken(caps, index.userId, index.teamId),
        index.bounds,
        node.kind === "app" ? node.id : null,
      ),
    );

  // DEP-279: an App in closure is gone for everyone in its team; staff keep it in Settings > Teams.
  if (node.kind === "app" && index.bounds.closingApps.has(node.id)) return [];
  if (!reachesNode(index, node) && !hasOwnGrant(index, node)) return [];

  if (index.superUser) {
    return clamp(index.base.length === 0 ? [...ALL_CAPABILITIES] : index.base);
  }

  const rungs = ladder(index, node);

  const folders = rungs.filter((r) => r.kind === "folder");
  if (
    folders.length > 0 &&
    !folders.some(
      (r) =>
        r.owner ||
        r.grants.length > 0 ||
        // Not folderInScope: a null scope means unrestricted, which must not dissolve folder privacy.
        Boolean(index.roleScope?.folderIds.includes(r.id)),
    )
  ) {
    return [];
  }

  // Most specific wins, and a node's grants REPLACE the team role's set inside it rather than adding to it (ADR-0016).
  for (const rung of rungs) {
    if (rung.owner) return clamp(index.base);
    if (rung.grants.length > 0) return clamp(rung.grants);
  }
  return clamp(index.base);
}
