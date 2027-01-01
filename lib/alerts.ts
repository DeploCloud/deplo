import type { AlertKey } from "./types/notification";
import { ALL_ALERTS } from "./types/notification";

interface AlertMeta {
  label: string;
  description: string;
  defaultOn: boolean;
}

export const ALERT_META: Record<AlertKey, AlertMeta> = {
  deployment_failed: {
    label: "Deployment failed",
    description: "A deployment did not finish.",
    defaultOn: true,
  },
  deployment_succeeded: {
    label: "Deployment succeeded",
    description: "A deployment finished and the new version is live.",
    defaultOn: false,
  },
  deployment_interrupted: {
    label: "Deployment interrupted",
    description: "A deployment was cut short when Deplo restarted.",
    defaultOn: true,
  },

  app_crash_loop: {
    label: "App keeps restarting",
    description: "An app starts, dies and starts again.",
    defaultOn: true,
  },
  app_unresponsive: {
    label: "App stopped answering",
    description:
      "An app was up but stopped answering, so Deplo restarted it. You hear about the first restart, then when it answers again.",
    defaultOn: true,
  },
  app_restarts_paused: {
    label: "App still not answering",
    description:
      "Deplo restarted an app several times and it still does not answer, so it stopped restarting it.",
    defaultOn: true,
  },
  security_update_available: {
    label: "Security update available",
    description:
      "An app or database needs a security fix for a critical flaw, or one already used in attacks.",
    defaultOn: true,
  },
  store_app_updated: {
    label: "App updated by itself",
    description: "Deplo installed an update from the App Store.",
    defaultOn: true,
  },
  store_app_update_failed: {
    label: "App update failed",
    description:
      "An update from the App Store did not work, and the previous version is running again.",
    defaultOn: true,
  },
  app_out_of_memory: {
    label: "App ran out of memory",
    description: "An app used all the memory it is allowed and was stopped.",
    defaultOn: true,
  },
  team_usage_high: {
    label: "Team space almost used",
    description: "Your team has used 80% of the space it was given.",
    defaultOn: true,
  },

  database_ready: {
    label: "Database ready",
    description: "A new database finished setting up.",
    defaultOn: false,
  },
  database_failed: {
    label: "Database setup failed",
    description: "A database could not be set up.",
    defaultOn: true,
  },
  database_rebuilt: {
    label: "Database rebuilt",
    description: "A database was wiped and set up again from scratch.",
    defaultOn: true,
  },
  database_deleted: {
    label: "Database deleted",
    description: "A database and its data were removed.",
    defaultOn: true,
  },

  cron_job_failed: {
    label: "Cron job failed",
    description:
      "A scheduled command exited with an error, or its outcome is unknown.",
    defaultOn: true,
  },
  cron_job_succeeded: {
    label: "Cron job finished",
    description: "A scheduled command completed successfully.",
    defaultOn: false,
  },
  cron_run_lost: {
    label: "Cron job lost: server stopped",
    description:
      "The server running a scheduled command stopped before the command finished. Deplo does not run it again on its own. You get one alert per run.",
    defaultOn: true,
  },

  backup_succeeded: {
    label: "Backup finished",
    description: "A backup completed and was saved.",
    defaultOn: false,
  },
  backup_failed: {
    label: "Backup failed",
    description: "A backup did not complete.",
    defaultOn: true,
  },
  restore_succeeded: {
    label: "Restore finished",
    description: "A restore completed and the data is back.",
    defaultOn: false,
  },
  restore_failed: {
    label: "Restore failed",
    description: "A restore did not complete.",
    defaultOn: true,
  },

  server_offline: {
    label: "Server offline",
    description: "A server stopped answering.",
    defaultOn: true,
  },
  server_online: {
    label: "Server back online",
    description: "A server started answering again.",
    defaultOn: false,
  },
  server_unmanageable: {
    label: "Server cannot run apps",
    description:
      "Deplo reached a server but cannot start or stop anything on it.",
    defaultOn: true,
  },
  server_trust_changed: {
    label: "Server identity changed",
    description:
      "A server presented a different identity than the one Deplo trusts.",
    defaultOn: true,
  },
  server_identity_copied: {
    label: "Server copied",
    description:
      "Two machines use one server's identity, usually a virtual machine copied with Deplo's agent inside.",
    defaultOn: true,
  },
  agent_incompatible: {
    label: "Server unusable until it updates",
    description:
      "A server is too far behind this version of Deplo, and updating it failed.",
    defaultOn: true,
  },
  server_resources_high: {
    label: "Server under heavy load",
    description: "A server's CPU or memory has been near full for a while.",
    defaultOn: true,
  },
  server_disk_low: {
    label: "Server disk almost full",
    description: "A server is close to running out of disk space.",
    defaultOn: true,
  },
  agent_certificate_failed: {
    label: "Server agent key not renewed",
    description:
      "Deplo could not give a server's agent its new key. The server keeps working.",
    defaultOn: true,
  },
  cleanup_failed: {
    label: "Cleanup failed",
    description: "Scheduled disk cleanup did not finish on a server.",
    defaultOn: true,
  },
  teardown_abandoned: {
    label: "Leftovers after a delete",
    description:
      "Deplo could not remove everything you deleted: something is still running, or its backups are still there.",
    defaultOn: true,
  },
  start_given_up: {
    label: "Not started again after a suspension",
    description:
      "An App or a database kept failing to start for 24 hours after its suspension was lifted, and Deplo stopped trying.",
    defaultOn: true,
  },
  ip_ports_not_moved: {
    label: "Ports left on a released address",
    description:
      "Deplo took back a dedicated address but could not move some ports off it. Nobody gets the address until they move.",
    defaultOn: true,
  },

  deplo_update_available: {
    label: "Deplo update available",
    description: "A newer version of Deplo can be installed.",
    defaultOn: true,
  },
  deplo_security_fix: {
    label: "Deplo security fix",
    description:
      "A newer Deplo fixes a security flaw this instance has. Repeats every 3 days until you update.",
    defaultOn: true,
  },
  deplo_auto_updated: {
    label: "Deplo updated itself",
    description: "An automatic update installed a new version of Deplo.",
    defaultOn: false,
  },
  deplo_auto_update_stopped: {
    label: "Automatic update stopped",
    description:
      "An automatic update did not work, or a new version has to be installed by hand.",
    defaultOn: true,
  },
  extension_paused: {
    label: "Extension paused",
    description: "An extension kept failing, so Deplo paused it for a while.",
    defaultOn: true,
  },
  extension_log_full: {
    label: "Extension log full",
    description:
      "The extensions' decision log is over its 1 GB cap and only important rows are left.",
    defaultOn: true,
  },

  member_joined: {
    label: "Member joined",
    description: "Someone was added to the team.",
    defaultOn: false,
  },
  member_removed: {
    label: "Member removed",
    description: "Someone was removed from the team.",
    defaultOn: false,
  },
  member_access_changed: {
    label: "Member access changed",
    description: "Someone's role or permissions changed.",
    defaultOn: false,
  },
  token_created: {
    label: "API token created",
    description: "A new API token can now act on this team.",
    defaultOn: true,
  },
  token_rotated: {
    label: "API token rerolled",
    description:
      "An API token got a new secret, and its old secret stopped working.",
    defaultOn: true,
  },
  token_revoked: {
    label: "API token revoked",
    description: "An API token was revoked.",
    defaultOn: false,
  },
  two_factor_policy_changed: {
    label: "Two-factor requirement changed",
    description: "The team's two-factor sign-in requirement changed.",
    defaultOn: true,
  },
  team_ownership_changed: {
    label: "Team owner changed",
    description: "The team was handed to a different owner.",
    defaultOn: true,
  },
  failed_logins: {
    label: "Repeated failed sign-ins",
    description:
      "Someone entered the wrong password for an account several times.",
    defaultOn: true,
  },

  certificate_expiring: {
    label: "Certificate expiring",
    description: "A certificate is close to expiring and has not renewed.",
    defaultOn: true,
  },
  git_connection_failing: {
    label: "Git connection stopped working",
    description: "A stored access token was revoked or expired.",
    defaultOn: true,
  },
  git_access_missing: {
    label: "Git provider is missing access",
    description: "A Git host no longer allows something Deplo needs.",
    defaultOn: true,
  },
  domain_dns_drift: {
    label: "Domain points elsewhere",
    description: "A domain no longer points at the server that serves it.",
    defaultOn: true,
  },
};

