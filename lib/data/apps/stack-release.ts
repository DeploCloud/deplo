import "server-only";

import { and, desc, eq, ne } from "drizzle-orm";
import { getDb } from "../../db/client";
import { deployments } from "../../db/schema/control-plane/deployments";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  FILES_SOURCE_CAPABILITY,
  STACK_PREBUILT_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import type { App } from "../../types/app";
import { messageOf, usesComposeStack, usesPastedCompose } from "../../utils";
import {
  copyReleaseToMembers,
  isBuiltImage,
  stackImages,
} from "../clusters/images";
import { listWorkloadPlacements } from "../clusters/placement";
import { clusterMemberFacts } from "../clusters/facts";
import { copyImageBetween } from "../volume-migration";

// A stack built from its source runs Deplo's own images and reads its checkout at every start: both travel together,
// so another server starts the same release without building it again.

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

/** Copies the app's checkout from one server to another, through Deplo; false when either agent cannot. */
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

/**
 * Copies a release of a stack built from its source, its images then its checkout, from one server to another.
 * False when the target would build it anyway (an older server agent); a failed copy throws.
 */
export async function copyStackRelease(opts: {
  slug: string;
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
  } finally {
    source.close();
    dest.close();
  }
  return copyCheckout(opts.slug, opts.from, opts.to);
}

/**
 * A move of a stack built from its source: the release it runs now goes to the new server, so the deploy there
 * starts it rather than building it again. Its tag, or null when the release changed (another commit, other build
 * input, a fresh build asked for) or could not be copied, and the deploy builds.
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
    if (
      !(await copyStackRelease({
        slug: opts.deployKey,
        compose: app.compose,
        from,
        to: opts.to,
      }))
    )
      return null;
  } catch (e) {
    opts.log(
      `Could not copy the running release to the new server (${messageOf(e)}): building it there.`,
    );
    return null;
  }
  opts.log("Copied the running release and its checkout to the new server.");
  return tag;
}

/**
 * After a deploy of a cluster App whose stack is built from its source: every other member gets its images and,
 * where it does not run the App, its checkout, so a failover starts it there without Deplo and without a build.
 */
export async function copyStackReleaseToMembers(opts: {
  app: App;
  serverId: string;
  deployKey: string;
}): Promise<void> {
  const { app } = opts;
  if (!app.clusterId || !isSourceStack(app)) return;
  const images = builtStackImages(app.compose);
  if (images.length === 0) return;
  for (const ref of images)
    await copyReleaseToMembers(app.id, ref, opts.serverId);
  const running = new Set(
    ((await listWorkloadPlacements("app", [app.id])).get(app.id) ?? []).map(
      (r) => r.serverId,
    ),
  );
  // ponytail: the whole checkout to each member after every deploy; an incremental copy if repositories grow large.
  for (const m of await clusterMemberFacts(app.clusterId)) {
    if (m.id === opts.serverId || m.emptying || running.has(m.id)) continue;
    await copyCheckout(opts.deployKey, opts.serverId, m.id).catch((e) =>
      console.warn(
        `[stack-release] ${app.slug} checkout -> ${m.id}: ${messageOf(e)}`,
      ),
    );
  }
}
