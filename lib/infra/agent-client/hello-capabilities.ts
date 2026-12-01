import "server-only";

import { CleanupScope } from "../../agent/gen/agent";

export const NETWORK_CAPABILITY = "deploy.network";

export const BACKUP_CAPABILITY = "backup";

export const BACKUP_STORE_CAPABILITY = "backup-store";

// A relayed backup is kept only when a trailer naming its size and digest matches what landed (ADR-0043).
export const BACKUP_STORE_SEALED_CAPABILITY = "backup-store.sealed";

// A backup goes member to member over the cluster's private network, not through Deplo (ADR-0047).
export const BACKUP_STORE_MEMBER_CAPABILITY = "backup-store.member";

// A restore reads a backup kept on another member straight from it, not through Deplo (ADR-0043).
export const BACKUP_STORE_FETCH_CAPABILITY = "backup-store.fetch";

// A move copies a volume member to member over the cluster's private network (ADR-0047).
export const VOLUME_COPY_MEMBER_CAPABILITY = "volume-copy.member";

export const BACKUP_ENCRYPT_S3_CAPABILITY = "backup-encrypt-s3";

export const BACKUP_S3_ARGS_CAPABILITY = "backup-s3-args";

export const BACKUP_S3_READ_CAPABILITY = "backup-s3-read";

// Hard gate: with it the agent takes only DATA from an outside-the-fleet artifact, never its compose/env/mounts.
export const BACKUP_UNTRUSTED_CONFIG_CAPABILITY = "backup-untrusted-config";

// A Redis that runs append-only reloads the append-only file after a restore, so an older agent restores into a dataset that comes back empty.
export const BACKUP_REDIS_AOF_CAPABILITY = "backup.redis-aof";

// A Postgres base backup, its change log, and the restore that replays both (#203).
export const POSTGRES_ARCHIVE_CAPABILITY = "backup.postgres-archive";

// The agent starts a whole compose stack beside the live one and swaps only once every service is ready.
export const STACK_OVERLAP_CAPABILITY = "deploy.overlap.stack";

export const CRON_CAPABILITY = "cron";

export const METRICS_STREAM_CAPABILITY = "metrics-stream";

export const COMPOSE_PROJECTDIR_CAPABILITY = "deploy.compose.projectdir";

export const LOGS_TIMERANGE_CAPABILITY = "logs.timerange";

export const VOLUME_USAGE_CAPABILITY = "volume-usage";

export const SELF_UPDATE_CAPABILITY = "self-update";

export const SELF_UNINSTALL_CAPABILITY = "self-uninstall";

export const DOCKER_CLEANUP_CAPABILITY = "docker-cleanup";

export const CLEANUP_SAFE_PRUNE_CAPABILITY = "cleanup.safe-prune";

export const CLEANUP_KEEP_PER_SLUG_CAPABILITY = "cleanup.keep-per-slug";

// An agent answers an unknown scope with INVALID_ARGUMENT, which fails the whole sweep.
export const CLEANUP_SCOPE_CAPABILITY: Partial<Record<CleanupScope, string>> = {
  [CleanupScope.CLEANUP_SCOPE_LEFTOVER_APP_FILES]: "cleanup.leftover-files",
  [CleanupScope.CLEANUP_SCOPE_LEFTOVER_NETWORKS]: "cleanup.leftover-networks",
  [CleanupScope.CLEANUP_SCOPE_ORPHAN_VOLUMES]: "cleanup.orphan-volumes",
  [CleanupScope.CLEANUP_SCOPE_UNUSED_PULLED_IMAGES]:
    CLEANUP_SAFE_PRUNE_CAPABILITY,
};

export const HOSTOPS_CAPABILITY = "hostops";

export const CONTROL_PLANE_UPDATE_CAPABILITY = "control-plane.update";

// An older agent refuses any version that is not x.y.z, so a canary would fail at the host.
export const CONTROL_PLANE_UPDATE_CANARY_CAPABILITY =
  "control-plane.update.canary";

// Developer mode: the agent builds Deplo from a commit, then installs it.
export const CONTROL_PLANE_UPDATE_COMMIT_CAPABILITY =
  "control-plane.update.commit";

