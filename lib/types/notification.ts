import type { ID } from "./identity";

export const ALL_CHANNELS = [
  "push",
  "email",
  "discord",
  "webhook",
  "slack",
  "telegram",
  "msteams",
] as const;

export type NotificationChannel = (typeof ALL_CHANNELS)[number];

export type EmailProvider = "smtp" | "resend";

export type AlertKey =
  | "deployment_failed"
  | "deployment_succeeded"
  | "deployment_interrupted"
  | "git_connection_failing"
  | "git_access_missing"
  | "app_crash_loop"
  | "app_unresponsive"
  | "app_restarts_paused"
  | "app_out_of_memory"
  | "team_usage_high"
  | "security_update_available"
  | "store_app_updated"
  | "store_app_update_failed"
  | "cron_job_failed"
  | "cron_job_succeeded"
  | "cron_run_lost"
  | "database_ready"
  | "database_failed"
  | "database_rebuilt"
  | "database_deleted"
  | "backup_succeeded"
  | "backup_failed"
  | "restore_succeeded"
  | "restore_failed"
  | "server_offline"
  | "server_online"
  | "server_unmanageable"
  | "server_trust_changed"
  | "server_identity_copied"
  | "agent_incompatible"
  | "server_resources_high"
  | "server_disk_low"
  | "agent_certificate_failed"
  | "cleanup_failed"
  | "teardown_abandoned"
  | "ip_ports_not_moved"
  | "start_given_up"
  | "deplo_update_available"
  | "deplo_security_fix"
  | "deplo_auto_updated"
  | "deplo_auto_update_stopped"
  | "extension_paused"
  | "extension_log_full"
  | "member_joined"
  | "member_removed"
  | "member_access_changed"
  | "token_created"
  | "token_rotated"
  | "token_revoked"
  | "two_factor_policy_changed"
  | "team_ownership_changed"
  | "failed_logins"
  | "certificate_expiring"
  | "domain_dns_drift";

export const ALL_ALERTS: AlertKey[] = [
  "deployment_failed",
  "deployment_succeeded",
  "deployment_interrupted",
  "git_connection_failing",
  "git_access_missing",
  "app_crash_loop",
  "app_unresponsive",
  "app_restarts_paused",
  "app_out_of_memory",
  "team_usage_high",
  "security_update_available",
  "store_app_updated",
  "store_app_update_failed",
  "cron_job_failed",
  "cron_job_succeeded",
  "cron_run_lost",
  "database_ready",
  "database_failed",
  "database_rebuilt",
  "database_deleted",
  "backup_succeeded",
  "backup_failed",
  "restore_succeeded",
  "restore_failed",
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
  "deplo_update_available",
  "deplo_security_fix",
  "deplo_auto_updated",
  "deplo_auto_update_stopped",
  "extension_paused",
  "extension_log_full",
  "member_joined",
  "member_removed",
  "member_access_changed",
  "token_created",
  "token_rotated",
  "token_revoked",
  "two_factor_policy_changed",
  "team_ownership_changed",
  "failed_logins",
  "certificate_expiring",
  "domain_dns_drift",
];

export interface NotificationChannelInstance {
  id: ID;
  kind: NotificationChannel;
  name: string;
  enabled: boolean;
  url: string;
  target: string;
  emailFrom: string;
  emailProvider: EmailProvider;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  secretSet: boolean;
  secret2Set: boolean;
  alerts: AlertKey[];
}

export interface NotificationChannelInput extends Omit<
  NotificationChannelInstance,
  "id" | "secretSet" | "secret2Set"
> {
  secrets?: { secret?: string; secret2?: string };
}
