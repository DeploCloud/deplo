import "server-only";

import {
  BuildKind,
  DeployPhase,
  type DeployRequest,
  type DeployEvent,
  ReadyCheck,
  type SourceCompose,
} from "../agent/gen/index.deplo.agent.v1";
import { prepareDeployNetwork } from "../data/ip-pool/egress";
import { explainNetworkError } from "./network";
import { status as GrpcStatus } from "@grpc/grpc-js";
import { connectAgent } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { agentPreflight } from "../infra/agent-client/preflight";
import { serverErrorText } from "../infra/server-health";
import {
  DEPLOY_CANCEL_CAPABILITY,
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
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { appVolumes as appVolumesTable } from "../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { tarDir, tarDirChunks } from "./context-tar";
import { offerBuiltImage } from "./build/build-reuse";
import { deployOverlap, type OverlapStacks } from "./overlap";
import { REPLICAS_AGENT_MESSAGE, REPLICAS_CAPABILITY } from "./replicas";
import { getServerById } from "../data/servers/roster";
import {
  ADOPT_VOLUMES_CAPABILITY,
  adoptionsFor,
} from "../data/apps/unnamed-volumes";
import type { LogLevel } from "../types/deployment";
import { messageOf } from "../utils";

export interface AgentDeploySink {
  log: (level: LogLevel, text: string) => void;
  phase?: (phase: DeployPhase) => void;
}

export interface AgentDeployResult {
  ready: boolean;
  commitSha: string;
  // The agent's own reason for a failure, already in the log.
  error?: string;
  // The app listened here instead of the checked port.
  observedPort?: number;
  builtWith?: string;
  // The compose file the source turned out to carry: render it and deploy it as a stack.
  sourceCompose?: SourceCompose;
  listeningPorts?: number[];
  // What the image this deploy built declares as volumes, read where it was built.
  imageVolumes?: string[];
}

export async function fileVolumePathsForApp(appId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ path: appVolumesTable.projectPath })
    .from(appVolumesTable)
    .where(
      and(eq(appVolumesTable.appId, appId), eq(appVolumesTable.type, "app")),
    );
  return rows.map((r) => r.path ?? "").filter(Boolean);
}

async function filesPathState(
  conn: Pick<AgentConnection, "readFile">,
  slug: string,
  rel: string,
): Promise<"file" | "folder" | "missing"> {
  try {
    await conn.readFile(slug, rel);
    return "file";
  } catch (e) {
    const code = (e as { code?: number } | null)?.code;
    const msg = e instanceof Error ? e.message : String(e);
    if (code === GrpcStatus.NOT_FOUND) return "missing";
    if (code === GrpcStatus.INVALID_ARGUMENT && /not a file/i.test(msg))
      return "folder";
    throw e;
  }
}

// Docker answers a missing bind source with an empty DIRECTORY, so file-shaped binds are created first.
export async function ensureFileBinds(
  conn: Pick<
    AgentConnection,
    "readFile" | "writeFile" | "listFiles" | "deleteFile"
  >,
  slug: string,
  rels: string[],
  log: (level: "info" | "warn", text: string) => void,
): Promise<void> {
  for (const rel of rels) {
    if (rel === ".env") continue;
    const state = await filesPathState(conn, slug, rel);
    if (state === "file") continue;
    if (state === "folder") {
      const entries = await conn.listFiles(slug, rel).catch((e) => {
        if ((e as { code?: number } | null)?.code === GrpcStatus.NOT_FOUND)
          return [];
        throw e;
      });
      if (entries.length > 0) {
        log(
          "warn",
          `${rel} in this app's Files is a folder with content, so it is mounted as a folder.`,
        );
        continue;
      }
      await conn.deleteFile(slug, rel);
    }
    await conn.writeFile(slug, rel, "");
    log(
      "info",
      `Created an empty ${rel} in this app's Files, mounted as a file.`,
    );
  }
}

// The agent deploys running from this process, by the id the agent knows each by, with the server it runs on.
const RUNNING_KEY = Symbol.for("deplo.agent-deploy.running");
type RunningDeploy = { serverId: string; canceled: boolean };
function runningDeploys(): Map<string, RunningDeploy> {
  const g = globalThis as { [RUNNING_KEY]?: Map<string, RunningDeploy> };
  return (g[RUNNING_KEY] ??= new Map());
}

