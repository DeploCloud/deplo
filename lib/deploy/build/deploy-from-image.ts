import "server-only";

import { recordSourceCompose } from "../../data/apps/build-outcome";
import { deploImageClaim } from "../deplo-image";
import { userError } from "../../i18n/user-error";
import { tryAgent } from "./build-attempt";
import {
  renderStack,
  type DeployContext,
  type DeployLegResult,
} from "./deploy-context";
import { log } from "./deployment-state";

export async function deployRollbackImage(
  ctx: DeployContext,
  image: string,
  of: string,
): Promise<DeployLegResult> {
  log(ctx.depId, "info", `Rolling back to the image from deployment ${of}`);
  const { composeYaml, env, network, overlap } = await renderStack(ctx, image);
  const { outcome, observedPort } = await tryAgent({
    depId: ctx.depId,
    serverId: ctx.serverId,
    project: ctx.agentProject,
    imageRef: image,
    composeYaml,
    network,
    env,
    plan: { kind: "image", image, pull: false },
    overlap,
    forceRecreate: ctx.forceRecreate,
    ready: ctx.ready,
  });
  // The image runs again, so a stack read from the source since then no longer does.
  if (outcome === "agent" && ctx.hasCompose && !ctx.useCompose)
    await recordSourceCompose(ctx.project.id, null);
  return { outcome: outcome === "agent" ? "agent" : "failed", observedPort };
}

export async function deployDockerImage(
  ctx: DeployContext,
  image: string,
): Promise<DeployLegResult> {
  const claim = deploImageClaim(image);
  if (claim)
    throw userError(
      claim === "deplo"
        ? "apps.image.deploNamespace"
        : "apps.image.deploVariable",
      { image },
    );
  const { composeYaml, env, network, overlap } = await renderStack(ctx, image);
  const { outcome, observedPort } = await tryAgent({
    depId: ctx.depId,
    serverId: ctx.serverId,
    project: ctx.agentProject,
    imageRef: image,
    composeYaml,
    network,
    env,
    plan: { kind: "image", image, pull: true },
    overlap,
    forceRecreate: ctx.forceRecreate,
    ready: ctx.ready,
  });
  return { outcome: outcome === "agent" ? "agent" : "failed", observedPort };
}
