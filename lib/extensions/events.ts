import type { EventName } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS, type AlertKey } from "../types/notification";

// The v1 name of each of Deplo's alerts (architecture §6): an alert renamed inside keeps its event. Null: no extension hears it.
export const EVENT_OF: Record<AlertKey, EventName | null> = {
  deployment_failed: "deployment.failed",
  deployment_succeeded: "deployment.succeeded",
  deployment_interrupted: "deployment.interrupted",
  git_connection_failing: "git.connection_failing",
  git_access_missing: "git.access_missing",
  app_crash_loop: "app.crash_loop",
  app_unresponsive: "app.unresponsive",
  app_restarts_paused: "app.restarts_paused",
  app_out_of_memory: "app.out_of_memory",
  team_usage_high: "team.usage_high",
  security_update_available: "app.security_update_available",
  store_app_updated: null,
  store_app_update_failed: null,
  cron_job_failed: "cron.failed",
  cron_job_succeeded: "cron.succeeded",
  cron_run_lost: "cron.lost",
  database_ready: "database.ready",
  database_failed: "database.failed",
  database_rebuilt: "database.rebuilt",
  database_deleted: "database.deleted",
  backup_succeeded: "backup.succeeded",
  backup_failed: "backup.failed",
  restore_succeeded: "restore.succeeded",
  restore_failed: "restore.failed",
  server_offline: "server.offline",
  server_online: "server.online",
  server_unmanageable: "server.unmanageable",
  server_trust_changed: "server.trust_changed",
  server_identity_copied: "server.identity_copied",
  agent_incompatible: "server.agent_incompatible",
  server_resources_high: "server.resources_high",
  server_disk_low: "server.disk_low",
  agent_certificate_failed: "server.agent_certificate_failed",
  cleanup_failed: "server.cleanup_failed",
  teardown_abandoned: "server.teardown_abandoned",
  deplo_update_available: "deplo.update_available",
  deplo_security_fix: "deplo.security_fix",
  deplo_auto_updated: "deplo.auto_updated",
  deplo_auto_update_stopped: "deplo.auto_update_stopped",
  extension_paused: null,
  extension_log_full: null,
  ip_ports_not_moved: "server.ip_ports_not_moved",
  start_given_up: null,
  member_joined: "member.joined",
  member_removed: "member.removed",
  member_access_changed: "member.access_changed",
  token_created: "token.created",
  token_rotated: "token.rotated",
  token_revoked: "token.revoked",
  two_factor_policy_changed: "team.two_factor_policy_changed",
  team_ownership_changed: "team.ownership_changed",
  failed_logins: "login.failed",
  certificate_expiring: "domain.certificate_expiring",
  domain_dns_drift: "domain.dns_drift",
};

/** The events that are no alert: `tellStateChanged` sends them. */
export const STATE_EVENTS = [
  "app.state_changed",
  "team.state_changed",
] as const satisfies readonly EventName[];

/** The alerts an extension's event names stand for. */
export const alertsOf = (events: readonly EventName[]): AlertKey[] =>
  ALL_ALERTS.filter((a) => {
    const event = EVENT_OF[a];
    return event !== null && events.includes(event);
  });
