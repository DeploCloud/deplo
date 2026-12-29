import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { connectivityState } from "@grpc/grpc-js";

import type { HelloResponse } from "../../agent/gen/index.deplo.agent.v1";
import { LINK_WAIT_MS } from "../agent-link/protocol";
import {
  currentLink,
  lastHeardAt,
  revokeAgentLink,
  waitForLink,
  type AgentLink,
} from "../agent-link/registry";
import { AgentOfflineError, AgentUnreachableError } from "./errors";
import { callerView, linkChannel, type AgentChannel } from "./mtls-channel";

interface PooledChannel {
  linkId: number;
  channel: AgentChannel;
}

// One channel per server, its agent link's, shared by every caller. In memory: one control-plane process (ADR-0006).
const pool = new Map<string, PooledChannel>();

/** The server's channel over its agent link; a missing link is waited for, then the server is offline (ADR-0040). */
export async function serverChannel(
  serverId: string,
  pinnedFingerprint: string,
  repin?: () => Promise<string>,
): Promise<AgentChannel> {
  const link = await linkFor(serverId, pinnedFingerprint, repin);
  let shared = pool.get(serverId);
  if (shared && (shared.linkId !== link.id || broken(shared.channel)))
    shared = undefined;
  if (!shared) {
    const fresh: PooledChannel = {
      linkId: link.id,
      channel: linkChannel(link.client),
    };
    fresh.channel = watchingHello(serverId, fresh, fresh.channel);
    pool.set(serverId, (shared = fresh));
  }
  return callerView(shared.channel);
}

/** How long a call waits for the link of a server silent for longer than the wait itself. */
const GONE_LINK_WAIT_MS = 1_000;

/** No new call gets this server's channel, and its link closes now. */
export function dropAgentChannel(serverId: string): void {
  pool.delete(serverId);
  revokeAgentLink(serverId);
}

// On globalThis like the link registry: whichever bundle asks, the wait it set is read.
const WAIT_KEY = Symbol.for("deplo.agent-client.link-wait");
const waits = globalThis as unknown as {
  [WAIT_KEY]?: AsyncLocalStorage<{ ms: number }>;
};
const linkWait = (waits[WAIT_KEY] ??= new AsyncLocalStorage());

/** Whatever `fn` asks of a server with no link waits `ms` for it at most. */
export const withLinkWait = <T>(ms: number, fn: () => Promise<T>) =>
  linkWait.run({ ms }, fn);

/** For work that outlives its caller's answer: from here on it waits as long as anyone. */
export function endLinkWait(): void {
  const wait = linkWait.getStore();
  if (wait) wait.ms = LINK_WAIT_MS;
}

export const linkWaitMs = () => linkWait.getStore()?.ms ?? LINK_WAIT_MS;

async function linkFor(
  serverId: string,
  pinnedFingerprint: string,
  repin?: () => Promise<string>,
): Promise<AgentLink> {
  // A pin read just before the door promoted the next key is stale, not a reason to revoke: read it again.
  const trusted = async (l: AgentLink) =>
    l.pinnedFingerprint === pinnedFingerprint ||
    (repin !== undefined && (await repin()) === l.pinnedFingerprint);
  let link = currentLink(serverId);
  if (link && !(await trusted(link))) {
    // Verified against a certificate Deplo no longer pins.
    revokeAgentLink(serverId);
    link = undefined;
  }
  if (link && !connectionBroken(link.client)) return link;
  // Silent for longer than the wait itself, its link is not about to come back: every call waited it out in turn.
  const heard = lastHeardAt(serverId);
  const gone = heard !== null && Date.now() - heard > LINK_WAIT_MS;
  const wait = Math.min(gone ? GONE_LINK_WAIT_MS : LINK_WAIT_MS, linkWaitMs());
  // A link whose connection broke never recovers: wait for the one that replaces it.
  const next = await waitForLink(serverId, wait, undefined, link?.id);
  if (next && (await trusted(next))) return next;
  throw new AgentOfflineError(serverId);
}

type HelloListener = (serverId: string, hello: HelloResponse) => void;
// On globalThis like the link registry: one set per process, whichever bundle subscribed.
const HELLO_KEY = Symbol.for("deplo.agent-client.hello-listeners");
const slot = globalThis as unknown as { [HELLO_KEY]?: Set<HelloListener> };
const helloListeners: Set<HelloListener> = (slot[HELLO_KEY] ??= new Set());

/** Every Hello an agent answers over its link: each call to a server starts with one. */
export function onAgentHello(listener: HelloListener): () => void {
  helloListeners.add(listener);
  return () => helloListeners.delete(listener);
}

// Hello is the liveness call: one that cannot get through retires the channel, so the next call waits for the link.
function watchingHello(
  serverId: string,
  shared: PooledChannel,
  channel: AgentChannel,
): AgentChannel {
  return {
    ...channel,
    async hello(timeoutMs) {
      try {
        const answer = await channel.hello(timeoutMs);
        for (const listener of [...helloListeners]) {
          try {
            listener(serverId, answer);
          } catch (err) {
            console.error("[deplo] agent Hello listener failed:", err);
          }
        }
        return answer;
      } catch (e) {
        if (e instanceof AgentUnreachableError && pool.get(serverId) === shared)
          pool.delete(serverId);
        throw e;
      }
    },
  };
}

// A link whose connection failed is on its way out of the registry; never hand it to a new call.
function broken(channel: AgentChannel): boolean {
  return connectionBroken(channel.client);
}

function connectionBroken(client: AgentChannel["client"]): boolean {
  // A test's stand-in client has no HTTP/2 channel to judge.
  if (typeof client.getChannel !== "function") return false;
  const state = client.getChannel().getConnectivityState(false);
  return (
    state === connectivityState.TRANSIENT_FAILURE ||
    state === connectivityState.SHUTDOWN
  );
}
