import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { SERVER_1 } from "../data/app-graph-test-helpers";
import { runAgentDeploy } from "./agent-deploy";

/** Waits until cond holds, a few seconds at most. */
export async function until(cond: () => boolean): Promise<void> {
  for (const end = Date.now() + 5_000; !cond();) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** A server agent whose deploys run until CancelDeploy stops them; `canceled` is what it was told to stop. */
export function holdingAgent(
  capabilities = ["deploy.build-only", "deploy.cancel"],
) {
  const canceled: string[] = [];
  const opened: string[] = [];
  const started: string[] = [];
  const running = new Map<string, (error: string) => void>();
  let hello: (() => Promise<void>) | null = null;
  let registered: Promise<void> | null = null;
  const conn = {
    hello: async () => {
      await hello?.();
      return {
        contractVersion: 1,
        dockerAvailable: true,
        agentVersion: "9.9.9",
        capabilities,
      };
    },
    deploy: async function* (req: { deployId: string }) {
      opened.push(req.deployId);
      await registered;
      started.push(req.deployId);
      yield { log: { level: "info", text: "building" }, seq: 1 };
      const error = await new Promise<string>((r) =>
        running.set(req.deployId, r),
      );
      yield { result: { ready: !error, error, commitSha: "" }, seq: 2 };
    },
    cancelDeploy: async (deployId: string) => {
      canceled.push(deployId);
      const stop = running.get(deployId);
      running.delete(deployId);
      stop?.("The deploy was canceled before it went live");
      return !!stop;
    },
    close: () => {},
  } as unknown as AgentConnection;
  __setAgentConnectorForTest(async () => conn);
  const run = (deployId: string) =>
    runAgentDeploy({
      serverId: SERVER_1,
      deployId,
      slug: "web",
      appId: "prj_1",
      imageRef: `deplo/web:${deployId}`,
      composeYaml: "services:\n  web:\n    image: deplo/web:x\n",
      network: "deplo-team-team_a",
      env: {},
      plan: { kind: "image", image: "nginx", pull: true },
      buildOnly: true,
      sink: { log: () => {} },
    });
  return {
    canceled,
    /** Whether the agent was ever handed this deploy and still runs it. */
    isRunning: (deployId: string) => running.has(deployId),
    /** The deploys the agent was sent, and the ones it took on. */
    opened,
    started,
    run,
    beforeHello(fn: (() => Promise<void>) | null) {
      hello = fn;
    },
    /** Until this settles, a deploy it was sent is one it does not know yet. */
    beforeRegister(until: Promise<void>) {
      registered = until;
    },
    /** Starts a deploy on SERVER_1; `result` settles once the agent ends it. */
    async start(deployId: string) {
      const result = run(deployId);
      await until(() => running.has(deployId));
      return { result };
    },
    /** Lets a deploy the agent still runs go live. */
    finish(deployId: string) {
      running.get(deployId)?.("");
      running.delete(deployId);
    },
  };
}
