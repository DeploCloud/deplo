import "server-only";

import { CleanupScope } from "../../agent/gen/index.deplo.agent.v1";

export const NETWORK_CAPABILITY = "deploy.network";

export const BACKUP_CAPABILITY = "backup";

export const BACKUP_STORE_CAPABILITY = "backup-store";

// A relayed backup is kept only when a trailer naming its size and digest matches what landed.
export const BACKUP_STORE_SEALED_CAPABILITY = "backup-store.sealed";

export const BACKUP_ENCRYPT_S3_CAPABILITY = "backup-encrypt-s3";

export const BACKUP_S3_ARGS_CAPABILITY = "backup-s3-args";

export const BACKUP_S3_READ_CAPABILITY = "backup-s3-read";

// Hard gate: with it the agent takes only DATA from an outside-the-fleet artifact, never its compose/env/mounts.
export const BACKUP_UNTRUSTED_CONFIG_CAPABILITY = "backup-untrusted-config";

// A Redis that runs append-only reloads the append-only file after a restore, so an older agent restores into a dataset that comes back empty.
export const BACKUP_REDIS_AOF_CAPABILITY = "backup.redis-aof";

// The agent starts a whole compose stack beside the live one and swaps only once every service is ready.
export const STACK_OVERLAP_CAPABILITY = "deploy.overlap.stack";

export const CRON_CAPABILITY = "cron";

export const METRICS_STREAM_CAPABILITY = "metrics-stream";

export const COMPOSE_PROJECTDIR_CAPABILITY = "deploy.compose.projectdir";

export const LOGS_TIMERANGE_CAPABILITY = "logs.timerange";

export const VOLUME_USAGE_CAPABILITY = "volume-usage";

// Without it the agent cannot count a team's traffic.
export const QUOTA_BANDWIDTH_CAPABILITY = "quota.bandwidth";
// Without it the agent counts a team's traffic whole, never each App's.
export const QUOTA_BANDWIDTH_WORKLOADS_CAPABILITY = "quota.bandwidth.workloads";
// SetNetworkEgress needs Docker 28 or later on the server.
export const IP_BIND_CAPABILITY = "ip.bind";
// AddressUsers: who is on an address, read from Docker.
export const ADDRESS_USERS_CAPABILITY = "address.users";
export const NETWORK_EGRESS_CAPABILITY = "network.egress-ip";
export const SMTP_BLOCK_CAPABILITY = "egress.smtp-block";
export const HOST_GUARD_CAPABILITY = "host.guard";
export const HOST_AUDIT_CAPABILITY = "host.audit";
export const EGRESS_LOG_CAPABILITY = "egress.log";
export const ACCESS_LOG_CAPABILITY = "proxy.access-log";
// A container's root is another user on the server.
export const USERNS_REMAP_CAPABILITY = "host.userns-remap";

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

// CancelDeploy: a canceled deployment stops on its server agent too, before its new version goes live.
export const DEPLOY_CANCEL_CAPABILITY = "deploy.cancel";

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

// The agent keeps its own binary in the stack directory's .deplo-probe: a port probe that needs no shell in the image (deplo#281).
export const PROBE_CAPABILITY = "deploy.probe";

// A stack built from its source starts from built images already on the server, skipping compose build.
export const STACK_PREBUILT_CAPABILITY = "deploy.compose.prebuilt";

// ExportFiles/ImportFiles carry an app's checkout (`<slug>.src`), which a stack built from its source reads at start.
export const FILES_SOURCE_CAPABILITY = "files.source";

// A deploy request with checkout_only updates a stack's checkout to a commit and starts nothing.
export const STACK_CHECKOUT_CAPABILITY = "deploy.compose.checkout";
