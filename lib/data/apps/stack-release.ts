import "server-only";

import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { DeployRequest, BuildKind, SourceKind } from "../../agent/gen/agent";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { clusterCheckoutCopies } from "../../db/schema/control-plane/clusters";
import { deployments } from "../../db/schema/control-plane/deployments";
import { resolveCloneUrl } from "../../git/clone-url";
import { nowIso } from "../../ids";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  FILES_SOURCE_CAPABILITY,
  STACK_CHECKOUT_CAPABILITY,
  STACK_PREBUILT_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import type { App } from "../../types/app";
import { messageOf, usesComposeStack, usesPastedCompose } from "../../utils";
import { loadAppGraph } from "../app-graph-load";
import {
  copyReleaseToMembers,
  isBuiltImage,
  stackImages,
} from "../clusters/images";
import { clusterMemberFacts } from "../clusters/facts";
import { listWorkloadPlacements } from "../clusters/placement";
import { getClusterById } from "../clusters/roster";
import { instanceFrozen } from "../deplo-move/freeze";
import { copyImageBetween } from "../volume-migration";

// A stack built from its source runs Deplo's images and reads its checkout at every start. A server takes the
// checkout from GitHub itself with Deplo's token; only an uploaded archive, or no token, is copied agent to agent.

/** Deplo's images a stack built from its source runs, one per built service. */
export function builtStackImages(compose: string | null | undefined): string[] {
  return [...new Set(stackImages(compose ?? "").filter(isBuiltImage))].sort();
}

/** The release tag its built images share, or null when they share none. */
export function stackReleaseTag(
  compose: string | null | undefined,
): string | null {
  const tags = new Set(
    builtStackImages(compose).map((r) => r.slice(r.lastIndexOf(":") + 1)),
  );
  return tags.size === 1 ? [...tags][0]! : null;
}

export function isSourceStack(app: App): boolean {
  return usesComposeStack(app) && !usesPastedCompose(app);
}

/** Which checkout a release reads: its commit, or the archive that was uploaded. */
export function checkoutVersion(
  app: Pick<App, "repo" | "upload">,
  commitSha: string | null | undefined,
): string | null {
  if (app.repo) return commitSha ? `git:${commitSha}` : null;
  return app.upload?.id ? `upload:${app.upload.id}` : null;
}

async function heldVersion(appId: string, serverId: string) {
  const [row] = await getDb()
    .select({ version: clusterCheckoutCopies.version })
    .from(clusterCheckoutCopies)
    .where(
      and(
        eq(clusterCheckoutCopies.appId, appId),
        eq(clusterCheckoutCopies.serverId, serverId),
      ),
    )
    .limit(1);
  return row?.version ?? null;
}

async function recordCheckout(
  appId: string,
  serverId: string,
  set: { version?: string; error: string },
): Promise<void> {
  await getDb()
    .insert(clusterCheckoutCopies)
    .values({
      appId,
      serverId,
      version: set.version ?? "",
      error: set.error,
      updatedAt: nowIso(),
    })
    .onConflictDoUpdate({
      target: [clusterCheckoutCopies.appId, clusterCheckoutCopies.serverId],
      set: { ...set, updatedAt: nowIso() },
    });
}

/** Marks the servers that ran this release as holding its checkout. */
export async function heldCheckout(
  appId: string,
  serverIds: string[],
  version: string | null,
): Promise<void> {
  if (!version) return;
  for (const id of new Set(serverIds))
    await recordCheckout(appId, id, { version, error: "" });
}

/** Copies the app's checkout from one server's agent to another's, through Deplo; false when either cannot. */
export async function copyCheckout(
  slug: string,
  from: string,
  to: string,
): Promise<boolean> {
  const able = await Promise.all(
    [from, to].map((id) => serverSupports(id, FILES_SOURCE_CAPABILITY)),
  );
  if (able.includes(false)) return false;
  const [source, dest] = await Promise.all([
    connectAgent(from),
    connectAgent(to),
  ]);
  try {
    const r = await dest.importFiles(
      slug,
      true,
      source.exportFiles(slug, true),
      true,
    );
    if (!r.ok) throw new Error(r.error || "the server did not take the copy");
    return true;
  } finally {
    source.close();
    dest.close();
  }
}

