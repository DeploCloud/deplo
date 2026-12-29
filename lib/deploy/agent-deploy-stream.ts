import "server-only";

import {
  type DeployEvent,
  DeployPhase,
  type DeployRequest,
  type SourceCompose,
} from "../agent/gen/index.deplo.agent.v1";
import type { AgentConnection } from "../infra/agent-client/connection";
import type { LogLevel } from "../types/deployment";
import type { AgentBuildPlan } from "./agent-deploy-request";
import { tarDir, tarDirChunks } from "./context-tar";
import { explainNetworkError } from "./network";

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

export async function consumeStream(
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
