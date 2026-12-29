import "server-only";

import {
  BuildKind,
  type DeployRequest,
  ReadyCheck,
} from "../agent/gen/index.deplo.agent.v1";
import { prepareDeployNetwork } from "../data/ip-pool/egress";
import { connectAgent } from "../infra/agent-client/connect";
import { agentPreflight } from "../infra/agent-client/preflight";
import { serverErrorText } from "../infra/server-health";
import {
  DEPLOY_PULL_BASE_CAPABILITY,
  FILES_BIND_CHECK_CAPABILITY,
  RESTART_CAPABILITY,
} from "../infra/agent-client/hello-capabilities";
import {
  buildDeployRequest,
  type AgentBuildPlan,
} from "./agent-deploy-request";
import { stackFilesDir } from "./deploy-key";
import { fileBindsUnderFilesDir } from "./file-binds";
import { loadRegistryAuthsForApp } from "../data/registries";
import { restartRuleForApp } from "./restart-rule-app";
import { offerBuiltImage } from "./build/build-reuse";
import { deployOverlap, type OverlapStacks } from "./overlap";
import { REPLICAS_AGENT_MESSAGE, REPLICAS_CAPABILITY } from "./replicas";
import { getServerById } from "../data/servers/roster";
import {
  ADOPT_VOLUMES_CAPABILITY,
  adoptionsFor,
} from "../data/apps/unnamed-volumes";
import { messageOf } from "../utils";
import { runningDeploys, stopOnAgent } from "./agent-deploy-cancel";
import {
  type AgentDeployResult,
  type AgentDeploySink,
  consumeStream,
  openDeployStream,
} from "./agent-deploy-stream";
import { ensureFileBinds, fileVolumePathsForApp } from "./ensure-file-binds";

interface AgentDeployOptions {
  serverId: string;
  deployId: string;
  slug: string;
  appId: string;
  imageRef: string;
  composeYaml: string;
  network: string;
  env: Record<string, string>;
  plan: AgentBuildPlan;
  readyTimeoutMs?: number;
  noCache?: boolean;
  pullBase?: boolean;
  forceRecreate?: boolean;
  composeUpArgs?: string[];
  buildOnly?: boolean;
  forkPreview?: boolean;
  ready?: ReadyCheck;
  githubToken?: string;
  overlap?: OverlapStacks;
  // The deployment row of a git build that may take on an earlier image of the same commit.
  reuseFor?: string;
  sink: AgentDeploySink;
}

/** Deploys on a server agent; while it runs, cancelAgentDeploys can stop it before it goes live. */
export async function runAgentDeploy(
  opts: AgentDeployOptions,
): Promise<AgentDeployResult> {
  runningDeploys().set(opts.deployId, {
    serverId: opts.serverId,
    canceled: false,
  });
  try {
    return await deployOnAgent(opts);
  } finally {
    runningDeploys().delete(opts.deployId);
  }
}

// HARD gates: an older agent does not refuse what it cannot do, it does something else.
function assertAgentCanDeploy(
  opts: AgentDeployOptions,
  capabilities: readonly string[],
): void {
  // An older agent reads `build_only` as absent and runs production on the build server.
  if (opts.buildOnly && !capabilities.includes("deploy.build-only")) {
    throw new AgentUnavailableError(
      "this build server's agent is too old to build without deploying - update it " +
        "from Settings → Servers, or build this app on its own server",
    );
  }
  // An older agent ignores `commit` and would ship the branch tip (a rollback, an approved fork commit).
  if (
    opts.plan.kind === "git" &&
    opts.plan.commit &&
    !capabilities.includes("git.commit")
  ) {
    throw new AgentUnavailableError(
      "this server's agent is too old to build a specific commit - update it " +
        "from Settings → Servers",
    );
  }
}

