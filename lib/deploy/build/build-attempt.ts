import "server-only";

import { serverErrorText } from "../../infra/server-health";
import { eq } from "drizzle-orm";
import { withKeyedLock } from "../../data/keyed-mutex";
import { getServerById } from "../../data/servers/roster";
import { dropTeardown } from "../../data/teardown-queue";
import { copyImageBetween } from "../../data/volume-migration";
import { getDb } from "../../db/client";
import {
  apps as appsTable,
  appBuild as appBuildTable,
} from "../../db/schema/control-plane/apps";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  AgentUnreachableError,
  AgentVolumeCopyUnsupportedError,
} from "../../infra/agent-client/errors";
import { agentPreflight } from "../../infra/agent-client/preflight";
import type { App } from "../../types/app";
import type { LogLine } from "../../types/deployment";
import { formatBytes } from "../../utils";
import type {
  ReadyCheck,
  SourceCompose,
} from "../../agent/gen/index.deplo.agent.v1";
import { runAgentDeploy, AgentUnavailableError } from "../agent-deploy";
import {
  agentCapabilityForMethod,
  type AgentBuildPlan,
} from "../agent-deploy-request";
import { resolveBuildPlan, buildPlanLines } from "../build-server";
import { parseComposeUpArgs } from "../compose-args";
import type { OverlapStacks } from "../overlap";
import { cloneWasLimited } from "../github-wait";
import { warnCrossNetwork } from "./cross-network-warning";
import { log, setDep, type DeployTarget } from "./deployment-state";
import { commitOutcome, isCanceled } from "./deploy-outcome";

export function noCacheForDeploy(build: {
  buildCache: boolean;
  buildCacheClearPending: boolean;
}): { noCache: boolean; reason: string } {
  if (build.buildCacheClearPending) {
    return {
      noCache: true,
      reason:
        "Build cache cleared - building from scratch, then caching again.",
    };
  }
  if (!build.buildCache) {
    return {
      noCache: true,
      reason: "Build cache is off for this app - building from scratch.",
    };
  }
  return { noCache: false, reason: "" };
}

export async function consumeCacheClear(appId: string): Promise<void> {
  await getDb()
    .update(appBuildTable)
    .set({ buildCacheClearPending: false })
    .where(eq(appBuildTable.appId, appId));
}

interface AgentAttempt {
  outcome: "agent" | "failed";
  commitSha: string;
  error?: string;
  observedPort?: number;
  builtWith?: string;
  // The source turned out to carry a compose file: nothing was built or started.
  sourceCompose?: SourceCompose;
  // What the built image declares as volumes, read on the server that built it.
  imageVolumes?: string[];
  // GitHub turned the clone away for coming too often: nothing was built.
  cloneLimited?: boolean;
}

function planBuilds(plan: AgentBuildPlan): boolean {
  return plan.kind === "git" || plan.kind === "dockerfile";
}

export async function resolveBuildServerFor(
  project: {
    teamId: string;
    serverId: string;
    buildServerId?: string | null;
    buildFallback: boolean;
  },
  deployServerId: string,
  depId: string,
): Promise<string | null> {
  try {
    const target = await getServerById(deployServerId);
    if (!target) return null;
    const plan = await resolveBuildPlan(
      {
        teamId: project.teamId,
        serverId: project.serverId,
        buildServerId: project.buildServerId ?? null,
        buildFallback: project.buildFallback,
      },
      target,
    );
    return plan.chain[0] ?? null;
  } catch (e) {
    console.error(`[deplo] build server lookup failed for ${depId}:`, e);
    return null;
  }
}

// Both classes of "that host did not answer": matching one is how the build-server fallback never fired.
function agentIsDown(e: unknown): boolean {
  return (
    e instanceof AgentUnavailableError || e instanceof AgentUnreachableError
  );
}

function agentDownReason(e: unknown): string {
  if (e instanceof AgentUnavailableError) {
    return e.message;
  }
  if (e instanceof AgentUnreachableError && e.trust) {
    return "its certificate is not the one Deplo trusts - reissue its install command";
  }
  return "it did not answer";
}

