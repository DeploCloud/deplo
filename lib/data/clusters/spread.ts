import "server-only";

import { SPREAD_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import type { App } from "../../types/app";
import { usesComposeStack } from "../../utils";
import { appHasTunnel } from "./app-tunnel";
import { imageArchs } from "./architectures";
import { syncNameForwardersSoon } from "./forwarders";
import {
  askLeaderToSpread,
  listWorkloadPlacements,
  PlacementRefusedError,
  PlacementUnavailableError,
  recordPlacement,
} from "./placement";
import { clusterMemberFacts } from "./facts";
import {
  appLoadBalanced,
  balancedReplicas,
  lbOneServerNames,
  namesKeepingAppOnOneServer,
} from "./load-balancing";
import { getClusterById } from "./roster";

// Replicas across the members of a cluster (spec #176): an App with a Cloudflare domain spreads them, because
// its tunnel reaches every member; any other keeps them on one, where its address points.
// https://deplo.build/docs/operations/clusters/replicas-and-architectures#replicas-across-servers
// ponytail: a server that comes back with a replica still its own runs the release it had; the next deploy
// brings it level. Deploy that server alone on `member_returned` if a mixed release ever shows up.

export type ReplicaSpread =
  | { kind: "single" }
  // `replicas`: how many to place in all, more than the App's own count when load balancing runs it everywhere.
  | { kind: "spread"; servers: number; replicas: number; balanced: boolean }
  | { kind: "together"; why: "no_cloudflare" | "agent" }
  // Load balancing would run it everywhere but for these names, whose certificate is on one server (#228).
  | { kind: "together"; why: "one_server"; names: string[] };

export const SPREAD_NO_CLOUDFLARE =
  "Its replicas stay on one server: without a Cloudflare domain, visitors reach only that one.";
export const SPREAD_AGENT =
  "Its replicas stay on one server until every server agent in the cluster is up to date. Deplo updates them on its own.";

export function balancedSentence(servers: number): string {
  return `Load balancing runs it on ${servers} servers: visitors are shared between them`;
}

export function spreadSentence(servers: number): string {
  return `Spread across ${servers} servers: if one stops, the others keep answering`;
}

async function placed(appId: string): Promise<(string | null)[]> {
  const rows = (await listWorkloadPlacements("app", [appId])).get(appId) ?? [];
  return rows.map((r) => r.serverId);
}

const distinct = (members: (string | null)[]) => [
  ...new Set(members.filter((m): m is string => Boolean(m))),
];

/** Whether an App's replicas spread over its cluster's members, and why not when they stay together. */
export async function replicaSpread(app: App): Promise<ReplicaSpread> {
  if (!app.clusterId) return { kind: "single" };
  const balanced = await appLoadBalanced(app);
  // A stack has no replicas count of its own: it spreads only when load balancing runs one copy on every server.
  const stack = usesComposeStack(app);
  if (stack && !balanced) return { kind: "single" };
  const members = await clusterMemberFacts(app.clusterId);
  if (members.length < 2) return { kind: "single" };
  if (!balanced) {
    const names = await namesKeepingAppOnOneServer(app);
    if (names.length > 0) return { kind: "together", why: "one_server", names };
  }
  if (app.replicas < 2 && !balanced) return { kind: "single" };
  // A balanced App reaches every server through its tunnel, or through domains every server answers and holds.
  if (!balanced && !(await appHasTunnel(app.id)))
    return { kind: "together", why: "no_cloudflare" };
  const able = await Promise.all(
    members.map((m) => serverSupports(m.id, SPREAD_CAPABILITY)),
  );
  if (able.includes(false)) return { kind: "together", why: "agent" };
  // Only the servers the leader could pick, never one being emptied or of another kind.
  const archs = await imageArchs(
    app.source === "docker-image" ? (app.dockerImage ?? "") : "",
    app.serverId,
    { lookup: false },
  );
  const fit = members.filter(
    (m) => !m.emptying && (archs.length === 0 || archs.includes(m.arch)),
  ).length;
  const replicas = stack
    ? fit
    : balanced
      ? balancedReplicas(app.replicas, fit)
      : app.replicas;
  const on = distinct(await placed(app.id)).length;
  if (on > 1) return { kind: "spread", servers: on, replicas, balanced };
  return {
    kind: "spread",
    servers: Math.min(replicas, fit),
    replicas,
    balanced,
  };
}

/** The sentence the Replicas setting shows about a cluster App, or null when there is nothing to say. */
export async function replicaSpreadNote(app: App): Promise<string | null> {
  const s = await replicaSpread(app);
  // One server to pick from is no spread to announce yet.
  if (s.kind === "spread" && s.balanced)
    return s.servers > 1 ? balancedSentence(s.servers) : null;
  if (s.kind === "spread")
    return s.servers > 1 ? spreadSentence(s.servers) : null;
  if (s.kind === "together" && s.why === "one_server")
    return lbOneServerNames(s.names);
  if (s.kind === "together")
    return s.why === "agent" ? SPREAD_AGENT : SPREAD_NO_CLOUDFLARE;
  return null;
}

export interface ReplicaPlan {
  /** The members that run replicas, in placement order, and how many each. */
  members: { serverId: string; replicas: number }[];
  /** Members that ran some and run none now: their copy of the stack goes. */
  dropped: string[];
  /** Each member's stack is rendered for its own count, with the connector beside it. */
  spread: boolean;
}

/**
 * Settles where each replica of a cluster App runs before a deploy and records one row per replica. The leader
 * places them; a replica it keeps waiting for room stays its own. Null for an App this does not apply to.
 */
export async function planAppReplicas(
  app: App,
  depId?: string,
): Promise<ReplicaPlan | null> {
  if (!app.clusterId) return null;
  const cluster = await getClusterById(app.clusterId);
  if (!cluster) return null;
  const current = await placed(app.id);
  // Nothing of it runs anywhere: the leader is still looking for room, and the deploy goes where it always did.
  if (current.length > 0 && distinct(current).length === 0) return null;
  const state = await replicaSpread(app);
  const stack = usesComposeStack(app);
  // A stack on one server stays as it is; one that ran on several comes back to the first.
  if (stack && state.kind !== "spread" && distinct(current).length <= 1)
    return null;
  const facts = await clusterMemberFacts(cluster.id);
  let next: (string | null)[];
  if (state.kind === "spread") {
    const emptying = new Set(facts.filter((f) => f.emptying).map((f) => f.id));
    const settled =
      current.length === state.replicas &&
      distinct(current).length >= Math.min(state.replicas, facts.length) &&
      !current.some((m) => m && emptying.has(m));
    next = current;
    if (!settled)
      try {
        next = await askLeaderToSpread(
          cluster,
          {
            kind: "app",
            id: app.id,
            name: app.name,
            environmentId: app.environmentId ?? null,
            limitMb: app.resources?.memoryMb ?? 0,
            // Only the servers whose kind of processor the image runs on.
            archs: await imageArchs(
              app.source === "docker-image" ? (app.dockerImage ?? "") : "",
              app.serverId,
            ),
          },
          state.replicas,
          current,
        );
      } catch (e) {
        const known =
          e instanceof PlacementRefusedError ||
          e instanceof PlacementUnavailableError;
        // What already runs keeps running where it is; only a change in how many needs the leader's word.
        if (!known || current.length !== state.replicas) throw e;
      }
  } else {
    const first = distinct(current)[0] ?? app.serverId;
    next = Array.from({ length: stack ? 1 : app.replicas }, () => first);
  }
  if (next.join() !== current.join()) {
    await recordPlacement({
      clusterId: cluster.id,
      kind: "app",
      workloadId: app.id,
      members: next,
      epoch: cluster.leaderEpoch,
    });
    syncNameForwardersSoon(cluster.id);
    if (depId)
      unlanded.set(depId, {
        clusterId: cluster.id,
        appId: app.id,
        previous: current,
      });
  }
  const members = distinct(next).map((serverId) => ({
    serverId,
    replicas: next.filter((m) => m === serverId).length,
  }));
  return {
    members,
    dropped: distinct(current).filter(
      (m) => !members.some((n) => n.serverId === m),
    ),
    spread: state.kind === "spread",
  };
}

// Placements recorded for a deploy whose release runs nowhere yet, by deployment id.
// ponytail: in this process; a restart mid-deploy keeps the rows, and the next deploy settles them.
const unlanded = new Map<
  string,
  { clusterId: string; appId: string; previous: (string | null)[] }
>();

/** The release runs on its first server: from here the placement stands, and a later failure says "Deploy again to finish". */
export function replicaPlanLanded(depId: string): void {
  unlanded.delete(depId);
}

/** A deploy that failed before its release ran anywhere: the mirror goes back to what really runs. */
export async function revertUnlandedReplicas(depId: string): Promise<void> {
  const plan = unlanded.get(depId);
  if (!plan) return;
  unlanded.delete(depId);
  const cluster = await getClusterById(plan.clusterId);
  if (!cluster) return;
  await recordPlacement({
    clusterId: cluster.id,
    kind: "app",
    workloadId: plan.appId,
    members: plan.previous,
    epoch: cluster.leaderEpoch,
  });
  syncNameForwardersSoon(cluster.id);
}
