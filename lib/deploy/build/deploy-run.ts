import "server-only";

import { and, eq } from "drizzle-orm";
import { appIconProbeTarget } from "../../apps/favicon-detect";
import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import { finalizeDeploymentLogs } from "../../data/deployments/logs";
import { primaryDomainName } from "../../data/domains/primary-domain";
import { getDb } from "../../db/client";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { normalizeBuildConfig } from "../../frameworks";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import type { App } from "../../types/app";
import { messageOf, usesPastedCompose } from "../../utils";
import { isOwnImage, stackName } from "../deploy-key";
import { planDeploySource, type SourcePlan } from "../source";
import {
  autoDetectComposeLogo,
  canRecognizeFramework,
  setFramework,
} from "./auto-detect";
import {
  assertBuildMethodCapability,
  consumeCacheClear,
  noCacheForDeploy,
  resolveBuildServerOpts,
} from "./build-attempt";
import { keepUnnamedVolumes } from "../../data/apps/unnamed-volumes";
import { releasedOn, releasesWaitingOn } from "../../data/ip-pool/binding";
import { forcedComposeUpArgs } from "../compose-args";
import { deployComposeStackViaAgent } from "./compose-stack-deploy";
import { readyCheckFor } from "./ready-check";
import { stopBeforeMove } from "./move-start";
import type { PreviewEnvContext } from "./deploy-env";
import { previewRouteTarget, routableForDeploy } from "./deploy-routes";
import { applyDomainEditsMadeDuringBuild } from "./domain-edits-during-build";
import {
  log,
  setDep,
  setDeployState,
  targetFor,
  type DeployTarget,
} from "./deployment-state";
import { loadPreviewForDeploy } from "./deploy-run-inputs";
import { ensureAppCertificates } from "../../data/certificates/sync";
import {
  adoptPort,
  type DeployContext,
  type DeployLegResult,
} from "./deploy-context";
import { deployFromGit } from "./deploy-from-git";
import { deployDockerImage, deployRollbackImage } from "./deploy-from-image";
import { deployFromUpload } from "./deploy-from-upload";
import { waitForGithub } from "../github-wait";
import {
  afterDeployReady,
  commitOutcome,
  holdIfSuspended,
  settleIfCanceled,
  settleMove,
} from "./deploy-outcome";

export async function runDeploymentGuarded(depId: string): Promise<void> {
  const resume = await stopBeforeMove(depId).catch(() => null);
  try {
    await runDeployment(depId);
  } catch (e) {
    log(depId, "error", messageOf(e));
    await setDep(depId, { status: "error" }, { onlyIfNotCanceled: true });
    await finalizeDeploymentLogs(depId);
  } finally {
    await resume?.();
  }
}

/** Moves the row from queued to building; false when it was stopped first, and the deploy ends there. */
async function claimDeployment(
  depId: string,
  target: DeployTarget,
  started: number,
): Promise<boolean> {
  // Claim only while still queued - the terminal CAS covers a cancel during the build, not before it.
  const claimed = await getDb()
    .update(deploymentsTable)
    .set({
      status: "building",
      startedAt: new Date(started).toISOString(),
      waitUntil: null,
      waitReason: null,
    })
    .where(
      and(
        eq(deploymentsTable.id, depId),
        eq(deploymentsTable.status, "queued"),
      ),
    )
    .returning({ id: deploymentsTable.id });
  if (claimed.length === 0) {
    await settleIfCanceled(depId, target);
    await finalizeDeploymentLogs(depId);
    return false;
  }
  publishAppChanged(target.appId);
  if (!(await setDeployState(target, { status: "building" }))) {
    log(depId, "warn", "This preview was stopped before its build started.");
    await setDep(depId, { status: "canceled" });
    await finalizeDeploymentLogs(depId);
    return false;
  }
  return true;
}

