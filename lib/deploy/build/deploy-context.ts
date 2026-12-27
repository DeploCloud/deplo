import "server-only";

import type { SourceCompose } from "../../agent/gen/index.deplo.agent.v1";
import type { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import {
  adoptObservedPort,
  recordResolvedMethod,
  recordSourceCompose,
} from "../../data/apps/build-outcome";
import { carryStackRelease } from "../../data/apps/stack-release";
import { keepUnnamedVolumes } from "../../data/apps/unnamed-volumes";
import type { normalizeBuildConfig } from "../../frameworks";
import { tryAgent, type resolveBuildServerOpts } from "./build-attempt";
import { renderDeployStack } from "./compose-render";
import { deploySourceComposeStack } from "./compose-stack-deploy";
import type { PreviewEnvContext } from "./deploy-env";
import type { routableForDeploy } from "./deploy-routes";
import type { loadPreviewForDeploy } from "./deploy-run-inputs";
import { log, setDep, type targetFor } from "./deployment-state";
import type { readyCheckFor } from "./ready-check";
import { rerouteApp } from "./reroute";
import { composeBuildsFromSource } from "./source-compose";
import { messageOf } from "../../utils";

export type DeployLegOutcome = "agent" | "failed" | "stack";

export interface DeployLegResult {
  // "stack": the source's compose file was deployed, and that path committed the outcome itself.
  outcome: DeployLegOutcome;
  commitSha?: string;
  observedPort?: number;
}

export interface DeployContext {
  depId: string;
  dep: NonNullable<Awaited<ReturnType<typeof loadDeployment>>>;
  project: NonNullable<Awaited<ReturnType<typeof loadAppGraph>>>;
  preview: Awaited<ReturnType<typeof loadPreviewForDeploy>>;
  previewCtx: PreviewEnvContext | null;
  name: string;
  deployKey: string;
  trackingId: string;
  target: ReturnType<typeof targetFor>;
  domain: string;
  routeDomains: Awaited<ReturnType<typeof routableForDeploy>>;
  serverId: string;
  started: number;
  forceRecreate: boolean;
  pullBase: boolean;
  noCache: boolean;
  method: ReturnType<typeof normalizeBuildConfig>;
  hasCompose: boolean;
  useCompose: boolean;
  stackFromSource: boolean;
  usesRailpack: boolean;
  rebuildCommit: string;
  ready: ReturnType<typeof readyCheckFor>;
  buildServerOpts: Awaited<ReturnType<typeof resolveBuildServerOpts>>;
  agentProject: Parameters<typeof tryAgent>[0]["project"];
}

type AgentAttempt = Awaited<ReturnType<typeof tryAgent>>;

// Every deploy starts the new version beside the old one; deployOverlap says when it cannot.
export function renderStack(ctx: DeployContext, image: string) {
  return renderDeployStack({
    serverId: ctx.serverId,
    project: ctx.project,
    name: ctx.name,
    deployKey: ctx.deployKey,
    trackingId: ctx.trackingId,
    environment: ctx.dep.environment,
    preview: ctx.previewCtx,
    previewPort: ctx.preview?.port ?? null,
    routes: ctx.routeDomains,
    image,
  });
}

// What a built image declares and no Volume holds yet becomes one, and the App starts again on it at once.
export async function keepBuiltVolumes(
  ctx: DeployContext,
  attempt: AgentAttempt,
  image: string,
): Promise<AgentAttempt> {
  const { project, depId, serverId } = ctx;
  if (
    attempt.outcome !== "agent" ||
    !attempt.imageVolumes?.length ||
    ctx.preview
  )
    return attempt;
  const kept = await keepUnnamedVolumes(
    project.id,
    serverId,
    (m, level) => log(depId, level ?? "info", m),
    undefined,
    attempt.imageVolumes,
  ).catch((e) => {
    log(depId, "warn", `Could not keep the image's volumes: ${messageOf(e)}`);
    return [];
  });
  if (kept.length === 0) return attempt;
  project.volumes = [...(project.volumes ?? []), ...kept];
  const again = await renderStack(ctx, image);
  const next = await tryAgent({
    depId,
    serverId,
    project: ctx.agentProject,
    imageRef: image,
    composeYaml: again.composeYaml,
    network: again.network,
    env: again.env,
    plan: { kind: "image", image, pull: false },
    forceRecreate: true,
    ready: ctx.ready,
    agentDeployId: `${depId}-volumes`,
  });
  return { ...next, commitSha: next.commitSha || attempt.commitSha };
}

// Runs after the deploy is committed ready, so nothing here may throw past it.
export async function adoptPort(
  ctx: DeployContext,
  to: number,
  service: string | null,
  from = ctx.ready.port,
): Promise<void> {
  if (ctx.preview || !to || to === from) return;
  log(
    ctx.depId,
    "info",
    `Your app listens on port ${to}, not ${from}: Deplo now sends its traffic to ${to}.`,
  );
  try {
    await adoptObservedPort(ctx.project.id, { from, to, service });
    await rerouteApp(ctx.project.id, { listensOn: to });
  } catch (e) {
    log(
      ctx.depId,
      "warn",
      `Could not move the domain to port ${to} yet: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

// The source carried a compose file: the stack deploy commits its own outcome.
export async function deployStackFrom(
  ctx: DeployContext,
  found: SourceCompose,
  source: Parameters<typeof deploySourceComposeStack>[0]["source"],
): Promise<void> {
  const { depId, project, preview, serverId } = ctx;
  // A stack has no single image: a rollback to this deployment rebuilds its commit instead.
  await setDep(depId, { imageRef: null });
  if (ctx.method.methodAuto) {
    log(
      depId,
      "info",
      `Found ${found.path}: deploying it as a stack (Detect automatically).`,
    );
    if (!preview) await recordResolvedMethod(project.id, "compose");
  }
  const outcome = await deploySourceComposeStack({
    depId,
    project,
    name: ctx.name,
    deployKey: ctx.deployKey,
    trackingId: ctx.trackingId,
    target: ctx.target,
    domain: ctx.domain,
    forceRecreate: ctx.forceRecreate,
    pullBase: ctx.pullBase,
    domains: ctx.routeDomains.map((d) => d.name),
    domainRoutes: ctx.routeDomains,
    environment: ctx.dep.environment,
    preview: ctx.previewCtx,
    started: ctx.started,
    serverId,
    rawCompose: found.content,
    composeFile: found.path,
    source,
    subdir: project.build.rootDirectory ?? "",
    tag:
      (source.kind === "git" && !preview
        ? await carryStackRelease({
            app: project,
            to: serverId,
            depId,
            commitSha: source.commit,
            fresh: ctx.forceRecreate || ctx.pullBase || ctx.noCache,
            deployKey: ctx.deployKey,
            log: (m) => log(depId, "info", m),
          })
        : null) ??
      depId
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(-12)
        .toLowerCase(),
  });
  if (outcome.deployed && outcome.observedPort)
    await adoptPort(
      ctx,
      outcome.observedPort,
      outcome.service ?? null,
      outcome.checkedPort,
    );
}

// A single image runs now: a stack read from the source before is gone, whatever the method.
export async function settleSingleImage(
  ctx: DeployContext,
  builtWith?: string,
): Promise<void> {
  // A preview runs its own stack: what the app records stays production's.
  if (ctx.preview) return;
  if (ctx.hasCompose && !ctx.useCompose)
    await recordSourceCompose(ctx.project.id, null);
  // No builtWith from an auto build: the agent reused an image, so the method stands.
  if (!ctx.method.methodAuto || !builtWith) return;
  await recordResolvedMethod(
    ctx.project.id,
    builtWith === "dockerfile" ? "dockerfile" : "railpack",
  );
}

// Railpack found nothing to build where a compose file of ready-made images is the app itself.
export function noCodeButCompose(
  depId: string,
  file: { path: string; content: string },
  error?: string,
): void {
  if (
    /could not determine how to build/i.test(error ?? "") &&
    !composeBuildsFromSource(file.content)
  )
    log(
      depId,
      "error",
      `${file.path} is the app here: it runs ready-made images and leaves Railpack no code to build. ` +
        "Pick Docker Compose in Settings -> Deployments to deploy it.",
    );
}
