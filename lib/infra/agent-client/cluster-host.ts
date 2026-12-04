import "server-only";

import { status as GrpcStatus, type ServiceError } from "@grpc/grpc-js";
import {
  CLUSTER_MIN_VERSION,
  CLUSTER_VERSION,
  clusterPinned,
  isNewer,
  versionAtLeast,
} from "../../version";
import { connectAgent } from "./connect";
import type {
  ClusterAnswerRefusal,
  AgentConnection,
  ClusterForwarderTable,
  ClusterHostStatus,
  ClusterLeaderPins,
  ClusterNetworkReport,
  ClusterNetworkTable,
  ClusterZoneReport,
  FailoverImageHeld,
  FailoverImageHold,
  ProxyCertificateReport,
  ProxyRestartReport,
} from "./connection";
import type { SetClusterZoneRequest } from "../../agent/gen/agent";
import {
  AgentClusterForwardersUnsupportedError,
  AgentClusterImagesUnsupportedError,
  AgentClusterMemberUnsupportedError,
  AgentClusterNetworkUnsupportedError,
  AgentClusterUnsupportedError,
  AgentClusterZoneUnsupportedError,
  AgentTooOldError,
  CLUSTER_FORWARDERS_UNSUPPORTED_MESSAGE,
  CLUSTER_HOST_UNSUPPORTED_MESSAGE,
  CLUSTER_IMAGES_UNSUPPORTED_MESSAGE,
  CLUSTER_MEMBER_UNSUPPORTED_MESSAGE,
  ClusterLeaderTooOldError,
  ClusterReleaseUnavailableError,
} from "./errors";
import {
  CLUSTER_CAPABILITY,
  CLUSTER_FAILOVER_CAPABILITY,
  CLUSTER_FAILOVER_RESTORE_CAPABILITY,
  CLUSTER_FORWARDERS_CAPABILITY,
  CLUSTER_ANSWERS_CAPABILITY,
  CLUSTER_ANSWER_CERTIFICATES_CAPABILITY,
  CLUSTER_FORWARDERS_SERVICES_CAPABILITY,
  CLUSTER_HOST_CAPABILITY,
  CLUSTER_IMAGES_CAPABILITY,
  CLUSTER_NETWORK_CAPABILITY,
  CLUSTER_ROTATION_CAPABILITY,
  CLUSTER_ZONE_CAPABILITY,
  CLUSTER_ZONE_GEO_CAPABILITY,
  CLUSTER_STANDBY_CAPABILITY,
  CLUSTER_SUCCESSION_CAPABILITY,
} from "./hello-capabilities";

// Every leader call goes through connectAgent(serverId): the agent that supervises the leader is the only door (ADR-0043).
let pinOverride: { version: string; min: string } | null = null;

/** Stands in for package.json's `deplo.cluster` / `deplo.clusterMin`, unset until the first release. */
export function __setClusterPinForTest(
  pin: { version: string; min: string } | null,
): void {
  pinOverride = pin;
}

/** The cluster release this Deplo installs and the oldest it accepts (`deplo.cluster` / `deplo.clusterMin`). */
export function clusterPin(): { version: string; min: string } {
  return pinOverride ?? { version: CLUSTER_VERSION, min: CLUSTER_MIN_VERSION };
}
const pin = clusterPin;

async function onHost<T>(
  serverId: string,
  fn: (conn: AgentConnection) => Promise<T>,
): Promise<T> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_HOST_CAPABILITY))
      throw new AgentClusterUnsupportedError(CLUSTER_HOST_UNSUPPORTED_MESSAGE);
    return await fn(conn);
  } catch (e) {
    if (
      !(e instanceof AgentClusterUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    )
      throw new AgentClusterUnsupportedError(CLUSTER_HOST_UNSUPPORTED_MESSAGE);
    throw e;
  } finally {
    conn.close();
  }
}