/** What the app keeps and leaves out of this deploy: data in unnamed volumes, flags that hold an old address. */
async function adjustForServer(
  depId: string,
  project: App,
  runServerId: string,
): Promise<void> {
  const kept = await keepUnnamedVolumes(project.id, runServerId, (m, level) =>
    log(depId, level ?? "info", m),
  ).catch((e) => {
    log(depId, "warn", `Could not read the image's volumes: ${messageOf(e)}`);
    return [];
  });
  if (kept.length) project.volumes = [...(project.volumes ?? []), ...kept];
  const { args, dropped } = forcedComposeUpArgs(project.composeUpArgs);
  // They may keep the old container, which still publishes on the address that was given back.
  if (
    dropped.length > 0 &&
    ((await releasesWaitingOn("app", project.id, runServerId)).length > 0 ||
      (await releasedOn({ ...project, serverId: runServerId })).length > 0)
  ) {
    log(
      depId,
      "info",
      `Left out this app's compose flags (${dropped.join(" ")}): an IP address it could publish on was given back, so every service comes up with its current ports.`,
    );
    project.composeUpArgs = args.join(" ");
  }
}

type DeployPlan = SourcePlan | { kind: "rollback"; image: string; of: string };

function runLeg(
  ctx: DeployContext,
  plan: DeployPlan,
): Promise<DeployLegResult> {
  switch (plan.kind) {
    case "rollback":
      return deployRollbackImage(ctx, plan.image, plan.of);
    case "docker-image":
      return deployDockerImage(ctx, plan.image);
    case "git":
      return deployFromGit(ctx, plan.repo);
    case "upload":
      return deployFromUpload(ctx, plan.upload);
    default:
      throw new Error("Nothing to deploy: no Docker image or repository set");
  }
}

async function runDeployment(depId: string): Promise<void> {
  const dep = await loadDeployment(depId);
  if (!dep) return;
  // One picked up again after a restart keeps its start.
  const started = dep.startedAt ? Date.parse(dep.startedAt) : Date.now();
  const project = await loadAppGraph(dep.appId);
  if (!project) {
    await setDep(depId, { status: "error" }, { onlyIfNotCanceled: true });
    return;
  }
  const deployKey = dep.deployKey || project.slug;
  const preview = dep.previewId
    ? await loadPreviewForDeploy(dep.previewId)
    : null;
  const name = stackName(deployKey);
  const runServerId = dep.serverId || project.serverId;
  const target = targetFor(dep, project);
  const trackingId = preview ? preview.id : project.id;
  const domain = preview ? preview.host : await primaryDomainName(project.id);
  // A preview host is never a `domains` row: it would leak into the production routers and cert quota.
  const routeDomains = await routableForDeploy(
    project.id,
    dep.environment,
    domain,
    preview?.certProvider,
    preview ? await previewRouteTarget(project, preview.port) : undefined,
  );

  const previewCtx: PreviewEnvContext | null = preview
    ? {
        host: domain,
        url: dep.url,
        branch: dep.branch,
        prNumber: preview.prNumber,
        isFork: preview.isFork,
      }
    : null;

  if (!(await claimDeployment(depId, target, started))) return;

  try {
    if (!preview) await adjustForServer(depId, project, runServerId);
    // Nothing host-local happens here: every build method runs on the agent (ADR-0006).
    const { noCache, reason: noCacheReason } = noCacheForDeploy(project.build);
    const forceRecreate = dep.forceRecreate;
    const pullBase = dep.pullBase;

    const hasCompose = Boolean(project.compose && project.compose.trim());
    // A stack read from the app's own source goes through the git/upload path below, which reads it again.
    const useCompose = usesPastedCompose(project);
    if (useCompose && dep.rollbackOf) {
      log(
        depId,
        "error",
        "This app deploys a compose stack now, so there is no single image to roll back to.",
      );
      await commitOutcome(
        depId,
        target,
        { status: "error", buildDurationMs: Date.now() - started },
        { status: "error" },
      );
      return;
    }
    if (useCompose && hasCompose) {
      const composeOpts = {
        depId,
        project,
        name,
        deployKey,
        trackingId,
        target,
        domain,
        forceRecreate,
        domains: routeDomains.map((d) => d.name),
        domainRoutes: routeDomains,
        environment: dep.environment,
        preview: previewCtx,
        started,
      };
      await deployComposeStackViaAgent({
        ...composeOpts,
        serverId: runServerId,
      });
      if (!preview) {
        autoDetectComposeLogo(
          project.id,
          project.logo,
          project.serverId,
          deployKey,
          appIconProbeTarget(project, routeDomains, domain),
        );
      }
      return;
    }

    const serverId = runServerId;
    if (!preview) await ensureAppCertificates(project.id, [serverId]);

    // A rollback that carries another deployment's image re-runs it; one with none rebuilds its commit.
    const instantRollback = Boolean(
      dep.rollbackOf && dep.imageRef && !isOwnImage(dep.imageRef, dep.id),
    );
    const rebuildCommit =
      dep.rollbackOf && !instantRollback ? dep.commitSha : "";

    const method = normalizeBuildConfig(project.build);
    const stackFromSource =
      method.buildMethod === "compose" && !method.methodAuto;
    const buildServerOpts = stackFromSource
      ? {
          builders: [],
          localAllowed: true,
          targetServerName: "",
          planLines: [],
        }
      : await resolveBuildServerOpts(project, serverId, instantRollback);
    const ready = readyCheckFor({
      routes: routeDomains,
      appPort: preview?.port ?? project.build.port,
    });

    if (
      !(await assertBuildMethodCapability({
        depId,
        target,
        build: project.build,
        rollback: instantRollback,
        onBuildServer: Boolean(dep.buildServerId),
        builders: buildServerOpts.builders,
        serverId,
        started,
      }))
    )
      return;

    const ctx: DeployContext = {
      depId,
      dep,
      project,
      preview,
      previewCtx,
      name,
      deployKey,
      trackingId,
      target,
      domain,
      routeDomains,
      serverId,
      started,
      forceRecreate,
      pullBase,
      noCache,
      method,
      hasCompose,
      useCompose,
      stackFromSource,
      usesRailpack: method.methodAuto || method.buildMethod === "railpack",
      rebuildCommit,
      ready,
      buildServerOpts,
      agentProject: {
        id: project.id,
        deployKey,
        composeUpArgs: project.composeUpArgs,
      },
    };

    if (!canRecognizeFramework(project)) void setFramework(project.id, null);

    const plan: DeployPlan =
      instantRollback && dep.imageRef && dep.rollbackOf
        ? { kind: "rollback", image: dep.imageRef, of: dep.rollbackOf }
        : planDeploySource(project);
    if (
      dep.rollbackOf &&
      !instantRollback &&
      (plan.kind !== "git" || !rebuildCommit)
    )
      throw new Error(
        "This app no longer deploys from a repository, so the commit of that deployment can't be rebuilt.",
      );
    if (noCache && (plan.kind === "git" || plan.kind === "upload")) {
      log(depId, "info", noCacheReason);
      if (project.build.buildCacheClearPending)
        await consumeCacheClear(project.id);
    }
    const leg = await runLeg(ctx, plan);
    if (leg.outcome === "stack") return;
    await settleLeg(ctx, leg);
  } catch (e) {
    if (await waitForGithub(depId, target, e)) return;
    log(depId, "error", messageOf(e));
    await commitOutcome(
      depId,
      target,
      { status: "error", buildDurationMs: Date.now() - started },
      { status: "error" },
    );
  } finally {
    if (!preview && dep.environment === "production")
      await applyDomainEditsMadeDuringBuild(depId, project.id, routeDomains);
    await finalizeDeploymentLogs(depId);
  }
}

