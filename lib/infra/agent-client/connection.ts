import "server-only";

import type {
  ClusterZoneCertificateState,
  HelloResponse,
  HostMetrics,
  ContainerStat,
  MetricsStreamRequest,
  MetricsSample,
  DeployRequest,
  DeployEvent,
  ReattachRequest,
  BackupRequest,
  BackupEvent,
  RestoreRequest,
  RestoreEvent,
  S3Target,
  StoreTarget,
  RestoreChunk_Header,
  ClaimServerRequest,
  ClaimServerResponse,
  DockerCleanupRequest,
  DockerCleanupResponse,
  InventoryCandidateResponse,
  InventoryImageResponse,
  ListWorkloadImagesResponse,
  CaptureScreenshotRequest,
  CaptureScreenshotResponse,
  HostInfoRequest,
  HostInfoResponse,
  SetTimezoneRequest,
  TraefikConfigRequest,
  TraefikConfigResponse,
  RestartControlPlaneRequest,
  RestartControlPlaneResponse,
  UpdateControlPlaneRequest,
  UpdateControlPlaneResponse,
  LinkAddresses,
  SetClusterZoneRequest,
} from "../../agent/gen/agent";
export type {
  HostInfoResponse,
  TraefikConfigResponse,
  RestartControlPlaneResponse,
  UpdateControlPlaneResponse,
} from "../../agent/gen/agent";
import type { AttachHandle } from "../../attach/types";

/** The cluster's replicated Apps, as one member is handed them (ADR-0046). */
export interface ClusterReplicaTable {
  clusterId: string;
  members: { serverId: string; fingerprint: string }[];
  entries: {
    appId: string;
    slug: string;
    volumeNames: string[];
    includeFiles: boolean;
    /** Why the member keeps its copy whole and idle for now (the copy queue); empty or absent receives. */
    hold?: string;
  }[];
}

/** How one App's replication stands on one member, as its agent reads it. */
export interface ClusterReplicaReport {
  appId: string;
  role: "sending" | "receiving" | "idle";
  connected: boolean;
  streams: number;
  synced: boolean;
  appliedAt: string;
  bytes: number;
  error: string;
  fromServerId: string;
  /** A relay, so Deplo, carries its stream. */
  relayed?: boolean;
  /** What the copy takes on this member's disk; 0 from an agent that does not say. */
  diskBytes?: number;
  /** On its sender's clock: the copy holds every change the sender saw before it; empty while it has not said. */
  caughtUpAt?: string;
  /** This agent's clock as it answered: a sender's, what its copies' `caughtUpAt` is read against. */
  clock?: string;
}

/** One server's place on its cluster's network (ADR-0047): its tunnel address and every other server of the cluster. */
export interface ClusterNetworkTable {
  clusterId: string;
  address: string;
  /** This server's network key, replaced before it answers: a caught copy holds it (Hello network.rekey). */
  retirePublicKey?: string;
  /** Make a next network key and say it, changing nothing yet (Hello network.rotate). */
  nextKey?: boolean;
  /** Switch to that next key in place, once every peer holds it as this server's next one. */
  rotateToPublicKey?: string;
  peers: {
    fingerprint: string;
    publicKey: string;
    address: string;
    endpoints: string[];
    /** The key that peer is about to switch to. */
    nextPublicKey?: string;
  }[];
}

/** What a server's agent says back: its key and port, its own addresses, and how it reaches each peer. */
export interface ClusterNetworkReport {
  publicKey: string;
  /** The next key it made at `nextKey`, until it switches to it; empty otherwise. */
  nextPublicKey?: string;
  port: number;
  addresses: string[];
  peers: { fingerprint: string; path: "direct" | "relay" | "none" }[];
}

/** How a member answers for its cluster's DNS zone (ADR-0049), as its agent says after taking the table. */
export interface ClusterZoneReport {
  /** "address:53" for each address it answers on. */
  listening: string[];
  problem: string;
  state: string;
  /** The members it names now, by certificate. */
  answering: string[];
  heard: number;
  /** The location table it places visitors with (ADR-0049 phase 2), by digest; "" for none. */
  geoSha256: string;
  /** How each zone certificate stands there (phase 3); a pair only when it holds another than Deplo's. */
  certificates?: ClusterZoneCertificateState[];
}