// Without it StopStack can only stop a WHOLE stack, so the restart-loop guard leaves a multi-service stack alone.
export const STOP_SERVICES_CAPABILITY = "stack.stop-services";

// Without it Hello's public_addresses is empty for want of the field, not for want of an address.
export const HOST_ADDRESSES_CAPABILITY = "host.addresses";

// Without it the agent ignores files_bind_sources and mounts a link out of the app's files as-is.
export const FILES_BIND_CHECK_CAPABILITY = "deploy.files-bind-check";

// ADR-0038: ListWorkloadImages + InventoryImage, the package read behind Security updates.
export const IMAGE_INVENTORY_CAPABILITY = "image-inventory";
// InventoryCandidate: a newer build is read before Update is offered.
export const IMAGE_CANDIDATE_CAPABILITY = "image-inventory.candidate";
// The package list marks build-only packages and who pulls each in (lockfile graph).
export const IMAGE_DEPS_CAPABILITY = "image-inventory.deps";
// It also marks the packages the app's package.json names, and follows bun.lock's peers.
export const IMAGE_DIRECT_CAPABILITY = "image-inventory.direct";

export const DEPLOY_PULL_BASE_CAPABILITY = "deploy.pull-base";

// Without it a reroute pulls only missing images, so a database Update would change nothing.
export const REROUTE_PULL_CAPABILITY = "reroute.pull";
// Without it a reroute brings the whole stack up: a stopped service starts, and its health is waited on.
export const REROUTE_SERVICES_CAPABILITY = "reroute.services";
// Without it Deplo cannot prove an address reaches the server, so the addresses it was added at stay in use.
export const ADDRESS_PROVE_CAPABILITY = "address.prove";
// ClaimServer: the agent sets aside what another Deplo left on its machine (ADR-0050).
export const PANEL_CLAIM_CAPABILITY = "panel.claim";

// The deploy's restart rule: the agent restarts an app that stops answering.
export const RESTART_CAPABILITY = "health.restart";

// CaptureScreenshot: the deployment screenshot browser (ADR-0039).
export const SCREENSHOT_CAPABILITY = "screenshot";

// The agent links to the panel (ADR-0040), and with it Hello's link_addresses and SetLinkAddresses.
export const AGENT_LINK_CAPABILITY = "agent-link";

// The agent installs, runs and removes the deplo-cluster binary and forwards calls to it (ADR-0043).
export const CLUSTER_HOST_CAPABILITY = "cluster.host";

// The agent is a cluster party: it dials every relay it knows and holds one connection to each (ADR-0044).
export const CLUSTER_CAPABILITY = "cluster";

// The agent copies a built image to another member of its cluster over the relay (ADR-0044).
export const CLUSTER_IMAGES_CAPABILITY = "cluster.images";

// A member copies a registry image from another and starts a failover from what it holds: no registry needed.
export const CLUSTER_REGISTRY_IMAGES_CAPABILITY = "cluster.images.registry";
/** HoldFailoverImages: a member pulls its cluster's registry images ahead of a failover, and keeps them. */
export const CLUSTER_FAILOVER_IMAGES_CAPABILITY = "cluster.failover.images";

// The agent starts a workload its cluster's leader moves to it; without it the leader's order is renewed and ignored.
export const CLUSTER_FAILOVER_CAPABILITY = "cluster.failover";

// A line of succession (ADR-0043): the agent pre-votes, gives each epoch to one leader, and asks the leader beside it
// to lead when it is next in line and its leader is silent.
export const CLUSTER_SUCCESSION_CAPABILITY = "cluster.succession";

// The agent restores the bundle's backup into a moved workload before it counts as started (#202).
export const CLUSTER_FAILOVER_RESTORE_CAPABILITY = "cluster.failover.restore";

// The agent holds a database's standby copy and promotes it when its leader says so (#218).
export const CLUSTER_STANDBY_CAPABILITY = "cluster.standby";

// The agent holds workloads' names on its Environments' networks and relays them to the member that runs them (#200).
export const CLUSTER_FORWARDERS_CAPABILITY = "cluster.forwarders";
// A compose stack's services by their own names, and every port of a name (ADR-0047).
export const CLUSTER_FORWARDERS_SERVICES_CAPABILITY =
  "cluster.forwarders.services";