async function settleLeg(
  ctx: DeployContext,
  leg: Exclude<DeployLegResult, { outcome: "stack" }>,
): Promise<void> {
  const { depId, dep, project, target, serverId, started } = ctx;
  const buildDurationMs = Date.now() - started;
  if (leg.outcome === "agent") {
    const applied = await commitOutcome(
      depId,
      target,
      {
        status: "ready",
        readyAt: nowIso(),
        buildDurationMs,
        commitSha: leg.commitSha || dep.commitSha,
      },
      {
        status: "active",
        ...(dep.environment === "production"
          ? { productionUrl: dep.url || null }
          : {}),
      },
      { rollback: Boolean(dep.rollbackOf) },
    );
    if (applied) {
      log(
        depId,
        "success",
        dep.url
          ? `Deployment ready at ${dep.url}`
          : "Deployment ready (no domain - add one to route traffic)",
      );
      if (leg.observedPort) await adoptPort(ctx, leg.observedPort, null);
      if (dep.environment === "production") {
        await settleMove(depId, project.id, serverId);
        await holdIfSuspended(depId, project.id);
      }
      afterDeployReady(depId, serverId);
    }
  } else {
    await commitOutcome(
      depId,
      target,
      { status: "error", buildDurationMs },
      { status: "error" },
    );
  }
}