async function buildOnBuildServer(opts: {
  depId: string;
  serverId: string;
  builders: { id: string; name: string }[];
  targetServerName?: string;
  localAllowed: boolean;
  project: { id: string; deployKey: string; composeUpArgs: string | null };
  imageRef: string;
  composeYaml: string;
  network: string;
  env: Record<string, string>;
  forkPreview?: boolean;
  plan: AgentBuildPlan;
  noCache?: boolean;
  githubToken?: string;
  agentDeployId?: string;
  sink: (level: LogLine["level"], text: string) => void;
}): Promise<{
  outcome: "built" | "fallback" | "failed" | "compose";
  commitSha: string;
  builtOn?: string;
  builtWith?: string;
  sourceCompose?: SourceCompose;
  imageVolumes?: string[];
}> {
  const targetName = opts.targetServerName ?? "the app's server";

  let builder: { id: string; name: string } | null = null;
  let commitSha = "";
  let builtWith: string | undefined;
  let imageVolumes: string[] | undefined;
  for (const [i, candidate] of opts.builders.entries()) {
    try {
      const built = await runAgentDeploy({
        serverId: candidate.id,
        deployId: opts.agentDeployId ?? opts.depId,
        slug: opts.project.deployKey,
        appId: opts.project.id,
        imageRef: opts.imageRef,
        composeYaml: opts.composeYaml,
        network: opts.network,
        env: opts.env,
        plan: opts.plan,
        forkPreview: opts.forkPreview,
        noCache: opts.noCache,
        githubToken: opts.githubToken,
        buildOnly: true,
        sink: { log: opts.sink },
      });
      // A stack builds where it runs: the compose leg goes to the app's own server.
      if (built.sourceCompose)
        return {
          outcome: "compose",
          commitSha: built.commitSha,
          sourceCompose: built.sourceCompose,
        };
      if (!built.ready)
        return { outcome: "failed", commitSha: built.commitSha };
      commitSha = built.commitSha;
      builtWith = built.builtWith;
      imageVolumes = built.imageVolumes;
      builder = candidate;
      break;
    } catch (e) {
      if (!agentIsDown(e)) throw e;
      console.error(`[deplo] build server ${candidate.id} unavailable:`, e);
      const why = `${candidate.name} could not be reached (${agentDownReason(e)}).`;
      const next = opts.builders[i + 1];
      if (next) {
        opts.sink("warn", `${why} Building on ${next.name} instead.`);
        continue;
      }
      if (opts.localAllowed) {
        opts.sink("warn", `${why} Building on ${targetName} instead.`);
        return { outcome: "fallback", commitSha: "" };
      }
      opts.sink(
        "error",
        `${why} This app is set not to build on ${targetName}, so the running ` +
          `version was not touched.`,
      );
      return { outcome: "failed", commitSha: "" };
    }
  }
  if (!builder) return { outcome: "fallback", commitSha: "" };

  try {
    const bytes = await relayBuiltImage(
      builder.id,
      opts.serverId,
      opts.imageRef,
    );
    opts.sink(
      "info",
      `Copied ${formatBytes(bytes)} from ${builder.name} to ${targetName}`,
    );
    return {
      outcome: "built",
      commitSha,
      builtOn: builder.id,
      builtWith,
      imageVolumes,
    };
  } catch (e) {
    console.error(
      `[deplo] image copy ${builder.id} -> ${opts.serverId} failed:`,
      e,
    );
    const why =
      e instanceof AgentVolumeCopyUnsupportedError
        ? e.message
        : "the transfer did not complete";
    opts.sink(
      "error",
      `Could not copy the built image from ${builder.name} to ${targetName}: ${why}. ` +
        `The running version was not touched.`,
    );
    return { outcome: "failed", commitSha };
  }
}

// Agents are a star and cannot dial each other, so the image relays through the control plane.
async function relayBuiltImage(
  buildServerId: string,
  targetServerId: string,
  imageRef: string,
): Promise<number> {
  const source = await connectAgent(buildServerId);
  try {
    const dest = await connectAgent(targetServerId);
    try {
      return await copyImageBetween(source, dest, imageRef);
    } finally {
      dest.close();
    }
  } finally {
    source.close();
  }
}