/** What one cluster member is handed to run its name forwarders (#200). */
export interface ClusterForwarderTable {
  clusterId: string;
  /** Every member of the cluster: server id and certificate fingerprint. */
  members: { serverId: string; fingerprint: string }[];
  /** The names this member holds on its Environments' networks, for workloads that run on another member. */
  hold: {
    network: string;
    kind: "app" | "database";
    workloadId: string;
    name: string;
    port: number;
    /** A compose service's name; empty for a whole App or a database. */
    service: string;
  }[];
  /** The workloads placed here that other members of their Environment may reach. */
  serve: {
    network: string;
    kind: "app" | "database";
    workloadId: string;
    port: number;
    sourceFingerprints: string[];
    service: string;
  }[];
  /** The Apps whose domains answer on every server, and how this member's proxy passes them on (ADR-0048). */
  answers?: {
    appId: string;
    routes: string;
    tlsPort: number;
    webPort: number;
  }[];
  /** The Apps whose passed-on domains this member answers while it runs them. */
  serveAnswers?: string[];
  /** The proxy's internal entrypoint, on its own loopback. */
  answerPort?: number;
  /** Per server: passed-on connections carried at once (a quarter may wait), and how many wait for one App. */
  answerMaxConns?: number;
  answerMaxWaiting?: number;
  /** The newest proxy restart Deplo has recorded: the member forgets those up to it. */
  proxyRestartsSeenMs?: number;
}

/** A restart of a member's proxy made so that a certificate's renewal can happen (ADR-0048). */
export interface ProxyRestartReport {
  atUnixMs: number;
  hosts: string[];
  /** It ran at once: no quiet hour was left before the renewal window. */
  urgent: boolean;
  /** It took a moved App's certificate out of the store, so this server never renews it. */
  dropped?: boolean;
  /** The certificate it took out was a zone's, now served from Deplo's copy here (ADR-0049 phase 3). */
  zone?: boolean;
}

/** A certificate a proxy serves for the hostnames in `hosts`; `keyPem` is empty when Deplo already holds it. */
export interface ProxyCertificateReport {
  hosts: string[];
  certPem: string;
  keyPem: string;
  sha256: string;
  notAfterUnixMs: number;
}

/** Connections a member turned away since its last table: `appId` empty, past its own cap; set, past that App's. */
export interface ClusterAnswerRefusal {
  appId: string;
  count: number;
  firstUnixMs: number;
  lastUnixMs: number;
  cap: number;
  /** A server's waiting cap rather than its connection cap; absent from an agent before them. */
  waiting?: boolean;
  /** The connection cap was this server's memory, lower than the cluster's. */
  memory?: boolean;
}

export interface AgentProbeHttpRequest {
  appId: string;
  slug: string;
  service: string;
  port: number;
  path: string;
  host: string;
  maxBytes: number;
}

export interface AgentProbeHttpResult {
  status: number;
  contentType: string;
  body: Buffer;
  truncated: boolean;
  location: string;
}

export interface AgentConsoleInstance {
  name: string;
  service: string;
  image: string;
  running: boolean;
  exposed: boolean;
  user: string;
  workdir: string;
  openStdin: boolean;
  tty: boolean;
  state: string;
  // "" when the image has no healthcheck, and from an agent older than the field - never read it as healthy.
  health: string;
  restartCount: number;
  startedAtUnix: number;
  // The restart rule's last probe: "starting" | "answering" | "not_answering", "" when none (or an older agent).
  answer?: string;
}
export interface AgentFileEntry {
  path: string;
  name: string;
  kind: string;
  size: number;
  modifiedAt: string;
}
export interface AgentFileContent {
  path: string;
  text: string | null;
  size: number;
  reason: "binary" | "too-large" | null;
}
export interface AgentExecResult {
  stdout: string;
  stderr: string;
  code: number;
  rawMode: boolean;
}