/** Deploys on a server agent; while it runs, cancelAgentDeploys can stop it before it goes live. */
export async function runAgentDeploy(
  opts: Parameters<typeof deployOnAgent>[0],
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

const CANCEL_AGAIN_MS = 1_000;

/** Tells the server agent running any of this deployment's deploys to stop it; an older agent finishes it. */
export async function cancelAgentDeploys(deploymentId: string): Promise<void> {
  // A deployment's agent deploys are its id, alone or with a suffix (`-stack`, `-railpack`, `-volumes`).
  const mine = [...runningDeploys()].filter(
    ([id]) => id === deploymentId || id.startsWith(`${deploymentId}-`),
  );
  for (const [, run] of mine) run.canceled = true;
  await Promise.all(
    mine.map(async ([deployId, run]) => {
      // An agent still taking the upload has no such deploy yet, so it is told again until it does.
      for (
        let first = true;
        first || runningDeploys().get(deployId) === run;
        first = false
      ) {
        if (await stopOnAgent(deployId, run.serverId, first)) return;
        await new Promise<void>((r) => setTimeout(r, CANCEL_AGAIN_MS).unref());
      }
    }),
  );
}

/** False while the agent did not answer, or does not run that deploy. */
async function stopOnAgent(
  deployId: string,
  serverId: string,
  logFailure = true,
): Promise<boolean> {
  try {
    const conn = await connectAgent(serverId);
    try {
      const { capabilities } = await conn.hello();
      return (
        !capabilities.includes(DEPLOY_CANCEL_CAPABILITY) ||
        (await conn.cancelDeploy(deployId))
      );
    } finally {
      conn.close();
    }
  } catch (e) {
    if (logFailure)
      console.error(`[deplo] could not stop deploy ${deployId}:`, e);
    return false;
  }
}

// The agent answers an id it has already run with its old outcome, so a build tried again after a GitHub wait needs its own.
export async function agentBuildId(deploymentId: string): Promise<string> {
  const [dep] = await getDb()
    .select({ waits: deploymentsTable.waitCount })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, deploymentId))
    .limit(1);
  return dep?.waits ? `${deploymentId}-try${dep.waits}` : deploymentId;
}

// Every id the server agents may know this deployment by.
const agentDeployIds = async (deploymentId: string) => [
  await agentBuildId(deploymentId),
  ...["stack", "railpack", "volumes"].map((leg) => `${deploymentId}-${leg}`),
];

/** Whether one of these servers still runs this deployment, or ended it moments ago: an agent goes on alone while Deplo restarts. Null when one that did not answer may. */
export async function agentHasDeploy(
  deploymentId: string,
  serverIds: string[],
): Promise<boolean | null> {
  const deployIds = await agentDeployIds(deploymentId);
  let silent = false;
  for (const serverId of serverIds) {
    try {
      const conn = await connectAgent(serverId);
      try {
        await conn.hello();
        for (const deployId of deployIds)
          if (await hasEvents(conn, deployId)) return true;
      } finally {
        conn.close();
      }
    } catch {
      silent = true;
    }
  }
  return silent ? null : false;
}

async function hasEvents(
  conn: AgentConnection,
  deployId: string,
): Promise<boolean> {
  const events = conn.reattach({ deployId, fromSeq: 0 });
  try {
    return !(await events.next()).done;
  } catch (e) {
    if (/not.?found/i.test(messageOf(e))) return false;
    throw e;
  } finally {
    await events.return();
  }
}

const CANCEL_TRIES = 60;

/** Stops what the server agents still run of a deployment this process never started, trying until each server answers. An address it would publish on is held by the server's own answer meanwhile. */
export async function cancelInterruptedDeploy(
  deploymentId: string,
  serverIds: string[],
  retryMs = 30_000,
): Promise<void> {
  const deployIds = await agentDeployIds(deploymentId);
  await Promise.all(
    serverIds.map(async (serverId) => {
      for (let i = 1; i <= CANCEL_TRIES; i++) {
        try {
          const conn = await connectAgent(serverId);
          try {
            const { capabilities } = await conn.hello();
            if (!capabilities.includes(DEPLOY_CANCEL_CAPABILITY)) return;
            for (const deployId of deployIds) await conn.cancelDeploy(deployId);
            return;
          } finally {
            conn.close();
          }
        } catch (e) {
          if (i === 1 || i === CANCEL_TRIES)
            console.warn(
              `[deplo] deploy ${deploymentId} may still run on ${serverId}:`,
              e,
            );
          await new Promise<void>((r) => setTimeout(r, retryMs).unref());
        }
      }
    }),
  );
}

