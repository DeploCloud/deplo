import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { connectAgent } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { DEPLOY_CANCEL_CAPABILITY } from "../infra/agent-client/hello-capabilities";
import { messageOf } from "../utils";

// The agent deploys running from this process, by the id the agent knows each by, with the server it runs on.
const RUNNING_KEY = Symbol.for("deplo.agent-deploy.running");
type RunningDeploy = { serverId: string; canceled: boolean };
export function runningDeploys(): Map<string, RunningDeploy> {
  const g = globalThis as { [RUNNING_KEY]?: Map<string, RunningDeploy> };
  return (g[RUNNING_KEY] ??= new Map());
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
export async function stopOnAgent(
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