export type AlertCategoryKey =
  | "deployments"
  | "apps"
  | "crons"
  | "databases"
  | "backups"
  | "servers"
  | "instance"
  | "security"
  | "domains";

export const ALERT_CATEGORIES: {
  key: AlertCategoryKey;
  label: string;
  alerts: AlertKey[];
}[] = [
  {
    key: "deployments",
    label: "Deployments",
    alerts: [
      "deployment_failed",
      "deployment_succeeded",
      "deployment_interrupted",
      "git_connection_failing",
      "git_access_missing",
    ],
  },
  {
    key: "apps",
    label: "Apps",
    alerts: [
      "app_crash_loop",
      "app_unresponsive",
      "app_restarts_paused",
      "app_out_of_memory",
      "team_usage_high",
      "security_update_available",
      "store_app_updated",
      "store_app_update_failed",
    ],
  },
  {
    key: "crons",
    label: "Cron jobs",
    alerts: ["cron_job_failed", "cron_job_succeeded", "cron_run_lost"],
  },
  {
    key: "databases",
    label: "Databases",
    alerts: [
      "database_ready",
      "database_failed",
      "database_rebuilt",
      "database_deleted",
    ],
  },
  {
    key: "backups",
    label: "Backups & restore",
    alerts: [
      "backup_succeeded",
      "backup_failed",
      "restore_succeeded",
      "restore_failed",
    ],
  },
  {
    key: "servers",
    label: "Servers",
    alerts: [
      "server_offline",
      "server_online",
      "server_unmanageable",
      "server_trust_changed",
      "server_identity_copied",
      "agent_incompatible",
      "server_resources_high",
      "server_disk_low",
      "agent_certificate_failed",
      "cleanup_failed",
      "teardown_abandoned",
      "ip_ports_not_moved",
      "start_given_up",
    ],
  },
  {
    key: "instance",
    label: "This Deplo instance",
    alerts: [
      "deplo_update_available",
      "deplo_security_fix",
      "deplo_auto_updated",
      "deplo_auto_update_stopped",
      "extension_paused",
      "extension_log_full",
    ],
  },
  {
    key: "security",
    label: "Security & team",
    alerts: [
      "member_joined",
      "member_removed",
      "member_access_changed",
      "token_created",
      "token_rotated",
      "token_revoked",
      "two_factor_policy_changed",
      "team_ownership_changed",
      "failed_logins",
    ],
  },
  {
    key: "domains",
    label: "Domains & TLS",
    alerts: ["certificate_expiring", "domain_dns_drift"],
  },
];

export const DEFAULT_ALERTS: AlertKey[] = ALL_ALERTS.filter(
  (a) => ALERT_META[a].defaultOn,
);