async function deployOnAgent(opts: {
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
}): Promise<AgentDeployResult> {
  const hello = await agentPreflight(opts.serverId);
  if (!hello.dockerAvailable) {
    throw new AgentUnavailableError(
      "the agent reports Docker is not available on the target server",
    );
  }
  // A HARD gate: an older agent reads `build_only` as absent and runs production on the build server.
  if (opts.buildOnly && !hello.capabilities.includes("deploy.build-only")) {
    throw new AgentUnavailableError(
      "this build server's agent is too old to build without deploying - update it " +
        "from Settings → Servers, or build this app on its own server",
    );
  }
  // A HARD gate: an older agent ignores `commit` and would ship the branch tip (a rollback, an approved fork commit).
  if (
    opts.plan.kind === "git" &&
    opts.plan.commit &&
    !hello.capabilities.includes("git.commit")
  ) {
    throw new AgentUnavailableError(
      "this server's agent is too old to build a specific commit - update it " +
        "from Settings → Servers",
    );
  }
  if (opts.noCache && !hello.capabilities.includes("deploy.nocache")) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to skip the build cache - this build may reuse " +
        "cached layers. Update the agent (reissue the install command from the server's actions menu).",
    );
  }
  if (
    opts.pullBase &&
    !hello.capabilities.includes(DEPLOY_PULL_BASE_CAPABILITY)
  ) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to fetch a fresh base image - this build may reuse " +
        "the copy already on the server. Deplo updates the agent on its own.",
    );
  }
  if (
    opts.forceRecreate &&
    !hello.capabilities.includes("deploy.force-recreate")
  ) {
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
    !hello.capabilities.includes("build.skip_steps")
  ) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to skip an install or build step - it is detecting " +
        "one instead. Update the agent (reissue the install command from the server's actions menu).",
    );
  }
  // Before the stack makes the network: one made without its egress has to be recreated.
  if (!opts.buildOnly) await prepareDeployNetwork(hello.capabilities, opts);
  const req = await buildDeployRequest({
    ...opts,
    // A fork preview is a stranger's code, so every pull of this deploy goes unauthenticated.
    registryAuth: opts.forkPreview
      ? []
      : await loadRegistryAuthsForApp(opts.appId),
  });
  applyAgentFeatures(req, opts, hello.capabilities, opts.sink);
  if (hello.capabilities.includes(ADOPT_VOLUMES_CAPABILITY))
    req.adoptVolumes = await adoptionsFor(
      opts.appId,
      opts.slug,
      req.composeYaml,
    );
  if (!opts.buildOnly && hello.capabilities.includes(RESTART_CAPABILITY))
    req.restartRule =
      (await restartRuleForApp(opts.appId, opts.ready)) ?? undefined;
  if (opts.overlap && !opts.buildOnly) {
    const replicas = opts.overlap.replicas;
    if (replicas > 1 && !hello.capabilities.includes(REPLICAS_CAPABILITY))
      throw new Error(REPLICAS_AGENT_MESSAGE);
    const choice = deployOverlap({
      ports: opts.overlap.ports,
      capabilities: hello.capabilities,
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
      hello.capabilities,
    );
  if (
    req.composeUpArgs.length &&
    !hello.capabilities.includes("deploy.compose-args")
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
    !hello.capabilities.includes(FILES_BIND_CHECK_CAPABILITY)
  ) {
    opts.sink.log(
      "warn",
      "This server's agent is too old to check this app's Files for links that lead outside them. " +
        "Update the agent (reissue the install command from the server's actions menu).",
    );
  }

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
      const msg = e instanceof Error ? e.message : String(e);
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

// An upload's build folder goes up in chunks when the agent can take them, else whole.
export function openDeployStream(
  conn: Pick<AgentConnection, "deploy" | "deployStream">,
  req: DeployRequest,
  plan: AgentBuildPlan,
  capabilities: readonly string[],
): AsyncGenerator<DeployEvent, void, unknown> {
  const buildDir =
    plan.kind === "dockerfile"
      ? plan.buildDir
      : plan.kind === "source-compose" && plan.source.kind === "upload"
        ? plan.source.buildDir
        : null;
  if (!buildDir) return conn.deploy(req);
  if (capabilities.includes("deploy.context_stream")) {
    return conn.deployStream(req, tarDirChunks(buildDir));
  }
  return (async function* () {
    yield* conn.deploy({ ...req, contextTar: await tarDir(buildDir) });
  })();
}

const REATTACH_MAX_TRIES = 5;
const REATTACH_BACKOFF_MS = 1_000;
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function consumeStream(
  stream: AsyncGenerator<DeployEvent, void, unknown>,
  sink: AgentDeploySink,
  cursor: { seq: number },
  onFirst: () => void,
): Promise<{ terminal: AgentDeployResult | null }> {
  let sawAny = false;
  for await (const ev of stream) {
    if (!sawAny) {
      sawAny = true;
      onFirst();
    }
    const seq = Number(ev.seq ?? 0);
    if (seq && seq <= cursor.seq) continue;
    if (seq) cursor.seq = seq;
    const terminal = handleEvent(ev, sink);
    if (terminal !== undefined) return { terminal };
  }
  return { terminal: null };
}

export class AgentUnavailableError extends Error {}

function handleEvent(
  ev: DeployEvent,
  sink: AgentDeploySink,
): AgentDeployResult | undefined {
  if (ev.log) {
    sink.log(coerceLevel(ev.log.level), ev.log.text);
    return undefined;
  }
  if (ev.phase) {
    sink.phase?.(ev.phase.phase);
    return undefined;
  }
  if (ev.result) {
    if (!ev.result.ready && ev.result.error) {
      sink.log("error", explainNetworkError(ev.result.error));
    }
    return {
      ready: ev.result.ready,
      commitSha: ev.result.commitSha || "",
      error: ev.result.error || undefined,
      observedPort: ev.result.observedPort || undefined,
      builtWith: ev.result.builtWith || undefined,
      sourceCompose: ev.result.sourceCompose,
      listeningPorts: ev.result.listeningPorts,
      imageVolumes: ev.result.imageVolumes ?? [],
    };
  }
  return undefined;
}

const LEVELS = new Set<LogLevel>([
  "info",
  "warn",
  "error",
  "debug",
  "command",
  "success",
]);
function coerceLevel(s: string): LogLevel {
  return LEVELS.has(s as LogLevel) ? (s as LogLevel) : "info";
}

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