/** What the deploy goes on without, because this server's agent is too old for it. */
function warnIgnoredByAgent(
  opts: AgentDeployOptions,
  capabilities: readonly string[],
): void {
  if (opts.noCache && !capabilities.includes("deploy.nocache")) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to skip the build cache - this build may reuse " +
        "cached layers. Update the agent (reissue the install command from the server's actions menu).",
    );
  }
  if (opts.pullBase && !capabilities.includes(DEPLOY_PULL_BASE_CAPABILITY)) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to fetch a fresh base image - this build may reuse " +
        "the copy already on the server. Deplo updates the agent on its own.",
    );
  }
  if (opts.forceRecreate && !capabilities.includes("deploy.force-recreate")) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to force a fresh container, if nothing about the " +
        "stack changed, the running container is kept. Update the agent (reissue the install " +
        "command from the server's actions menu).",
    );
  }
  const plannedBuild =
    opts.plan.kind === "dockerfile" || opts.plan.kind === "git"
      ? opts.plan.build
      : null;
  if (
    (plannedBuild?.installCommand === "" ||
      plannedBuild?.buildCommand === "") &&
    !capabilities.includes("build.skip_steps")
  ) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to skip an install or build step - it is detecting " +
        "one instead. Update the agent (reissue the install command from the server's actions menu).",
    );
  }
}

async function requestFor(
  opts: AgentDeployOptions,
  capabilities: string[],
): Promise<DeployRequest> {
  const req = await buildDeployRequest({
    ...opts,
    // A fork preview is a stranger's code, so every pull of this deploy goes unauthenticated.
    registryAuth: opts.forkPreview
      ? []
      : await loadRegistryAuthsForApp(opts.appId),
  });
  applyAgentFeatures(req, opts, capabilities, opts.sink);
  if (capabilities.includes(ADOPT_VOLUMES_CAPABILITY))
    req.adoptVolumes = await adoptionsFor(
      opts.appId,
      opts.slug,
      req.composeYaml,
    );
  if (!opts.buildOnly && capabilities.includes(RESTART_CAPABILITY))
    req.restartRule =
      (await restartRuleForApp(opts.appId, opts.ready)) ?? undefined;
  if (opts.overlap && !opts.buildOnly) {
    const replicas = opts.overlap.replicas;
    if (replicas > 1 && !capabilities.includes(REPLICAS_CAPABILITY))
      throw new Error(REPLICAS_AGENT_MESSAGE);
    const choice = deployOverlap({
      ports: opts.overlap.ports,
      capabilities,
      dockerVersion: (await getServerById(opts.serverId))?.dockerVersion,
      stack: opts.overlap.stack,
    });
    if (choice.overlap) {
      req.composeYaml = opts.overlap.live;
      req.standInComposeYaml = opts.overlap.standIn;
    } else if (replicas > 1) {
      throw new Error(
        `Running ${replicas} replicas needs the new version to start beside the old one. ${choice.reason}`,
      );
    } else opts.sink.log("info", choice.reason);
  }
  if (opts.reuseFor)
    req.reuseImage = await offerBuiltImage(
      opts.reuseFor,
      opts.serverId,
      req,
      capabilities,
    );
  if (
    req.composeUpArgs.length &&
    !capabilities.includes("deploy.compose-args")
  ) {
    opts.sink.log(
      "warn",
      `This server's agent is too old to apply this app's compose flags (${req.composeUpArgs.join(" ")}) - ` +
        "it is bringing the stack up without them. Update the agent (reissue the install " +
        "command from the server's actions menu).",
    );
  }
  if (
    req.filesBindSources.length &&
    !capabilities.includes(FILES_BIND_CHECK_CAPABILITY)
  ) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to check this app's Files for links that lead outside them. " +
        "Update the agent (reissue the install command from the server's actions menu).",
    );
  }
  return req;
}

/** Follows a deploy whose stream dropped, from the last event read, until it ends or the agent is gone for good. */
async function followDeploy(
  opts: AgentDeployOptions,
  cursor: { seq: number },
): Promise<AgentDeployResult> {
  for (let attempt = 1; attempt <= REATTACH_MAX_TRIES; attempt++) {
    await delay(REATTACH_BACKOFF_MS * attempt);
    let conn: Awaited<ReturnType<typeof connectAgent>>;
    try {
      conn = await connectAgent(opts.serverId);
    } catch {
      continue;
    }
    try {
      // An agent that never connects would hold the stream (and the app's deploy slot) for its 30-minute deadline.
      await conn.hello();
      opts.sink.log(
        "info",
        `Reattaching to deploy ${opts.deployId} (from #${cursor.seq})…`,
      );
      const outcome = await consumeStream(
        conn.reattach({ deployId: opts.deployId, fromSeq: cursor.seq }),
        opts.sink,
        cursor,
        () => {},
      );
      if (outcome.terminal) return outcome.terminal;
    } catch (e) {
      const msg = messageOf(e);
      if (/not.?found/i.test(msg)) {
        opts.sink.log(
          "error",
          `Agent has no record of deploy ${opts.deployId}; giving up.`,
        );
        return { ready: false, commitSha: "" };
      }
      opts.sink.log("warn", `Reattach attempt ${attempt} failed (${msg}).`);
    } finally {
      conn.close();
    }
  }
  opts.sink.log(
    "error",
    "Could not reconnect to the agent to follow the deploy.",
  );
  // The slot frees on return: an agent still deploying would overlap the next one.
  await stopOnAgent(opts.deployId, opts.serverId);
  return { ready: false, commitSha: "" };
}

