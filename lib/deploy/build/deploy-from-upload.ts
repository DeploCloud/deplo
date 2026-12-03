import "server-only";

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoReadEnvExampleFromTree } from "../../data/env-example";
import { buildMetadataToken } from "../../github/app";
import { findComposeFile, resolveUploadMethod } from "../agent-deploy-request";
import { deployImageRef } from "../deploy-key";
import { resolveBuildDir, type SourcePlan } from "../source";
import { extractArchive } from "../upload";
import {
  autoDetectFrameworkFromTree,
  autoDetectLogoFromTree,
  canRecognizeFramework,
} from "./auto-detect";
import { tryAgent } from "./build-attempt";
import {
  deployStackFrom,
  keepBuiltVolumes,
  noCodeButCompose,
  renderStack,
  settleSingleImage,
  type DeployContext,
  type DeployLegResult,
} from "./deploy-context";
import { readUploadCompose } from "./deploy-run-inputs";
import { log, setDep } from "./deployment-state";
import { autoComposeSkip, composeOnlyRunsImages } from "./source-compose";

type UploadPlan = Extract<SourcePlan, { kind: "upload" }>;

export async function deployFromUpload(
  ctx: DeployContext,
  upload: UploadPlan["upload"],
): Promise<DeployLegResult> {
  const { depId, project } = ctx;
  const work = await mkdtemp(join(tmpdir(), "deplo-build-"));
  try {
    log(depId, "command", `extract ${upload.filename}`);
    const root = await extractArchive(upload, work, (line) =>
      log(depId, "info", line),
    );
    const imageRef = deployImageRef(ctx.deployKey, depId);
    await setDep(depId, { imageRef });
    await autoDetectLogoFromTree(
      project.id,
      project.logo,
      root,
      project.build.rootDirectory,
    );
    if (canRecognizeFramework(project)) {
      await autoDetectFrameworkFromTree(
        project.id,
        root,
        project.build.rootDirectory,
      );
    }
    await autoReadEnvExampleFromTree(
      project.id,
      root,
      project.build.rootDirectory,
    );
    return await buildTree(ctx, root, imageRef);
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function buildTree(
  ctx: DeployContext,
  root: string,
  imageRef: string,
): Promise<DeployLegResult> {
  const { depId, project, method } = ctx;
  const buildDir = await resolveBuildDir({
    root,
    rootDirectory: project.build.rootDirectory,
    failOnMissing: false,
  });
  // The upload is here already, so Detect automatically reads its files before anything is sent.
  const build = await resolveUploadMethod(buildDir, project.build);
  if (build.buildMethod === "compose") {
    const found = await readUploadCompose(
      buildDir,
      build.methodSettings.composeFile,
    );
    await deployStackFrom(ctx, found, { kind: "upload", buildDir });
    return { outcome: "stack" };
  }
  let skipped: { path: string; content: string } | null = null;
  if (method.methodAuto && build.buildMethod === "railpack") {
    const compose = await findComposeFile(
      buildDir,
      project.build.methodSettings.composeFile,
    );
    if (compose) {
      const content = await readFile(join(buildDir, compose), "utf8").catch(
        () => "",
      );
      skipped = { path: compose, content };
      log(
        depId,
        "info",
        autoComposeSkip(compose, content) ?? composeOnlyRunsImages(compose),
      );
    }
  }
  if (method.methodAuto && build.buildMethod === "dockerfile")
    log(
      depId,
      "info",
      "Found a Dockerfile: building it (Detect automatically).",
    );
  const { composeYaml, env, buildEnv, network, overlap } = await renderStack(
    ctx,
    imageRef,
  );
  const attempt = await keepBuiltVolumes(
    ctx,
    await tryAgent({
      depId,
      serverId: ctx.serverId,
      project: ctx.agentProject,
      imageRef,
      composeYaml,
      network,
      env,
      buildEnv,
      plan: { kind: "dockerfile", buildDir, build },
      overlap,
      noCache: ctx.noCache,
      pullBase: ctx.pullBase,
      forceRecreate: ctx.forceRecreate,
      ready: ctx.ready,
      githubToken:
        build.buildMethod === "railpack"
          ? ((await buildMetadataToken(project.teamId)) ?? undefined)
          : undefined,
      ...ctx.buildServerOpts,
    }),
    imageRef,
  );
  if (attempt.outcome === "agent")
    await settleSingleImage(ctx, build.buildMethod);
  else if (skipped) noCodeButCompose(depId, skipped, attempt.error);
  return {
    outcome: attempt.outcome === "agent" ? "agent" : "failed",
    observedPort: attempt.observedPort,
  };
}