/** Installs the pinned cluster binary on the server and runs it as the leader (and the relay, when asked); forward-only. */
export async function installClusterLeader(
  serverId: string,
  opts: { relay?: boolean } = {},
): Promise<{ version: string; running: boolean }> {
  const { version } = pin();
  if (!clusterPinned(version))
    throw new ClusterReleaseUnavailableError(
      "This Deplo has no cluster release to install yet.",
    );
  const { resolveClusterRelease, servedByDeplo } =
    await import("../../agent/release");
  const release = await resolveClusterRelease(version);
  if (!release)
    throw new ClusterReleaseUnavailableError(
      "Could not download the cluster release this Deplo installs from GitHub. Try again in a minute.",
    );
  const fromGitHub: Record<string, { url: string; sha256: string }> = {};
  for (const [arch, bin] of Object.entries(release.binaries))
    if (bin) fromGitHub[arch] = { url: bin.url, sha256: bin.sha256 };
  const binaries = servedByDeplo(fromGitHub, "deplo-cluster");
  return onHost(serverId, async (conn) => {
    const here = await conn.clusterStatus();
    if (here.installed && isNewer(here.version, release.version))
      throw new Error(
        `This server already runs cluster leader v${here.version}, newer than the v${release.version} this Deplo installs. Nothing to install.`,
      );
    return conn.installCluster(release.version, binaries, opts.relay ?? false);
  });
}

/** Stops the leader (and relay) on the server and deletes them. Nothing installed is not an error. */
export async function removeClusterLeader(
  serverId: string,
): Promise<{ removed: boolean }> {
  return onHost(serverId, (conn) => conn.removeCluster());
}

/** What the server runs: installed or not, running or not, which version. */
export async function clusterLeaderStatus(
  serverId: string,
): Promise<ClusterHostStatus> {
  return onHost(serverId, (conn) => conn.clusterStatus());
}

/** The one check before the leader is spoken to: installed, running, and not below `clusterMin`. */
async function assertLeaderUsable(
  conn: Pick<AgentConnection, "clusterStatus">,
): Promise<void> {
  const here = await conn.clusterStatus();
  if (!here.installed || !here.running)
    throw new Error(
      here.installed
        ? "The cluster leader on this server is not running."
        : "No cluster leader is installed on this server.",
    );
  const { min } = pin();
  if (!versionAtLeast(here.version, min))
    throw new ClusterLeaderTooOldError(here.version, min);
}

/** Every method the leader answers: a contract across three repos (DeploCloud/adr docs/agents/cluster-rollout.md, section 7). */
export type LeaderMethod =
  | "failover.move"
  | "leader.beat"
  | "leader.bundle.drop"
  | "leader.bundle.list"
  | "leader.bundle.put"
  | "leader.forget"
  | "leader.key"
  | "leader.roster"
  | "leader.snapshot"
  | "leader.standby"
  | "placement.place";

/**
 * One call to the leader on `serverId`, forwarded by its agent. A leader below `clusterMin` is refused. `sent` runs
 * once the call itself leaves: a failure before it never reached the leader.
 */
export async function callClusterLeader(
  serverId: string,
  method: LeaderMethod,
  payload: Uint8Array = new Uint8Array(),
  opts: { timeoutMs?: number; sent?: () => void } = {},
): Promise<Uint8Array> {
  return onHost(serverId, async (conn) => {
    await assertLeaderUsable(conn);
    opts.sent?.();
    return conn.clusterCall(method, payload, opts.timeoutMs);
  });
}

/**
 * The leader's event stream on `serverId` after `since`, one JSON line per item. The connection stays open until
 * the caller stops iterating. A leader below `clusterMin` is refused, as for a call.
 */
export async function* watchClusterLeader(
  serverId: string,
  since: number,
): AsyncGenerator<Uint8Array, void, unknown> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_HOST_CAPABILITY))
      throw new AgentClusterUnsupportedError(CLUSTER_HOST_UNSUPPORTED_MESSAGE);
    await assertLeaderUsable(conn);
    yield* conn.clusterWatch(since);
  } catch (e) {
    if (
      !(e instanceof AgentClusterUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    )
      throw new AgentClusterUnsupportedError(CLUSTER_HOST_UNSUPPORTED_MESSAGE);
    throw e;
  } finally {
    conn.close();
  }
}

