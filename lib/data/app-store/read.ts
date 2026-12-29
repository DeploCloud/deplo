import "server-only";

import { and, desc, eq, gte } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import {
  getStoreRelease,
  runsStoreRelease,
  storeReleaseIndex,
  type StoreRelease,
} from "../../templates/releases";
import type { App } from "../../types/app";
import { usesPastedCompose } from "../../utils";
import { getAppById } from "../apps/listing";
import { matureAt, nextHop, releasesAbove } from "./hops";
import { sameStack } from "./service-names";

export const STORE_UPDATE_STATUSES = [
  "running",
  "done",
  "failed",
  "undone",
] as const;
export type StoreUpdateStatus = (typeof STORE_UPDATE_STATUSES)[number];

export const STORE_UPDATE_PHASES = [
  "copying",
  "before",
  "deploying",
  "after",
  "checking",
  "restoring",
] as const;
export type StoreUpdatePhase = (typeof STORE_UPDATE_PHASES)[number];

export type StoreInstall = typeof appStoreInstalls.$inferSelect;
export type StoreUpdateRow = typeof appStoreUpdates.$inferSelect;

export interface StoreAppMatch {
  templateSlug: string;
  variantSlug: string;
  release: number;
  version: string;
}

export interface StoreAppNext {
  release: number;
  version: string;
  publishedAt: string;
  security: boolean;
  needsYou: boolean;
  /** In every language of the panel. */
  message: StoreRelease["message"];
  autoFrom: string | null;
}

export interface StoreAppLast {
  id: string;
  status: StoreUpdateStatus;
  phase: StoreUpdatePhase | null;
  fromVersion: string;
  toVersion: string;
  error: string | null;
  automatic: boolean;
  startedAt: string;
  finishedAt: string | null;
  canGoBack: boolean;
}

export interface StoreApp extends StoreAppMatch {
  autoUpdate: boolean;
  next: StoreAppNext | null;
  last: StoreAppLast | null;
}

/** Ungated: for an App the caller already went through a gate for. */
export async function loadStoreInstall(
  appId: string,
  db: DbTx | ReturnType<typeof getDb> = getDb(),
): Promise<StoreInstall | null> {
  const [install] = await db
    .select()
    .from(appStoreInstalls)
    .where(eq(appStoreInstalls.appId, appId))
    .limit(1);
  return install ?? null;
}

/** Ungated: the last update since the App follows the App Store. */
export async function lastStoreUpdate(
  install: Pick<StoreInstall, "appId" | "createdAt">,
): Promise<StoreUpdateRow | null> {
  const [last] = await getDb()
    .select()
    .from(appStoreUpdates)
    .where(
      and(
        eq(appStoreUpdates.appId, install.appId),
        gte(appStoreUpdates.startedAt, install.createdAt),
      ),
    )
    .orderBy(desc(appStoreUpdates.startedAt), desc(appStoreUpdates.id))
    .limit(1);
  return last ?? null;
}

/** A copy that was finished, and can be read back. */
export const hasCopy = (u: StoreUpdateRow): boolean =>
  Boolean(
    u.objectKey &&
    u.serverId &&
    u.sha256 &&
    u.identityEnc &&
    !u.archiveDeletedAt,
  );

/** An update can be undone while its copy is there and nothing came after it. */
export function canGoBackFrom(
  last: StoreUpdateRow,
  install: Pick<StoreInstall, "release">,
): boolean {
  if (!hasCopy(last)) return false;
  return last.status === "done"
    ? last.toRelease === install.release
    : last.status === "failed" && last.phase === "restoring";
}

/** How an App follows the App Store; null for one that does not. */
export async function getStoreApp(appId: string): Promise<StoreApp | null> {
  if (!(await getAppById(appId))) return null;
  const install = await loadStoreInstall(appId);
  if (!install) return null;
  const [next, last] = await Promise.all([
    nextFor(install),
    lastStoreUpdate(install),
  ]);
  return {
    templateSlug: install.templateSlug,
    variantSlug: install.variantSlug,
    release: install.release,
    version: install.version,
    autoUpdate: install.autoUpdate,
    next,
    last: last && {
      id: last.id,
      status: last.status as StoreUpdateStatus,
      phase: last.phase as StoreUpdatePhase | null,
      fromVersion: last.fromVersion,
      toVersion: last.toVersion,
      error: last.error,
      automatic: last.automatic,
      startedAt: last.startedAt,
      finishedAt: last.status === "running" ? null : last.finishedAt,
      canGoBack: canGoBackFrom(last, install),
    },
  };
}

async function nextFor(install: StoreInstall): Promise<StoreAppNext | null> {
  // A silent App Store offers nothing; the page around it still loads.
  const above = await releasesAbove(install).catch(() => []);
  const next = nextHop(above, install.heldRelease);
  if (!next) return null;
  const byItself =
    install.autoUpdate &&
    next.auto &&
    next.release > (install.heldRelease ?? 0);
  return {
    release: next.release,
    version: next.version,
    publishedAt: next.publishedAt,
    security: above.some((r) => r.security && r.release <= next.release),
    needsYou: !next.auto,
    message: next.message,
    autoFrom: byItself ? new Date(matureAt(next, above)).toISOString() : null,
  };
}

/** The App Store release an App of its team's own runs unchanged, so that Deplo could keep it updated. */
export async function getStoreAppMatch(
  appId: string,
): Promise<StoreAppMatch | null> {
  const app = await getAppById(appId);
  return app && matchStoreRelease(app);
}

/** Ungated, see `getStoreAppMatch`. */
export async function matchStoreRelease(
  app: App,
): Promise<StoreAppMatch | null> {
  const { compose } = app;
  if (!usesPastedCompose(app) || !compose) return null;
  if (await loadStoreInstall(app.id)) return null;
  const index = await storeReleaseIndex().catch(() => null);
  for (const [key, numbers] of index ?? []) {
    const [template, variant] = key.split("/") as [string, string];
    // The oldest first: run by an older release, its updates are repeated, never skipped.
    for (const n of numbers) {
      const release = await runsStoreRelease(template, variant, n)
        .then((runs) => (runs ? getStoreRelease(template, variant, n) : null))
        .catch(() => null);
      if (release && sameStack(release.compose, compose))
        return {
          templateSlug: template,
          variantSlug: variant,
          release: n,
          version: release.version,
        };
    }
  }
  return null;
}