// A domain that answers on every server (ADR-0048): the answer forwarder and the hand-over to the proxy.
export const CLUSTER_ANSWERS_CAPABILITY = "cluster.forwarders.answers";
// The certificate of such a domain travels with its App: read from the proxy, installed by a failover (ADR-0048).
export const CLUSTER_ANSWER_CERTIFICATES_CAPABILITY =
  "cluster.answers.certificates";
// The cluster's private network (ADR-0047): a WireGuard tunnel between its servers, run inside each agent.
export const CLUSTER_NETWORK_CAPABILITY = "cluster.network";
// SetClusterRotations: a peer that rotated its key is still reached, and still known, by its old one (ADR-0050).
export const CLUSTER_ROTATION_CAPABILITY = "cluster.rotation";
// The cluster's DNS zone (ADR-0049): an unprivileged name server on port 53, answered from what the agent hears.
export const CLUSTER_ZONE_CAPABILITY = "dns.zone";
// SetGeoTable and a server's place in SetClusterZone: the name server answers a visitor with the nearest servers.
export const CLUSTER_ZONE_GEO_CAPABILITY = "dns.geo";
// Certificate checks over DNS set by the proxy through its agent, and a zone's own certificate (ADR-0049 phase 3).
export const DNS_CHALLENGE_CAPABILITY = "dns.challenge";
// A name's own certificate over DNS renewed by one server and held by every other as a file (ADR-0048 step 5).
export const DNS_CERTIFICATES_CAPABILITY = "dns.certificates";
// A network key replaced in place: a next key its peers learn first, then the switch (c46).
export const NETWORK_ROTATE_CAPABILITY = "network.rotate";
// Replication of App data, member to member (ADR-0046): a table to follow, a status to read, a copy a failover puts in place.
export const CLUSTER_REPLICAS_CAPABILITY = "cluster.replicas";
// A move puts the copy on its new member in place after only the last changes (c44), both members on this agent.
export const CLUSTER_REPLICAS_MOVE_CAPABILITY = "cluster.replicas.move";
// A copy says, on its sender's clock, up to when it holds every change (c51), and its agent what its clock reads.
export const CLUSTER_REPLICAS_CAUGHT_UP_CAPABILITY =
  "cluster.replicas.caught-up";
// The agent starts a cluster's databases and Apps with stored data itself, under their lease (deplo#237): their
// restart policy may be "no", so a server back from a power cut never starts a copy that runs elsewhere by now.
// Not bare "cluster.supervise": agent 0.5.3-canary.10 says that and leaves a writer it cannot read down.
export const CLUSTER_SUPERVISE_CAPABILITY = "cluster.supervise.failsafe";

// The agent holds a marked service back until the App is ready: a tunnel's connector must not send visitors to an App that is not up.
export const START_AFTER_READY_CAPABILITY = "deploy.start-after-ready";

// The agent runs a stack that declares one replica as a project, so a member can hold one replica of an App spread over several (#208).
export const SPREAD_CAPABILITY = "deploy.spread";

// The agent keeps its own binary in the stack directory's .deplo-probe: a port probe that needs no shell in the image (deplo#281).
export const PROBE_CAPABILITY = "deploy.probe";

// ReadStack says when a stack last ran, and SetAside copies volumes aside on ask: a newer copy is never written over.
export const NEWEST_WINS_CAPABILITY = "volumes.newest-wins";

// SetAside and a returning member set the stack's Files folder aside with its volumes (`filesAsideOf`).
export const SET_ASIDE_FILES_CAPABILITY = "volumes.set-aside-files";

// A stack built from its source starts from built images already on the server, skipping compose build.
export const STACK_PREBUILT_CAPABILITY = "deploy.compose.prebuilt";

// ExportFiles/ImportFiles carry an app's checkout (`<slug>.src`), which a stack built from its source reads at start.
export const FILES_SOURCE_CAPABILITY = "files.source";

// A deploy request with checkout_only updates a stack's checkout to a commit and starts nothing.
export const STACK_CHECKOUT_CAPABILITY = "deploy.compose.checkout";
