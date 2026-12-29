import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import type { InstancePermission } from "../extensions/catalog";
import type { Capability } from "../types/identity";

export interface RequestIdentity {
  // Absent only for an extension acting alone (ADR-0053).
  userId?: string;
  teamId: string;
  sessionId?: string;
  token?: TokenGrant;
  extension?: ExtensionBadge;
}

// ADR-0053 §6: the one Capability of the action an extension is running, and where it reaches.
export interface ExtensionBadge {
  slug: string;
  installationId: string;
  // What the log writes the action under.
  runId?: string;
  // Null when the action is an instance one: its permission alone opens `requireInstanceBadge`, and no team's gate.
  capability: Capability | null;
  instancePermission?: InstancePermission;
  // Staff whose click the extension acts alone for: named in the log, never a right (ADR-0053, amendment 3).
  clicker?: Clicker;
  scope: TokenScope | null;
}

export interface Clicker {
  id: string;
  name: string;
}

/** Who a badge says acted: "Anna via hosting" on a staff click, else the extension's slug. */
export const instanceActor = ({
  slug,
  clicker,
}: {
  slug: string;
  clicker?: Clicker | null;
}): string => (clicker ? `${clicker.name} via ${slug}` : slug);

export interface TokenGrant {
  id: string;
  capabilities: Capability[];
  scope: TokenScope | null;
  instanceAdmin: boolean;
  // Minted through MCP or arrived on /api/mcp: only teams with MCP on, where the owner holds manage_mcp.
  mcp?: boolean;
}

export interface TokenScope {
  teamIds: string[];
  wholeTeamIds: string[];
  projectIds: string[];
  folderIds: string[];
  appIds: string[];
  appProjectIds: string[];
}

// next dev compiles RSC and route handlers into separate module registries, so a module-level ALS would be two stores.
const STORE_KEY = Symbol.for("deplo.request-identity.als");
const g = globalThis as unknown as {
  [STORE_KEY]?: AsyncLocalStorage<RequestIdentity>;
};
const store: AsyncLocalStorage<RequestIdentity> = (g[STORE_KEY] ??=
  new AsyncLocalStorage<RequestIdentity>());

export function runWithIdentity<T>(identity: RequestIdentity, fn: () => T): T {
  if (identity.userId === undefined && !identity.extension)
    throw new Error("A request runs as a person or as an extension.");
  if (identity.token && identity.extension)
    throw new Error("An API token never carries an extension's badge.");
  return store.run(identity, fn);
}

// For a check that must read a person's own role, never the badge or token it would be clamped to.
export function withoutIdentity<T>(fn: () => T): T {
  return store.exit(fn);
}

export function currentIdentity(): RequestIdentity | null {
  return store.getStore() ?? null;
}

/** The slug of the extension acting, for a person or alone: what a row's author columns store beside the person. */
export function currentExtension(): string | null {
  return currentIdentity()?.extension?.slug ?? null;
}

export function narrowedScope(): TokenScope | null {
  const id = currentIdentity();
  const scope = id?.token?.scope ?? id?.extension?.scope;
  if (!scope) return null;
  return scope.wholeTeamIds.includes(id!.teamId) ? null : scope;
}

export function requirePersonalSession(what: string): void {
  const id = currentIdentity();
  if (id?.token)
    throw new Error(
      `An API token can't access ${what}. Sign in to the dashboard to do that.`,
    );
  if (id?.extension) throw new Error(`An extension can't access ${what}.`);
}

export function inProjectScope(projectId: string | null | undefined): boolean {
  const scope = narrowedScope();
  if (!scope) return true;
  if (projectId == null) return false;
  return (
    scope.projectIds.includes(projectId) ||
    scope.appProjectIds.includes(projectId)
  );
}

export function inFolderScope(folderId: string | null | undefined): boolean {
  const scope = narrowedScope();
  if (!scope) return true;
  return folderId != null && scope.folderIds.includes(folderId);
}

export function inAppScope(app: {
  id: string;
  projectId?: string | null;
  folderId?: string | null;
}): boolean {
  const scope = narrowedScope();
  if (!scope) return true;
  if (scope.appIds.includes(app.id)) return true;
  if (app.folderId != null && scope.folderIds.includes(app.folderId))
    return true;
  return app.projectId != null && scope.projectIds.includes(app.projectId);
}