/** The server checks the commit out from GitHub itself, with a token Deplo mints now; false when it cannot. */
async function checkoutFromGit(
  app: App,
  slug: string,
  commitSha: string,
  to: string,
): Promise<boolean> {
  if (!app.repo || !(await serverSupports(to, STACK_CHECKOUT_CAPABILITY)))
    return false;
  try {
    const url = await resolveCloneUrl(app.repo);
    const conn = await connectAgent(to);
    try {
      let ready = false;
      for await (const ev of conn.deploy(
        DeployRequest.fromPartial({
          deployId: `checkout-${app.id}-${Date.now()}`,
          slug,
          projectId: app.id,
          sourceKind: SourceKind.SOURCE_KIND_GIT,
          buildKind: BuildKind.BUILD_KIND_COMPOSE,
          checkoutOnly: true,
          git: {
            url,
            commit: commitSha,
            subdir: "",
            submodules: Boolean(app.repo.submodules),
          },
        }),
      ))
        if (ev.result) ready = ev.result.ready;
      return ready;
    } finally {
      conn.close();
    }
  } catch {
    return false;
  }
}

/**
 * Puts the release's checkout on `to` unless it holds that version already: from GitHub, else from `from`'s
 * agent. An uploaded archive has no GitHub, so it always comes from `from`.
 */
export async function syncCheckout(opts: {
  app: App;
  slug: string;
  version: string;
  from: string;
  to: string;
}): Promise<boolean> {
  const { app, version, to } = opts;
  if ((await heldVersion(app.id, to)) === version) return true;
  try {
    const fetched =
      version.startsWith("git:") &&
      (await checkoutFromGit(app, opts.slug, version.slice(4), to));
    if (!fetched && !(await copyCheckout(opts.slug, opts.from, to)))
      throw new Error("its server agent cannot take a checkout yet");
    await recordCheckout(app.id, to, { version, error: "" });
    return true;
  } catch (e) {
    await recordCheckout(app.id, to, { error: messageOf(e) });
    return false;
  }
}

/** Copies a release's built images from one server to another, through Deplo; false when the target would build anyway. */
async function copyStackImages(opts: {
  compose: string | null | undefined;
  from: string;
  to: string;
}): Promise<boolean> {
  const images = builtStackImages(opts.compose);
  if (images.length === 0) return false;
  if (!(await serverSupports(opts.to, STACK_PREBUILT_CAPABILITY))) return false;
  const [source, dest] = await Promise.all([
    connectAgent(opts.from),
    connectAgent(opts.to),
  ]);
  try {
    for (const ref of images) await copyImageBetween(source, dest, ref, false);
    return true;
  } finally {
    source.close();
    dest.close();
  }
}

/**
 * A move of a stack built from its source: the release it runs now goes to the new server, so the deploy there
 * starts it rather than building it again. An uploaded archive's checkout goes with its images; one from GitHub is
 * checked out by the new server itself. The tag, or null when the release changed or could not be copied.
 */
