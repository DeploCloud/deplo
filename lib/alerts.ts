import type { AlertKey } from "./types/notification";
import { ALL_ALERTS } from "./types/notification";

export interface AlertMeta {
  label: string;
  description: string;
  keywords?: string;
  defaultOn: boolean;
}

export const ALERT_META: Record<AlertKey, AlertMeta> = {
  deployment_failed: {
    label: "Deployment failed",
    description: "A deployment did not finish.",
    keywords: "build error broken ship release",
    defaultOn: true,
  },
  deployment_succeeded: {
    label: "Deployment succeeded",
    description: "A deployment finished and the new version is live.",
    keywords: "build ok ship release shipped",
    defaultOn: false,
  },
  deployment_interrupted: {
    label: "Deployment interrupted",
    description: "A deployment was cut short when Deplo restarted.",
    keywords: "restart cancelled stopped build",
    defaultOn: true,
  },

  app_crash_loop: {
    label: "App keeps restarting",
    description: "An app starts, dies and starts again.",
    keywords: "crash loop down restarting unhealthy",
    defaultOn: true,
  },
  app_unresponsive: {
    label: "App stopped answering",
    description:
      "An app was up but stopped answering, so Deplo restarted it. You hear about the first restart, then when it answers again.",
    keywords: "hang hung frozen unresponsive restart health check down",
    defaultOn: true,
  },
  app_restarts_paused: {
    label: "App still not answering",
    description:
      "Deplo restarted an app several times and it still does not answer, so it stopped restarting it.",
    keywords: "hang hung frozen unresponsive restart paused give up",
    defaultOn: true,
  },
  security_update_available: {
    label: "Security update available",
    description:
      "An app or database needs a security fix for a critical flaw, or one already used in attacks.",
    keywords: "vulnerability cve exploit patch security outdated image",
    defaultOn: true,
  },
  app_out_of_memory: {
    label: "App ran out of memory",
    description: "An app used all the memory it may use and was killed.",
    keywords: "oom memory ram killed limit leak",
    defaultOn: true,
  },
  team_usage_high: {
    label: "Team space almost used",
    description:
      "Your team has used 80% of the disk or backup space in its plan.",
    keywords: "plan quota storage space disk backup full usage",
    defaultOn: true,
  },

  database_ready: {
    label: "Database ready",
    description: "A new database finished setting up.",
    keywords: "created provisioned postgres mysql redis",
    defaultOn: false,
  },
  database_failed: {
    label: "Database setup failed",
    description: "A database could not be set up.",
    keywords: "provision error postgres mysql redis",
    defaultOn: true,
  },
  database_rebuilt: {
    label: "Database rebuilt",
    description: "A database was wiped and set up again from scratch.",
    keywords: "reset wipe factory data lost",
    defaultOn: true,
  },
  database_deleted: {
    label: "Database deleted",
    description: "A database and its data were removed.",
    keywords: "destroy drop removed data lost",
    defaultOn: true,
  },

  cron_job_failed: {
    label: "Cron job failed",
    description:
      "A scheduled command exited with an error, or its outcome is unknown.",
    keywords: "cron schedule scheduled task command error exit",
    defaultOn: true,
  },
  cron_job_succeeded: {
    label: "Cron job finished",
    description: "A scheduled command completed successfully.",
    keywords: "cron schedule scheduled task command ok",
    defaultOn: false,
  },
  cron_run_lost: {
    label: "Cron job lost with its server",
    description:
      "The server running a scheduled command stopped before it finished. Deplo does not run it again on its own. You hear once per run.",
    keywords: "cron schedule scheduled task lost server stopped",
    defaultOn: true,
  },

  backup_succeeded: {
    label: "Backup finished",
    description: "A backup completed and was uploaded.",
    keywords: "dump snapshot s3 ok",
    defaultOn: false,
  },
  backup_failed: {
    label: "Backup failed",
    description: "A backup did not complete.",
    keywords: "dump snapshot s3 error missing",
    defaultOn: true,
  },
  restore_succeeded: {
    label: "Restore finished",
    description: "A restore completed and the data is back.",
    keywords: "recover rollback snapshot ok",
    defaultOn: false,
  },
  restore_failed: {
    label: "Restore failed",
    description: "A restore did not complete.",
    keywords: "recover rollback snapshot error",
    defaultOn: true,
  },

  server_offline: {
    label: "Server offline",
    description: "A server stopped answering.",
    keywords: "down unreachable host machine dead",
    defaultOn: true,
  },
  server_online: {
    label: "Server back online",
    description: "A server started answering again.",
    keywords: "up recovered host machine",
    defaultOn: false,
  },
  server_unmanageable: {
    label: "Server cannot run apps",
    description:
      "Deplo reached a server but cannot start or stop anything on it.",
    keywords: "docker degraded warning host",
    defaultOn: true,
  },
  server_trust_changed: {
    label: "Server identity changed",
    description:
      "A server presented a different identity than the one Deplo trusts.",
    keywords: "certificate mtls security fingerprint",
    defaultOn: true,
  },
  server_identity_copied: {
    label: "Server copied",
    description:
      "Two machines use one server's identity, usually a virtual machine copied with Deplo's agent inside.",
    keywords: "clone duplicate vm snapshot certificate security",
    defaultOn: true,
  },
  agent_incompatible: {
    label: "Server unusable until it updates",
    description:
      "A server is too far behind this version of Deplo, and updating it failed.",
    keywords: "agent version old update retry blocked",
    defaultOn: true,
  },
  server_resources_high: {
    label: "Server running hot",
    description: "A server's CPU or memory has been near full for a while.",
    keywords: "cpu memory ram load busy overload",
    defaultOn: true,
  },
  server_disk_low: {
    label: "Server disk almost full",
    description: "A server is close to running out of disk space.",
    keywords: "storage space full disk",
    defaultOn: true,
  },
  agent_certificate_failed: {
    label: "Server agent key not renewed",
    description:
      "Deplo could not give a server's agent its new key. The server keeps working.",
    keywords: "mtls expiry renewal security",
    defaultOn: true,
  },
  cleanup_failed: {
    label: "Cleanup failed",
    description: "Scheduled disk cleanup did not finish on a server.",
    keywords: "prune images disk space sweep",
    defaultOn: true,
  },
  teardown_abandoned: {
    label: "Leftovers after a delete",
    description:
      "Deplo could not remove what was still running, or the backups, of something you deleted.",
    keywords: "orphan teardown delete stack volumes leftover",
    defaultOn: true,
  },
  start_given_up: {
    label: "Not started again after a suspension",
    description:
      "An App or a database kept failing to start for 24 hours after its suspension was lifted, and Deplo stopped trying.",
    keywords: "suspended reactivated team customer start failed gave up",
    defaultOn: true,
  },
  ip_ports_not_moved: {
    label: "Ports left on a released address",
    description:
      "Deplo took back a dedicated address but could not move some ports off it. Nobody gets the address until they move.",
    keywords: "ip address dedicated release ports pool",
    defaultOn: true,
  },

  deplo_update_available: {
    label: "Deplo update available",
    description: "A newer version of Deplo can be installed.",
    keywords: "version upgrade release panel",
    defaultOn: true,
  },
  deplo_security_fix: {
    label: "Deplo security fix",
    description:
      "A newer Deplo fixes a security flaw this instance has. Repeats every 3 days until you update.",
    keywords: "security vulnerability flaw version upgrade release panel",
    defaultOn: true,
  },
  deplo_auto_updated: {
    label: "Deplo updated itself",
    description: "An automatic update installed a new version of Deplo.",
    keywords: "automatic auto version upgrade release panel night",
    defaultOn: false,
  },
  deplo_auto_update_stopped: {
    label: "Automatic update stopped",
    description:
      "An automatic update did not take, or a new version has to be installed by hand.",
    keywords: "automatic auto version upgrade release rollback failed manual",
    defaultOn: true,
  },
  extension_paused: {
    label: "Extension paused",
    description: "An extension kept failing, so Deplo paused it for a while.",
    keywords: "extension plugin worker error crash stopped breaker",
    defaultOn: true,
  },
  extension_log_full: {
    label: "Extension log full",
    description:
      "The extensions' decision log is over its 1 GB cap and only important rows are left.",
    keywords: "extension plugin log audit decisions space disk full cap",
    defaultOn: true,
  },

  member_joined: {
    label: "Member joined",
    description: "Someone was added to the team.",
    keywords: "invite added people user",
    defaultOn: false,
  },
  member_removed: {
    label: "Member removed",
    description: "Someone was removed from the team.",
    keywords: "kicked revoked people user",
    defaultOn: false,
  },
  member_access_changed: {
    label: "Member access changed",
    description: "Someone's role or permissions changed.",
    keywords: "role permission grant scope people",
    defaultOn: false,
  },
  token_created: {
    label: "API token created",
    description: "A new API token can now act on this team.",
    keywords: "bearer key secret automation",
    defaultOn: true,
  },
  token_rotated: {
    label: "API token rerolled",
    description:
      "An API token got a new secret, and its old secret stopped working.",
    keywords: "bearer key secret automation rotate reroll",
    defaultOn: true,
  },
  token_revoked: {
    label: "API token revoked",
    description: "An API token was revoked.",
    keywords: "bearer key secret automation",
    defaultOn: false,
  },
  two_factor_policy_changed: {
    label: "Two-factor requirement changed",
    description: "The team's two-factor sign-in requirement changed.",
    keywords: "2fa mfa otp security policy",
    defaultOn: true,
  },
  team_ownership_changed: {
    label: "Team owner changed",
    description: "The team was handed to a different owner.",
    keywords: "transfer ownership admin",
    defaultOn: true,
  },
  failed_logins: {
    label: "Repeated failed sign-ins",
    description: "An account was hit with repeated wrong passwords.",
    keywords: "brute force attack password security login",
    defaultOn: true,
  },

  certificate_expiring: {
    label: "Certificate expiring",
    description: "A certificate is close to expiring and has not renewed.",
    keywords: "tls ssl https expiry renew",
    defaultOn: true,
  },
  git_connection_failing: {
    label: "Git connection stopped working",
    description: "A stored access token was revoked or expired.",
    keywords: "gitlab bitbucket gitea token expired revoked repository",
    defaultOn: true,
  },
  git_access_missing: {
    label: "Git provider is missing access",
    description: "A git host no longer allows something Deplo needs.",
    keywords:
      "github app permission scope grant clone webhook pull request revoked",
    defaultOn: true,
  },
  domain_dns_drift: {
    label: "Domain points elsewhere",
    description: "A domain no longer points at the server that serves it.",
    keywords: "dns a record ip moved broken",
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
  description: string;
  alerts: AlertKey[];
}[] = [
  {
    key: "deployments",
    label: "Deployments",
    description: "Shipping code to your apps.",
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
    description: "How your running apps behave.",
    alerts: [
      "app_crash_loop",
      "app_unresponsive",
      "app_restarts_paused",
      "app_out_of_memory",
      "team_usage_high",
      "security_update_available",
    ],
  },
  {
    key: "crons",
    label: "Cron jobs",
    description: "Scheduled commands running inside your apps.",
    alerts: ["cron_job_failed", "cron_job_succeeded", "cron_run_lost"],
  },
  {
    key: "databases",
    label: "Databases",
    description: "Managed databases on your servers.",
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
    description: "Backups and the restores that use them.",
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
    description: "The servers Deplo runs your apps on.",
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
    description: "The panel itself, not the apps it runs.",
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
    description: "Who can reach this team and what they can do.",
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
    description: "Where your apps answer and the certificates they use.",
    alerts: ["certificate_expiring", "domain_dns_drift"],
  },
];

export const DEFAULT_ALERTS: AlertKey[] = ALL_ALERTS.filter(
  (a) => ALERT_META[a].defaultOn,
);

export function alertSearchText(alert: AlertKey): string {
  const meta = ALERT_META[alert];
  return `${alert} ${meta.label} ${meta.description} ${meta.keywords ?? ""}`
    .toLowerCase()
    .replace(/_/g, " ");
}