export async function tryAgent(opts: {
  depId: string;
  serverId: string;
  project: { id: string; deployKey: string; composeUpArgs: string | null };
  imageRef: string;
  composeYaml: string;
  network: string;
  env: Record<string, string>;
  // What the agent receives in place of env: a single image builds with it (renderDeployStack).
  buildEnv?: Record<string, string>;
  plan: AgentBuildPlan;
  readyTimeoutMs?: number;
  noCache?: boolean;
  pullBase?: boolean;
  forceRecreate?: boolean;
  builders?: { id: string; name: string }[];
  targetServerName?: string;
  localAllowed?: boolean;
  planLines?: { level: LogLine["level"]; text: string }[];
  forkPreview?: boolean;
  ready?: ReadyCheck;
  githubToken?: string;
  overlap?: OverlapStacks;
  // The agent replays a deploy id it has already run, so a second leg of one deployment needs its own.
  agentDeployId?: string;
  reuseFor?: string;
}): Promise<AgentAttempt> {
  return withKeyedLock(`app-lifecycle:${opts.project.id}`, async () => {
    const stillExists = await getDb()
      .select({ id: appsTable.id })
      .from(appsTable)
      .where(eq(appsTable.id, opts.project.id))
      .limit(1);
    if (stillExists.length === 0) {
      log(
        opts.depId,
        "error",
        "App was deleted during the build - deploy aborted.",
      );
      return { outcome: "failed", commitSha: "" };
    }
    if (await isCanceled(opts.depId))
      return { outcome: "failed", commitSha: "" };
    await dropTeardown(opts.serverId, opts.project.deployKey);
    await warnCrossNetwork(
      opts.depId,
      opts.project.id,
      opts.network,
      opts.env,
      opts.composeYaml,
    );
    let cloneLimited = false;
    const sink = (level: LogLine["level"], text: string) => {
      cloneLimited ||= cloneWasLimited(text);
      log(opts.depId, level, text);
    };
    let plan = opts.plan;
    let builtCommitSha = "";
    let builtWith: string | undefined;
    let builtVolumes: string[] | undefined;
    try {
      const builders = (opts.builders ?? []).filter(
        (b) => b.id !== opts.serverId,
      );
      if (planBuilds(opts.plan)) {
        for (const line of opts.planLines ?? [])
          log(opts.depId, line.level, line.text);
        if (builders.length === 0 && opts.localAllowed === false)
          return { outcome: "failed", commitSha: "" };
      }
      if (builders.length > 0 && planBuilds(opts.plan)) {
        // Claimed BEFORE the build: the in-flight count behind `leastBusy` reads this column.
        await setDep(opts.depId, { buildServerId: builders[0]!.id });
        const leg = await buildOnBuildServer({
          ...opts,
          env: opts.buildEnv ?? opts.env,
          builders,
          localAllowed: opts.localAllowed !== false,
          sink,
        });
        if (leg.outcome === "failed")
          return { outcome: "failed", commitSha: leg.commitSha, cloneLimited };
        if (leg.outcome === "compose")
          return {
            outcome: "failed",
            commitSha: leg.commitSha,
            sourceCompose: leg.sourceCompose,
          };
        if (leg.outcome === "built") {
          builtCommitSha = leg.commitSha;
          builtWith = leg.builtWith;
          builtVolumes = leg.imageVolumes;
          if (leg.builtOn)
            await setDep(opts.depId, { buildServerId: leg.builtOn });
          plan = { kind: "image", image: opts.imageRef, pull: false };
        }
        if (await isCanceled(opts.depId))
          return { outcome: "failed", commitSha: leg.commitSha };
      }

      const result = await runAgentDeploy({
        serverId: opts.serverId,
        deployId: opts.agentDeployId ?? opts.depId,
        slug: opts.project.deployKey,
        appId: opts.project.id,
        imageRef: opts.imageRef,
        composeYaml: opts.composeYaml,
        network: opts.network,
        env: opts.buildEnv ?? opts.env,
        plan,
        forkPreview: opts.forkPreview,
        readyTimeoutMs: opts.readyTimeoutMs ?? 60_000,
        noCache: opts.noCache,
        pullBase: opts.pullBase,
        forceRecreate: opts.forceRecreate,
        composeUpArgs: parseComposeUpArgs(opts.project.composeUpArgs),
        ready: opts.ready,
        githubToken: opts.githubToken,
        overlap: opts.overlap,
        // A build server already built it; only a build here can be skipped.
        reuseFor: plan.kind === "git" ? opts.reuseFor : undefined,
        sink: { log: sink },
      });
      return {
        outcome: result.ready ? "agent" : "failed",
        commitSha: result.commitSha || builtCommitSha,
        error: result.error,
        observedPort: result.observedPort,
        builtWith: result.builtWith ?? builtWith,
        sourceCompose: result.sourceCompose,
        imageVolumes: result.imageVolumes?.length
          ? result.imageVolumes
          : builtVolumes,
        cloneLimited: !result.ready && cloneLimited,
      };
    } catch (e) {
      if (agentIsDown(e)) {
        console.error(`[deplo] agent ${opts.serverId} unavailable:`, e);
        log(
          opts.depId,
          "error",
          `The server could not be reached: ${agentDownReason(e)}`,
        );
        return { outcome: "failed", commitSha: "" };
      }
      throw e;
    }
  });
}

