import "server-only";

import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import {
  DeployRequest,
  BuildKind,
  SourceKind,
} from "../../agent/gen/index.deplo.agent.v1";
import { getDb } from "../../db/client";
import { deployments } from "../../db/schema/control-plane/deployments";
import { resolveCloneUrl } from "../../git/clone-url";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  FILES_SOURCE_CAPABILITY,
  STACK_CHECKOUT_CAPABILITY,
  STACK_PREBUILT_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import type { App } from "../../types/app";
import { messageOf, usesComposeStack, usesPastedCompose } from "../../utils";
import { copyImageBetween, filesDirHasContent } from "../volume-migration";

// A stack built from its source runs Deplo's images and reads its checkout at every start. A server takes the
// checkout from GitHub itself with Deplo's token; only an uploaded archive, or no token, is copied agent to agent.

/** A release Deplo built itself; a pulled image comes from its registry and needs no copy. */
function isBuiltImage(ref: string): boolean {
  return ref.startsWith("deplo/");
}

function stackImages(composeYaml: string): string[] {
  return [
    ...composeYaml.matchAll(/^\s+image:\s*["']?([^\s"'#]+)["']?\s*$/gm),
  ].map((m) => m[1]!);
}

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
 * Puts the release's checkout on `to`: from GitHub, else from `from`'s agent. An uploaded archive has no
 * GitHub, so it always comes from `from`.
 */
async function syncCheckout(opts: {
  app: App;
  slug: string;
  version: string;
  from: string;
  to: string;
}): Promise<boolean> {
  const { app, version, to } = opts;
  try {
    const fetched =
      version.startsWith("git:") &&
      (await checkoutFromGit(app, opts.slug, version.slice(4), to));
    return fetched || (await copyCheckout(opts.slug, opts.from, to));
  } catch {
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
 * What a source-built stack wrote in its checkout goes with it to a new server: the old checkout whole, then the
 * files of the release that runs there now over it. False when it has to stay where it is.
 */
export async function carryCheckoutData(
  app: App,
  from: string,
  to: string,
): Promise<boolean> {
  const source = await connectAgent(from);
  try {
    const checkout = {
      exportFiles: (s: string) => source.exportFiles(s, true),
    };
    if (!(await filesDirHasContent(checkout, app.slug))) return true;
  } finally {
    source.close();
  }
  const newestOn = (serverId: string) =>
    getDb()
      .select({
        status: deployments.status,
        commitSha: deployments.commitSha,
        createdAt: deployments.createdAt,
      })
      .from(deployments)
      .where(
        and(
          eq(deployments.appId, app.id),
          eq(deployments.environment, "production"),
          eq(deployments.serverId, serverId),
          isNotNull(deployments.startedAt),
        ),
      )
      .orderBy(desc(deployments.createdAt), desc(deployments.seq))
      .limit(1);
  const [[before], [now]] = await Promise.all([newestOn(from), newestOn(to)]);
  const sha = now?.commitSha ?? "";
  const same =
    before?.status === "ready" &&
    (app.repo
      ? sha !== "" && before.commitSha === sha
      : Boolean(app.upload) && app.upload!.uploadedAt < before.createdAt);
  // An archive cannot be laid over the old one: Deplo has no request that only unpacks it there.
  if (!same && (!app.repo || !sha)) return false;
  if (!(await copyCheckout(app.slug, from, to))) return false;
  if (!same && !(await checkoutFromGit(app, app.slug, sha, to)))
    throw new Error("its repository could not be checked out there");
  return true;
}