/** One call to the relay on `serverId`, forwarded by its agent. */
export async function callClusterRelay(
  serverId: string,
  method: "relay.roster",
  payload: Uint8Array = new Uint8Array(),
): Promise<Uint8Array> {
  return onHost(serverId, async (conn) => {
    const here = await conn.clusterStatus();
    if (!here.installed || !here.running || !here.relay)
      throw new Error("No cluster relay is running on this server.");
    const { min } = pin();
    if (!versionAtLeast(here.version, min))
      throw new ClusterLeaderTooOldError(here.version, min);
    return conn.clusterCall(method, payload);
  });
}

export type MemberProbe = "ok" | "too_old" | "offline";

async function probe(
  serverId: string,
  capability: string,
): Promise<MemberProbe> {
  let conn: AgentConnection;
  try {
    conn = await connectAgent(serverId);
  } catch (e) {
    return e instanceof AgentTooOldError ? "too_old" : "offline";
  }
  try {
    const hello = await conn.hello();
    return hello.capabilities?.includes(capability) ? "ok" : "too_old";
  } catch {
    return "offline";
  } finally {
    conn.close();
  }
}

/** Whether the server's agent answers and can be a cluster member (Hello capability `cluster`). Never throws. */
export async function probeClusterMember(
  serverId: string,
): Promise<MemberProbe> {
  return probe(serverId, CLUSTER_CAPABILITY);
}

/** Whether the server's agent answers and can run a leader (Hello capability `cluster.host`). Never throws. */
export async function probeClusterHost(serverId: string): Promise<MemberProbe> {
  return probe(serverId, CLUSTER_HOST_CAPABILITY);
}

export type LeaderReach = "answers" | "outdated" | "away";

/** Whether the leader on the server answers calls, runs but is below `clusterMin`, or is away. Never throws. */
export async function clusterLeaderReach(
  serverId: string,
): Promise<LeaderReach> {
  try {
    const here = await clusterLeaderStatus(serverId);
    if (!here.installed || !here.running) return "away";
    return versionAtLeast(here.version, pin().min) ? "answers" : "outdated";
  } catch {
    return "away";
  }
}

/** Whether the leader on the server answers calls: it runs, at a version this Deplo accepts. Never throws. */
export async function clusterLeaderAnswers(serverId: string): Promise<boolean> {
  return (await clusterLeaderReach(serverId)) === "answers";
}

const FAILOVER_CAPABILITIES = [
  CLUSTER_FAILOVER_CAPABILITY,
  CLUSTER_FAILOVER_RESTORE_CAPABILITY,
  CLUSTER_STANDBY_CAPABILITY,
  CLUSTER_SUCCESSION_CAPABILITY,
];
// What each agent last said it can do; null is one that did not answer.
const probes = new Map<string, { caps: string[] | null; until: number }>();

/** Test seam: forget what each agent was last seen able to do. */
export function __forgetMemberProbes(): void {
  probes.clear();
}

async function memberCan(
  serverId: string,
  capability: string,
  unknown = true,
): Promise<boolean> {
  let seen = probes.get(serverId);
  if (!seen || seen.until <= Date.now()) {
    let caps: string[] | null = null;
    try {
      const conn = await connectAgent(serverId);
      try {
        caps = (await conn.hello()).capabilities ?? [];
      } finally {
        conn.close();
      }
    } catch {
      // unknown: asked again in a minute
    }
    // An agent never loses a capability, so one that has them all is kept; anything less is asked again.
    const all = FAILOVER_CAPABILITIES.every((c) => caps?.includes(c));
    seen = { caps, until: all ? Infinity : Date.now() + 60_000 };
    probes.set(serverId, seen);
  }
  return seen.caps ? seen.caps.includes(capability) : unknown;
}

/** Whether its agent pre-votes and gives each epoch to one leader (Hello `cluster.succession`); no answer is no. */
export const memberSucceeds = (serverId: string): Promise<boolean> =>
  memberCan(serverId, CLUSTER_SUCCESSION_CAPABILITY, false);