export async function carryStackRelease(opts: {
  app: App;
  to: string;
  depId: string;
  commitSha: string;
  fresh: boolean;
  deployKey: string;
  log: (message: string) => void;
}): Promise<string | null> {
  const { app } = opts;
  const from = app.migrateFromServerId;
  if (!from || from === opts.to || opts.fresh || !opts.commitSha) return null;
  if (!isSourceStack(app)) return null;
  const tag = stackReleaseTag(app.compose);
  if (!tag) return null;
  const db = getDb();
  const [mine] = await db
    .select({ fingerprint: deployments.buildFingerprint })
    .from(deployments)
    .where(eq(deployments.id, opts.depId))
    .limit(1);
  const [live] = await db
    .select({
      commitSha: deployments.commitSha,
      fingerprint: deployments.buildFingerprint,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.appId, app.id),
        eq(deployments.environment, "production"),
        eq(deployments.status, "ready"),
        ne(deployments.id, opts.depId),
      ),
    )
    .orderBy(desc(deployments.createdAt))
    .limit(1);
  if (
    !live ||
    live.commitSha !== opts.commitSha ||
    !mine?.fingerprint ||
    live.fingerprint !== mine.fingerprint
  )
    return null;
  try {
    if (!(await copyStackImages({ compose: app.compose, from, to: opts.to })))
      return null;
    const version = checkoutVersion(app, opts.commitSha);
    if (
      version?.startsWith("upload:") &&
      !(await syncCheckout({
        app,
        slug: opts.deployKey,
        version,
        from,
        to: opts.to,
      }))
    )
      throw new Error("its checkout could not be copied");
  } catch (e) {
    opts.log(
      `Could not copy the running release to the new server (${messageOf(e)}): building it there.`,
    );
    return null;
  }
  opts.log("Copied the running release to the new server.");
  return tag;
}

/**
 * A cluster with failover keeps every member's checkout at the release's, whether it runs the App or not, so a
 * failover starts it anywhere without Deplo. A member that holds that version already is left alone.
 */
async function syncClusterCheckouts(
  app: App,
  from: string,
  slug: string,
  version: string,
): Promise<void> {
  if (!app.clusterId) return;
  const cluster = await getClusterById(app.clusterId);
  if (!cluster?.failoverEnabled) return;
  for (const m of await clusterMemberFacts(app.clusterId)) {
    if (m.id === from || m.emptying) continue;
    if (await instanceFrozen()) return;
    await syncCheckout({ app, slug, version, from, to: m.id });
  }
}

/** After a deploy of a cluster App whose stack is built from its source: its images and checkout reach every member. */
export async function copyStackReleaseToMembers(opts: {
  app: App;
  serverId: string;
  deployKey: string;
  commitSha: string;
}): Promise<void> {
  const { app } = opts;
  if (!app.clusterId || !isSourceStack(app)) return;
  for (const ref of builtStackImages(app.compose))
    await copyReleaseToMembers(app.id, ref, opts.serverId);
  const version = checkoutVersion(app, opts.commitSha);
  if (!version) return;
  // Every server that runs this release checked it out for its own deploy.
  const running = (
    (await listWorkloadPlacements("app", [app.id])).get(app.id) ?? []
  )
    .map((r) => r.serverId)
    .filter((id): id is string => Boolean(id));
  await heldCheckout(app.id, [opts.serverId, ...running], version);
  await syncClusterCheckouts(app, opts.serverId, opts.deployKey, version);
}

/** The cluster watch's pass: a member that was away, or joined since, gets the checkout it misses. */
export async function reconcileClusterCheckouts(): Promise<void> {
  const rows = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(isNotNull(appsTable.clusterId));
  for (const r of rows) {
    if (await instanceFrozen()) return;
    const app = await loadAppGraph(r.id);
    if (!app || !isSourceStack(app)) continue;
    const [live] = await getDb()
      .select({
        commitSha: deployments.commitSha,
        serverId: deployments.serverId,
        deployKey: deployments.deployKey,
      })
      .from(deployments)
      .where(
        and(
          eq(deployments.appId, app.id),
          eq(deployments.environment, "production"),
          eq(deployments.status, "ready"),
        ),
      )
      .orderBy(desc(deployments.createdAt))
      .limit(1);
    const version = checkoutVersion(app, live?.commitSha);
    if (!live || !version) continue;
    const from = live.serverId ?? app.serverId;
    // Only a server that holds this version can hand it on.
    if ((await heldVersion(app.id, from)) !== version) continue;
    await syncClusterCheckouts(app, from, live.deployKey, version).catch((e) =>
      console.warn(`[stack-release] ${app.slug}: ${messageOf(e)}`),
    );
  }
}