export async function resolveBuildServerOpts(
  project: App,
  serverId: string,
  rollback: boolean,
): Promise<{
  builders: { id: string; name: string }[];
  localAllowed: boolean;
  targetServerName: string;
  planLines: { level: LogLine["level"]; text: string }[];
}> {
  const targetServer = await getServerById(serverId);
  const targetServerName = targetServer?.name ?? "the app's server";
  const buildPlan =
    targetServer && !rollback
      ? await resolveBuildPlan(project, targetServer)
      : { chain: [], local: true, missed: null };
  const builders = await Promise.all(
    buildPlan.chain.map(async (id) => ({
      id,
      name: (await getServerById(id))?.name ?? id,
    })),
  );
  return {
    builders,
    localAllowed: buildPlan.local,
    targetServerName,
    planLines: buildPlanLines(
      buildPlan,
      (id) => builders.find((b) => b.id === id)?.name ?? id,
      targetServerName,
    ),
  };
}

export async function assertBuildMethodCapability(opts: {
  depId: string;
  target: DeployTarget;
  build: App["build"];
  rollback: boolean;
  onBuildServer: boolean;
  builders: { id: string; name: string }[];
  serverId: string;
  started: number;
}): Promise<boolean> {
  const { depId, target, builders, started } = opts;
  const requiredCapability = opts.rollback
    ? null
    : agentCapabilityForMethod(opts.build);
  // ponytail: only the head of the chain is gated; a fallback host too old for the
  // method fails its build instead. Gate each one if the fleet ever runs mixed.
  const capServerId = builders[0]?.id ?? opts.serverId;
  if (!requiredCapability) return true;
  try {
    const hello = await agentPreflight(capServerId);
    if (!hello.capabilities.includes(requiredCapability)) {
      log(
        depId,
        "error",
        `${opts.onBuildServer ? "The build server's" : "This server's"} agent is too ` +
          `old to run the ${opts.build.buildMethod} build method. Update the agent ` +
          `(reissue the install command from the server's actions menu).`,
      );
      await commitOutcome(
        depId,
        target,
        { status: "error", buildDurationMs: Date.now() - started },
        { status: "error" },
      );
      return false;
    }
  } catch (e) {
    if (!builders[0]) {
      log(
        depId,
        "error",
        `The server could not be reached: ${serverErrorText(e)}`,
      );
      await commitOutcome(
        depId,
        target,
        { status: "error", buildDurationMs: Date.now() - started },
        { status: "error" },
      );
      return false;
    }
  }
  return true;
}