async function deployOnAgent(
  opts: AgentDeployOptions,
): Promise<AgentDeployResult> {
  const hello = await agentPreflight(opts.serverId);
  if (!hello.dockerAvailable) {
    throw new AgentUnavailableError(
      "the agent reports Docker is not available on the target server",
    );
  }
  assertAgentCanDeploy(opts, hello.capabilities);
  warnIgnoredByAgent(opts, hello.capabilities);
  // Before the stack makes the network: one made without its egress has to be recreated.
  if (!opts.buildOnly) await prepareDeployNetwork(hello.capabilities, opts);
  const req = await requestFor(opts, hello.capabilities);

  // A reattach replays everything AFTER this seq, so a reconnect never double-logs and misses nothing.
  const cursor = { seq: 0 };

  let started = false;
  const first = await connectAgent(opts.serverId);
  if (!opts.buildOnly) {
    try {
      await ensureFileBinds(
        first,
        opts.slug,
        fileBindsUnderFilesDir(
          opts.composeYaml,
          stackFilesDir(opts.slug),
          req.mounts.map((m) => m.path),
          await fileVolumePathsForApp(opts.appId),
        ),
        (level, text) => opts.sink.log(level, text),
      );
    } catch (e) {
      first.close();
      throw e;
    }
  }
  if (runningDeploys().get(opts.deployId)?.canceled) {
    first.close();
    return { ready: false, commitSha: "" };
  }
  try {
    const outcome = await consumeStream(
      openDeployStream(first, req, opts.plan, hello.capabilities),
      opts.sink,
      cursor,
      () => {
        started = true;
      },
    );
    if (outcome.terminal) return outcome.terminal;
    if (!started) {
      throw new AgentUnavailableError("agent stream produced no events");
    }
  } catch (e) {
    if (e instanceof AgentUnavailableError && !started) throw e;
    if (!started) {
      throw new AgentUnavailableError(serverErrorText(e));
    }
    opts.sink.log(
      "warn",
      `The connection to the server dropped (${serverErrorText(e)}); reconnecting…`,
    );
  } finally {
    first.close();
  }

  return followDeploy(opts, cursor);
}

const REATTACH_MAX_TRIES = 5;
const REATTACH_BACKOFF_MS = 1_000;
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class AgentUnavailableError extends Error {}

// Each new behaviour is the agent's to honour: an older one gets the request it understands.
function applyAgentFeatures(
  req: DeployRequest,
  opts: { ready?: ReadyCheck; githubToken?: string },
  capabilities: readonly string[],
  sink: AgentDeploySink,
): void {
  if (opts.ready && capabilities.includes("deploy.ready-check")) {
    req.ready = opts.ready;
    req.readyTimeoutMs = Math.max(req.readyTimeoutMs, READY_CHECK_TIMEOUT_MS);
  }
  if (
    opts.githubToken &&
    req.buildKind === BuildKind.BUILD_KIND_RAILPACK &&
    capabilities.includes("build.github-token")
  )
    req.githubToken = opts.githubToken;
  if (req.git?.submodules && !capabilities.includes("git.submodules")) {
    req.git.submodules = false;
    sink.log(
      "warn",
      "This server's agent is too old to check out git submodules, so this build has none. " +
        "Update the agent (reissue the install command from the server's actions menu).",
    );
  }
  if (
    req.buildSpec?.autoMethod &&
    !capabilities.includes("build.auto-method")
  ) {
    req.buildSpec.autoMethod = false;
    sink.log(
      "warn",
      "This server's agent is too old to look for a Dockerfile or a Compose file, so this " +
        "build uses Railpack. Update the agent (reissue the install command from the server's actions menu).",
    );
  }
}

// Long enough for a JVM or a Rails boot; a crash ends the wait at once.
const READY_CHECK_TIMEOUT_MS = 180_000;
