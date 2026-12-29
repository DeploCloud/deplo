import "server-only";

import { autoReadEnvExample } from "../../data/env/example";
import { normalizeBuildConfig } from "../../frameworks";
import {
  forkCloneUrl,
  redactCloneUrl,
  resolveCloneUrl,
} from "../../git/clone-url";
import { repoCloneRefusal } from "../../git/repo-access";
import { buildMetadataToken } from "../../github/app";
import { commitSignatureAt, publicBranchHead } from "../../github/commits";
import { publishAppChanged } from "../../graphql/pubsub";
import type { GitRepo } from "../../types/build";
import { deployImageRef } from "../deploy-key";
import {
  autoDetectRepoFramework,
  autoDetectRepoLogo,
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
import { GithubCloneLimitedError } from "../github-wait";
import { forkFullName } from "./deploy-run-inputs";
import { log, setDep } from "./deployment-state";
import { autoComposeSkip } from "./source-compose";
import { destroyStack } from "./stack-lifecycle";
import { userError } from "../../i18n/user-error";
import { agentBuildId } from "../agent-deploy-cancel";

// Only the badge waits for GitHub: the App is already online by now.
function stampSignature(
  appId: string,
  depId: string,
  repo: GitRepo,
  sha: string,
): void {
  void commitSignatureAt(repo, sha)
    .then(async (commitSignature) => {
      if (!commitSignature) return;
      await setDep(depId, { commitSignature });
      publishAppChanged(appId);
    })
    .catch(() => {});
}

export async function deployFromGit(
  ctx: DeployContext,
  repo: GitRepo,
): Promise<DeployLegResult> {
  const { depId, dep, project, preview, deployKey } = ctx;
  autoDetectRepoLogo(
    project.id,
    project.logo,
    repo,
    project.build.rootDirectory,
  );
  if (canRecognizeFramework(project)) {
    autoDetectRepoFramework(project.id, repo, project.build.rootDirectory);
  }
  autoReadEnvExample(project.id, repo, project.build.rootDirectory);
  const forkUrl = preview?.isFork
    ? forkCloneUrl(repo.url, preview.headCloneUrl)
    : null;
  if (!forkUrl) {
    const refusal = await repoCloneRefusal(repo);
    if (refusal) throw new Error(refusal);
  }
  // The approved commit is also on the base repository, which reaches a private fork too.
  const fromFork = forkUrl && !repo.installationId ? forkUrl : null;
  const cloneUrl = fromFork ?? (await resolveCloneUrl(repo));
  // A fork builds the commit that was approved, never whatever its branch holds when the agent clones.
  const forkSha = forkUrl ? preview?.approvedSha : null;
  if (forkUrl && !forkSha) throw userError("deployments.preview.approveFork");
  const pin = forkSha || ctx.rebuildCommit;
  if (forkUrl && preview?.approvedSha) {
    const tip = await publicBranchHead(
      forkFullName(preview.headCloneUrl),
      dep.branch,
    );
    if (tip && tip !== preview.approvedSha)
      throw new Error(
        `The fork's branch moved past the reviewed commit (${preview.approvedSha.slice(0, 7)} → ${tip.slice(0, 7)}). Approve the new commit to build it.`,
      );
  }
  const imageRef = deployImageRef(deployKey, depId);
  await setDep(depId, { imageRef });
  const [rendered, metadataToken] = await Promise.all([
    renderStack(ctx, imageRef),
    ctx.usesRailpack && !forkUrl
      ? buildMetadataToken(project.teamId, repo.installationId ?? null)
      : null,
  ]);
  // An explicit compose method first only reads the file at this commit: there is no image stack yet.
  const composeYaml = ctx.stackFromSource ? "" : rendered.composeYaml;
  const { env, network } = rendered;
  // A stack read from the source has no single image to start beside the live one.
  const overlap = ctx.stackFromSource ? undefined : rendered.overlap;
  const buildEnv = ctx.stackFromSource ? undefined : rendered.buildEnv;
  const shownUrl = redactCloneUrl(fromFork ?? repo.url);
  log(
    depId,
    "command",
    pin
      ? `git fetch ${shownUrl} (${pin.slice(0, 7)}) [on agent]`
      : `git clone ${shownUrl} (${dep.branch}) [on agent]`,
  );
  const gitLeg = (
    build: typeof project.build,
    commit: string,
    agentDeployId?: string,
  ) =>
    tryAgent({
      depId,
      serverId: ctx.serverId,
      project: ctx.agentProject,
      imageRef,
      composeYaml,
      network,
      env,
      buildEnv,
      overlap,
      plan: {
        kind: "git",
        url: cloneUrl,
        branch: dep.branch,
        commit: commit || undefined,
        subdir: project.build.rootDirectory ?? "",
        submodules: Boolean(repo.submodules),
        build: normalizeBuildConfig(build),
      },
      noCache: ctx.noCache,
      pullBase: ctx.pullBase,
      forceRecreate: ctx.forceRecreate,
      forkPreview: Boolean(forkUrl),
      // A fork's image is never offered: its commit was approved, not its build.
      reuseFor: forkUrl ? undefined : depId,
      ready: ctx.ready,
      // A fork is a stranger's code: its build never borrows the team's GitHub identity.
      githubToken: metadataToken ?? undefined,
      agentDeployId,
      ...ctx.buildServerOpts,
    });
  let commitSha = "";
  let attempt = await gitLeg(project.build, pin, await agentBuildId(depId));
  if (attempt.cloneLimited && !attempt.commitSha)
    throw new GithubCloneLimitedError();
  if (attempt.commitSha) {
    commitSha = attempt.commitSha;
    // A preview starts with no SHA, and a push can land between start and clone.
    const moved = commitSha !== dep.commitSha;
    await setDep(depId, { commitSha, ...(moved && { commitSignature: null }) });
    if (moved) stampSignature(project.id, depId, repo, commitSha);
    if (
      forkUrl &&
      preview?.approvedSha &&
      attempt.commitSha !== preview.approvedSha
    ) {
      log(
        depId,
        "error",
        `The fork's branch moved past the reviewed commit (${preview.approvedSha.slice(0, 7)} → ${attempt.commitSha.slice(0, 7)}); the stack was taken down. Approve the new commit to build it.`,
      );
      await destroyStack(deployKey, { removeVolumes: true }).catch(() => {});
      throw new Error("The fork's branch moved past the reviewed commit.");
    }
  }
  // Detect automatically takes a compose file only when it builds this repository's code.
  const skip =
    attempt.sourceCompose && ctx.method.methodAuto
      ? autoComposeSkip(
          attempt.sourceCompose.path,
          attempt.sourceCompose.content,
        )
      : null;
  if (skip && attempt.sourceCompose) {
    const skipped = attempt.sourceCompose;
    log(depId, "info", skip);
    attempt = await gitLeg(
      { ...project.build, buildMethod: "railpack", methodAuto: false },
      attempt.commitSha || pin,
      `${depId}-railpack`,
    );
    if (attempt.outcome !== "agent")
      noCodeButCompose(depId, skipped, attempt.error);
  }
  attempt = await keepBuiltVolumes(ctx, attempt, imageRef);
  if (attempt.sourceCompose) {
    await deployStackFrom(ctx, attempt.sourceCompose, {
      kind: "git",
      url: cloneUrl,
      commit: attempt.commitSha || pin,
      subdir: project.build.rootDirectory ?? "",
      submodules: Boolean(repo.submodules),
    });
    return { outcome: "stack", commitSha };
  }
  if (attempt.outcome === "agent")
    await settleSingleImage(ctx, attempt.builtWith);
  return {
    outcome: attempt.outcome === "agent" ? "agent" : "failed",
    commitSha,
    observedPort: attempt.observedPort,
  };
}