/**
 * Whether the member's agent can start a workload its leader moves to it (Hello `cluster.failover`).
 * An agent that does not answer counts as able: the leader believes only a member that says it started.
 */
export const memberTakesOver = (serverId: string): Promise<boolean> =>
  memberCan(serverId, CLUSTER_FAILOVER_CAPABILITY);

/** Whether it can also restore a backup first (Hello `cluster.failover.restore`); no answer counts as able, as above. */
export const memberRestores = (serverId: string): Promise<boolean> =>
  memberCan(serverId, CLUSTER_FAILOVER_RESTORE_CAPABILITY);

/** Whether it can hold a database's standby copy and promote it (Hello `cluster.standby`); no answer counts as able, as above. */
export const memberKeepsStandby = (serverId: string): Promise<boolean> =>
  memberCan(serverId, CLUSTER_STANDBY_CAPABILITY);

/** Makes the server's agent a cluster party that dials every relay it knows, or stops it (ADR-0044). */
export async function setClusterMember(
  serverId: string,
  member: boolean,
  relays: string[] = [],
  pins?: ClusterLeaderPins,
): Promise<{ member: boolean; relayLinks: number }> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_CAPABILITY))
      throw new AgentClusterMemberUnsupportedError(
        CLUSTER_MEMBER_UNSUPPORTED_MESSAGE,
      );
    return await conn.setClusterMember(member, relays, pins);
  } catch (e) {
    if (
      !(e instanceof AgentClusterMemberUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    )
      throw new AgentClusterMemberUnsupportedError(
        CLUSTER_MEMBER_UNSUPPORTED_MESSAGE,
      );
    throw e;
  } finally {
    conn.close();
  }
}

/** Hands one member the names it holds and the streams it serves for its cluster's Environments (#200). */
export async function setClusterForwarders(
  serverId: string,
  table: ClusterForwarderTable,
): Promise<{
  held: number;
  served: number;
  answerRefusals: ClusterAnswerRefusal[];
  proxyRestarts: ProxyRestartReport[];
}> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_FORWARDERS_CAPABILITY))
      throw new AgentClusterForwardersUnsupportedError(
        CLUSTER_FORWARDERS_UNSUPPORTED_MESSAGE,
      );
    // An older agent refuses a whole table with a service's name in it: it gets the rest, as before.
    const services = hello.capabilities.includes(
      CLUSTER_FORWARDERS_SERVICES_CAPABILITY,
    );
    // An older agent would drop the answers without a word: it is never sent them.
    const answers = hello.capabilities.includes(CLUSTER_ANSWERS_CAPABILITY)
      ? {}
      : {
          answers: [],
          serveAnswers: [],
          answerPort: 0,
          answerMaxConns: 0,
          answerMaxWaiting: 0,
        };
    return await conn.setClusterForwarders(
      services
        ? { ...table, ...answers }
        : {
            ...table,
            ...answers,
            hold: table.hold.filter((h) => !h.service),
            serve: table.serve.filter((s) => !s.service),
          },
    );
  } catch (e) {
    if (
      !(e instanceof AgentClusterForwardersUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    )
      throw new AgentClusterForwardersUnsupportedError(
        CLUSTER_FORWARDERS_UNSUPPORTED_MESSAGE,
      );
    throw e;
  } finally {
    conn.close();
  }
}

/**
 * The newest certificate the server's proxy serves for each hostname, keyless where `known` names its digest; null from
 * an agent that cannot read its proxy's store (ADR-0048).
 */
export async function readProxyCertificates(
  serverId: string,
  hosts: string[],
  known: Record<string, string>,
): Promise<ProxyCertificateReport[] | null> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_ANSWER_CERTIFICATES_CAPABILITY))
      return null;
    return await conn.readProxyCertificates(hosts, known);
  } finally {
    conn.close();
  }
}