export interface AgentStartJobRequest {
  projectId: string;
  container: string;
  image: string;
  shell: string;
  command: string;
  timeoutSeconds: number;
  workdir: string;
  user: string;
  // The NAME rides argv, the VALUE the docker client's own env, so a secret is never readable from ps.
  env: { name: string; value: string }[];
}

export interface AgentJobStatus {
  found: boolean;
  running: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The server stopped it itself when its cluster lease ran out. */
  fenced: boolean;
}

export interface DroppedEntries {
  links: number;
  special: number;
  names: string[];
}

export interface FollowLogsOptions {
  sinceUnix?: number;
  untilUnix?: number;
  timestamps?: boolean;
}

export interface ClusterHostStatus {
  installed: boolean;
  running: boolean;
  version: string;
  relay: boolean;
  /** Needs `cluster`: whether this agent is a cluster member, and how many relays hold its connection. */
  member: boolean;
  relayLinks: number;
}

/** The cluster a member is in and the certificates that may lead it: an order from anyone else is refused. */
export type ClusterLeaderPins = { clusterId: string; leaders: string[] };

export interface AgentConnection {
  hello(timeoutMs?: number): Promise<HelloResponse>;
  metrics(dataDir?: string): Promise<HostMetrics>;
  containerStats(
    projectId: string,
    containers: string[],
  ): Promise<ContainerStat[]>;
  streamMetrics(
    req: MetricsStreamRequest,
  ): AsyncGenerator<MetricsSample, void, unknown>;
  deploy(req: DeployRequest): AsyncGenerator<DeployEvent, void, unknown>;
  // Needs the `deploy.context_stream` capability; the context goes up in chunks.
  deployStream(
    req: DeployRequest,
    context: AsyncIterable<Buffer>,
  ): AsyncGenerator<DeployEvent, void, unknown>;
  reattach(req: ReattachRequest): AsyncGenerator<DeployEvent, void, unknown>;
  stopStack(
    slug: string,
    services?: string[],
  ): Promise<{ ok: boolean; error: string }>;
  startStack(slug: string): Promise<{ ok: boolean; error: string }>;
  destroyStack(
    slug: string,
    removeVolumes?: boolean,
    reclaimVolumes?: string[],
    /** A deleted App's set-aside copies go too (capability `teardown.set-aside`). */
    dropSetAside?: boolean,
  ): Promise<{ ok: boolean; error: string }>;
  reroute(req: {
    slug: string;
    composeYaml: string;
    env: Record<string, string>;
    mounts: { path: string; content: string }[];
    network: string;
    composeUpArgs?: string[];
    // Needs `reroute.pull`; without it the agent pulls only missing images.
    pullImages?: boolean;
    // Needs `reroute.services`; without it the agent brings the whole stack up.
    services?: string[];
  }): Promise<{ ok: boolean; error: string }>;
  renewalCsr(): Promise<{ csrPem: string }>;
  installRenewedCert(req: {
    certPem: string;
    caPem: string;
  }): Promise<{ ok: boolean; error: string }>;
  exportVolume(volumeName: string): AsyncGenerator<Buffer, void, unknown>;
  volumeUsage(volumeNames: string[]): Promise<Map<string, number>>;
  /** What the volumes hold together, and their biggest file: a copy rebuilding it holds it twice meanwhile. */
  volumeSizes(
    volumeNames: string[],
  ): Promise<{ bytes: number; largest: number }>;
  /** The dated copies a returning cluster member set aside of these volumes (Hello `volumes.set-aside`). */
  setAsideCopies(of: string[]): Promise<SetAsideCopy[]>;
  removeSetAside(volumeName: string): Promise<{ ok: boolean; error: string }>;
  /** Copies these volumes of a stack aside under dated names; an absent one is skipped (Hello `volumes.newest-wins`). */
  setAside(slug: string, volumeNames: string[]): Promise<SetAsideCopy[]>;
  importVolume(
    volumeName: string,
    wipeFirst: boolean,
    chunks: AsyncIterable<Buffer>,
    /** Writes a new set-aside copy of this volume instead (Hello `volumes.newest-wins`). */
    asideOf?: string,
  ): Promise<{
    ok: boolean;
    error: string;
    bytesWritten: number;
    sha256: string;
    dropped: DroppedEntries;
  }>;
  exportHostPath(
    path: string,
    allowFile?: boolean,
  ): AsyncGenerator<Buffer, void, unknown>;
  importHostPath(
    path: string,
    wipeFirst: boolean,
    chunks: AsyncIterable<Buffer>,
    file?: boolean,
  ): Promise<{
    ok: boolean;
    error: string;
    bytesWritten: number;
    sha256: string;
    dropped: DroppedEntries;
  }>;
  /** `source`: the app's checkout of a stack built from its source, not its files dir (`files.source`). */
  exportFiles(
    slug: string,
    source?: boolean,
  ): AsyncGenerator<Buffer, void, unknown>;
  importFiles(
    slug: string,
    wipeFirst: boolean,
    chunks: AsyncIterable<Buffer>,
    source?: boolean,
  ): Promise<{ ok: boolean; error: string }>;
  exportImage(
    imageRef: string,
    removeAfter: boolean,
  ): AsyncGenerator<Buffer, void, unknown>;
  importImage(
    imageRef: string,
    chunks: AsyncIterable<Buffer>,
  ): Promise<{ ok: boolean; error: string; bytesWritten: number }>;
  /** `lastRanMs` / `running`: when a container of it last ran (Hello `volumes.newest-wins`; 0 from an older agent). */
  readStack(slug: string): Promise<{
    exists: boolean;
    yaml: string;
    lastRanMs?: number;
    running?: boolean;
  }>;
  checkPort(port: number): Promise<{ available: boolean; reason: string }>;
  probeHttp(req: AgentProbeHttpRequest): Promise<AgentProbeHttpResult>;
  selfUpdate(
    version: string,
    binaries: Record<string, { url: string; sha256: string }>,
  ): Promise<{ version: string; restarting: boolean }>;
  selfUninstall(deadlineMs?: number): Promise<string[]>;
  // Need `cluster.host` (ADR-0043): the agent runs the deplo-cluster binary and forwards calls to it.
  installCluster(
    version: string,
    binaries: Record<string, { url: string; sha256: string }>,
    relay: boolean,
  ): Promise<{ version: string; running: boolean }>;
  removeCluster(): Promise<{ removed: boolean }>;
  clusterStatus(): Promise<ClusterHostStatus>;
  clusterCall(
    method: string,
    payload: Uint8Array,
    timeoutMs?: number,
  ): Promise<Uint8Array>;
  /** The leader's event stream after `since`, one JSON line per item, until the caller stops iterating (#195). */
  clusterWatch(since: number): AsyncGenerator<Uint8Array, void, unknown>;
  // Needs `cluster` (ADR-0044): the agent dials every relay it knows and never listens.
  setClusterMember(
    member: boolean,
    relays: string[],
    pins?: ClusterLeaderPins,
  ): Promise<{ member: boolean; relayLinks: number }>;
  /** Needs `cluster.failover.images`: the registry images this member keeps ready for a failover; replaces the list. */
  holdFailoverImages(images: FailoverImageHold[]): Promise<FailoverImageHeld[]>;
  /** Tells this member to accept one image from one member's certificate; it refuses any other image stream. */
  expectClusterImage(
    imageRef: string,
    sourceFingerprint: string,
    keep: number,
  ): Promise<void>;
  /** Needs `volume-copy.member`: tells this member to take one volume from one member's certificate, once. */
  expectClusterVolume(
    volumeName: string,
    wipeFirst: boolean,
    sourceFingerprint: string,
  ): Promise<void>;
  /** Needs `volume-copy.member`: copies a volume to that member; path "none" when nothing joins them. */
  sendClusterVolume(
    volumeName: string,
    targetFingerprint: string,
  ): Promise<{
    bytes: number;
    sha256: string;
    path: string;
    missing: boolean;
  }>;
  /** Needs `backup-store.member`: tells this member to keep one backup from one member's certificate, once. */
  expectClusterBackup(
    store: StoreTarget,
    sourceFingerprint: string,
  ): Promise<void>;
  /** Needs `backup-store.fetch`: tells this member that one member reads one backup from its store, once. */
  expectClusterFetch(
    store: StoreTarget,
    readerFingerprint: string,
  ): Promise<void>;
  // Needs `cluster.images` (ADR-0044): send a built image to one member, which prunes older releases.
  copyClusterImage(
    imageRef: string,
    targetFingerprint: string,
    keep: number,
  ): Promise<{ alreadyPresent: boolean; bytes: number; pruned: string[] }>;
  // Needs `cluster.forwarders` (#200): the names this member holds and the streams it serves; the full set.
  setClusterForwarders(table: ClusterForwarderTable): Promise<{
    held: number;
    served: number;
    answerRefusals: ClusterAnswerRefusal[];
    proxyRestarts: ProxyRestartReport[];
  }>;
  // Needs `cluster.answers.certificates` (ADR-0048): the newest pair this proxy serves for each hostname.
  readProxyCertificates(
    hosts: string[],
    known: Record<string, string>,
  ): Promise<ProxyCertificateReport[]>;
  // Needs `cluster.network` (ADR-0047): this server's place on its cluster's network; no peers takes it off.
  setClusterNetwork(table: ClusterNetworkTable): Promise<ClusterNetworkReport>;
  // Needs `cluster.rotation` (ADR-0050): the key rotations of the cluster's servers; none forgets them.
  setClusterRotations(
    clusterId: string,
    rotations: { from: string; to: string }[],
  ): Promise<{ rotations: number }>;
  // Needs `dns.zone` (ADR-0049): the zones delegated to its cluster; none stops it answering for the cluster.
  setClusterZone(table: SetClusterZoneRequest): Promise<ClusterZoneReport>;
  // Needs `dns.geo`: the release's location table, gzip'd, named by the digest of the table itself.
  setGeoTable(
    sha256: string,
    tableGz: Buffer,
  ): Promise<{ sha256: string; release: number }>;
  // Needs `cluster.replicas` (ADR-0046): the full set of replicated Apps, and how each copy here stands.
  setClusterReplicas(table: ClusterReplicaTable): Promise<{ entries: number }>;
  clusterReplicaStatus(): Promise<ClusterReplicaReport[]>;
  // Needs `cluster.replicas.move`: the copy here takes a moved App's last changes from the member it left, and becomes its data.
  promoteClusterReplica(
    appId: string,
    fromServerId: string,
  ): Promise<{ bytes: number }>;
  /** Replaces the panel addresses the agent links to; it answers with the pair it kept. */
  setLinkAddresses(pair: LinkAddresses): Promise<LinkAddresses>;
  /** Closes the agent's own port for good; it takes this over its agent link only (ADR-0040). */
  stopListening(): Promise<void>;
  /** Needs `address.prove`: what tells this server's proxy apart, so a proxy restart sees it answer again. */
  proveAddresses(echoUrl: string): Promise<{
    proxyCertificateSha256: string;
    trafficAddresses: string[];
    dnsIdent: string;
  }>;
  /** Needs `panel.claim` (ADR-0050): this Deplo's clusters; the agent sets aside what another Deplo left. */
  claimServer(req: ClaimServerRequest): Promise<ClaimServerResponse>;
  dockerCleanup(req: DockerCleanupRequest): Promise<DockerCleanupResponse>;
  // Needs `image-inventory` (ADR-0038).
  listWorkloadImages(): Promise<ListWorkloadImagesResponse>;
  inventoryImage(imageId: string): Promise<InventoryImageResponse>;
  // Needs `image-inventory.candidate`: pulls repository@digest, reads it, removes it if unused.
  inventoryCandidate(
    imageRef: string,
    currentImageId: string,
  ): Promise<InventoryCandidateResponse>;
  // Needs `screenshot` (ADR-0039).
  captureScreenshot(
    req: CaptureScreenshotRequest,
  ): Promise<CaptureScreenshotResponse>;

  hostInfo(req: HostInfoRequest): Promise<HostInfoResponse>;
  setTimezone(req: SetTimezoneRequest): Promise<HostInfoResponse>;
  traefikConfig(req: TraefikConfigRequest): Promise<TraefikConfigResponse>;
  restartControlPlane(
    req: RestartControlPlaneRequest,
  ): Promise<RestartControlPlaneResponse>;
  updateControlPlane(
    req: UpdateControlPlaneRequest,
  ): Promise<UpdateControlPlaneResponse>;

  /** The signal cancels the call: the agent then stops the copy and the App runs again. */
  backup(
    req: BackupRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<BackupEvent, void, unknown>;
  restore(req: RestoreRequest): AsyncGenerator<RestoreEvent, void, unknown>;
  s3Check(s3: S3Target): Promise<{ ok: boolean; error: string }>;
  s3Delete(
    s3: S3Target,
    prefix?: boolean,
  ): Promise<{ ok: boolean; error: string; deleted: number }>;

  storeCheck(store: StoreTarget): Promise<{
    ok: boolean;
    error: string;
    freeBytes: number;
    totalBytes: number;
    root: string;
  }>;
  storeDelete(
    store: StoreTarget,
    prefix?: boolean,
  ): Promise<{ ok: boolean; error: string; deleted: number }>;
  readStoreFile(
    target: { store?: StoreTarget; s3?: S3Target },
    ageIdentity?: string,
    expectedSha256?: string,
  ): AsyncGenerator<Buffer, void, unknown>;
  writeStoreFile(
    store: StoreTarget,
    overwrite: boolean,
    chunks: AsyncIterable<Buffer>,
    signal?: AbortSignal,
    /** What the source sent, read once every chunk is written: the destination keeps nothing else. */
    sealedBy?: () => { sizeBytes: number; sha256: string },
  ): Promise<{
    ok: boolean;
    error: string;
    bytesWritten: number;
    sha256: string;
  }>;
  restoreFrom(
    header: RestoreChunk_Header,
    chunks: AsyncIterable<Buffer>,
  ): AsyncGenerator<RestoreEvent, void, unknown>;

  inspect(
    slug: string,
  ): Promise<{ exists: boolean; running: boolean; state: string }>;
  followLogs(
    appId: string,
    container: string,
    tail: number,
    opts?: FollowLogsOptions,
  ): AttachHandle;
  attach(
    appId: string,
    container: string,
    tty: boolean,
    cols: number,
    rows: number,
  ): AttachHandle;
  listInstances(
    appId: string,
    slug: string,
    exposeService: string,
  ): Promise<AgentConsoleInstance[]>;
  exec(
    appId: string,
    container: string,
    command: string,
    image: string,
  ): Promise<AgentExecResult>;
  shellLabel(appId: string, container: string, image: string): Promise<string>;

  startJob(req: AgentStartJobRequest): Promise<string>;
  pollJob(jobId: string): Promise<AgentJobStatus>;
  killJob(jobId: string): Promise<boolean>;

  listFiles(slug: string, path: string): Promise<AgentFileEntry[]>;
  readFile(slug: string, path: string): Promise<AgentFileContent>;
  writeFile(
    slug: string,
    path: string,
    content: string,
  ): Promise<AgentFileEntry>;
  filesExist(slug: string): Promise<boolean>;
  deleteFile(slug: string, path: string): Promise<void>;

  close(): void;
}

/** One dated copy of a volume, kept on the server it was set aside on. */
export interface SetAsideCopy {
  volumeName: string;
  of: string;
  atMs: number;
  bytes: number;
}

/** A registry image a member keeps for a failover, and its size where it is held (0 unknown). */
export interface FailoverImageHold {
  imageRef: string;
  bytes: number;
}

export interface FailoverImageHeld extends FailoverImageHold {
  held: boolean;
  error: string;
}