/** Puts one server on its cluster's network, or takes it off with no peers (ADR-0047). */
export async function setClusterNetwork(
  serverId: string,
  table: ClusterNetworkTable,
): Promise<ClusterNetworkReport> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_NETWORK_CAPABILITY))
      throw new AgentClusterNetworkUnsupportedError(
        "The server agent on this server is too old for its cluster's private network.",
      );
    return await conn.setClusterNetwork(table);
  } finally {
    conn.close();
  }
}

/** Hands one server its cluster's key rotations (ADR-0050); refused before the RPC when its agent is too old. */
export async function setClusterRotations(
  serverId: string,
  clusterId: string,
  rotations: { from: string; to: string }[],
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_ROTATION_CAPABILITY))
      throw new Error(
        "The server agent on this server is too old to keep a key rotation.",
      );
    await conn.setClusterRotations(clusterId, rotations);
  } finally {
    conn.close();
  }
}

/**
 * Hands a member its cluster's DNS zones (ADR-0049); refused before the RPC when its agent is too old. The release's
 * location table follows when the agent places visitors (`dns.geo`) and holds another one.
 */
export async function setClusterZone(
  serverId: string,
  table: SetClusterZoneRequest,
  geo?: { sha256: string; tableGz: Buffer } | null,
): Promise<ClusterZoneReport> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_ZONE_CAPABILITY))
      throw new AgentClusterZoneUnsupportedError(
        "The server agent on this server is too old to answer for the cluster's DNS zone.",
      );
    const report = await conn.setClusterZone(table);
    if (
      geo &&
      table.zones.length > 0 &&
      report.geoSha256 !== geo.sha256 &&
      hello.capabilities.includes(CLUSTER_ZONE_GEO_CAPABILITY)
    ) {
      try {
        report.geoSha256 = (
          await conn.setGeoTable(geo.sha256, geo.tableGz)
        ).sha256;
      } catch (e) {
        // The zone still answers, every healthy server to everyone; the next pass hands the table again.
        console.warn(
          `[cluster-zone] ${serverId}: the location table was not taken: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    return report;
  } finally {
    conn.close();
  }
}

export type ImageCopyResult = {
  alreadyPresent: boolean;
  bytes: number;
  /** Older releases the target removed to keep the last ones. */
  pruned: string[];
};

async function onImages<T>(
  serverId: string,
  fn: (conn: AgentConnection) => Promise<T>,
): Promise<T> {
  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CLUSTER_IMAGES_CAPABILITY))
      throw new AgentClusterImagesUnsupportedError(
        CLUSTER_IMAGES_UNSUPPORTED_MESSAGE,
      );
    return await fn(conn);
  } catch (e) {
    if (
      !(e instanceof AgentClusterImagesUnsupportedError) &&
      (e as Partial<ServiceError> | null)?.code === GrpcStatus.UNIMPLEMENTED
    )
      throw new AgentClusterImagesUnsupportedError(
        CLUSTER_IMAGES_UNSUPPORTED_MESSAGE,
      );
    throw e;
  } finally {
    conn.close();
  }
}

/** Asks the agent of the server holding `imageRef` to send it to the member with that certificate (ADR-0044). */
export function copyClusterImage(
  sourceServerId: string,
  imageRef: string,
  targetFingerprint: string,
  keep: number,
): Promise<ImageCopyResult> {
  return onImages(sourceServerId, (conn) =>
    conn.copyClusterImage(imageRef, targetFingerprint, keep),
  );
}

/** The registry images a member keeps ready for a failover; it pulls what it lacks, one at a time (`cluster.failover.images`). */
export function holdFailoverImages(
  serverId: string,
  images: FailoverImageHold[],
): Promise<FailoverImageHeld[]> {
  return onImages(serverId, (conn) => conn.holdFailoverImages(images));
}

/** Tells the target to accept that one image from the source's certificate: a member takes no image it was not told of. */
export function expectClusterImage(
  targetServerId: string,
  imageRef: string,
  sourceFingerprint: string,
  keep: number,
): Promise<void> {
  return onImages(targetServerId, (conn) =>
    conn.expectClusterImage(imageRef, sourceFingerprint, keep),
  );
}
