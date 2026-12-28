import {
  pgTable,
  text,
  integer,
  boolean,
  index,
  doublePrecision,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { users } from "./identity";

export const monitoringSettings = pgTable("monitoring_settings", {
  id: text("id").primaryKey().default("default"),
  saveMetrics: boolean("save_metrics").notNull(),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

export const instanceSettings = pgTable("instance_settings", {
  id: text("id").primaryKey().default("default"),
  ownerUserId: text("owner_user_id").references(() => users.id),
  panelUrl: text("panel_url"),
  panelFallbackDisabled: boolean("panel_fallback_disabled")
    .notNull()
    .default(false),
  // `deplo recover panel-address` leaves the move here for the running panel.
  panelMoveDomain: text("panel_move_domain"),
  // Nothing reads it since 1.0. 0.9 does, and a failed update rolls back onto this database: drop it next.
  panelMoveHttps: boolean("panel_move_https"),
  // Nothing reads it since 0.8.2. 0.8.1 does, and a failed update rolls back onto this database: drop it next.
  gravatarEnabled: boolean("gravatar_enabled").notNull().default(false),
  // The Cloudflare Tunnel the panel is served through; all null while it is off.
  panelTunnelHostname: text("panel_tunnel_hostname"),
  panelTunnelAccountId: text("panel_tunnel_account_id"),
  panelTunnelZoneId: text("panel_tunnel_zone_id"),
  panelTunnelId: text("panel_tunnel_id"),
  panelTunnelDnsRecordId: text("panel_tunnel_dns_record_id"),
  panelTunnelApiTokenEnc: text("panel_tunnel_api_token_enc"),
  vapidPublicKey: text("vapid_public_key"),
  vapidPrivateKeyEnc: text("vapid_private_key_enc"),
  logMaxDays: integer("log_max_days").notNull().default(7),
  // The language of whoever has not chosen one, and of the team's channels.
  defaultLocale: text("default_locale").notNull().default("en"),
  deploymentsKept: integer("deployments_kept").notNull().default(100),
  activityKeepDays: integer("activity_keep_days").notNull().default(365),
  networkSweepAt: isoTimestamptz("network_sweep_at"),
  networkSweepFailed: integer("network_sweep_failed").notNull().default(0),
  takeoverPlatform: text("takeover_platform"),
  takeoverState: text("takeover_state"),
  takeoverError: text("takeover_error"),
  takeoverRunId: text("takeover_run_id"),
  takeoverSeenExternalAt: isoTimestamptz("takeover_seen_external_at"),
  welcomeSeenAt: isoTimestamptz("welcome_seen_at"),
  // The version this process booted on, and who asked for the agent rollout that follows a panel update.
  bootedVersion: text("booted_version"),
  agentRolloutBy: text("agent_rollout_by"),
  // Offer canary (pre-release) versions of Deplo as updates.
  canaryReleases: boolean("canary_releases").notNull().default(false),
  // Developer mode: also offer the newest commits of this branch that pass lint and CI, built on the host.
  devMode: boolean("dev_mode").notNull().default(false),
  // Set the first time developer mode goes on; its channel stays on offer until the instance is back on stable.
  devModeUnlocked: boolean("dev_mode_unlocked").notNull().default(false),
  devModeBranch: text("dev_mode_branch").notNull().default("main"),
  // https://deplo.build/docs/operations/update#automatic-updates
  autoUpdatesEnabled: boolean("auto_updates_enabled").notNull().default(true),
  // An admin took the risk: canaries and developer mode's commits install themselves too.
  autoUpdatesPrerelease: boolean("auto_updates_prerelease")
    .notNull()
    .default(false),
  autoUpdateHour: integer("auto_update_hour").notNull().default(2),
  autoUpdateTimezone: text("auto_update_timezone"),
  autoUpdatePostponedUntil: isoTimestamptz("auto_update_postponed_until"),
  // ADR-0033: the id is re-minted every time the switch goes from off to on.
  usageReportsEnabled: boolean("usage_reports_enabled").notNull().default(true),
  usageInstanceId: text("usage_instance_id"),
  usageInstanceIdMintedAt: isoTimestamptz("usage_instance_id_minted_at"),
  usageReportSentAt: isoTimestamptz("usage_report_sent_at"),
  // The Extensions beta feature. Its old name stays: 0.9.2 still reads it after a rollback.
  extensionsEnabled: boolean("experimental_features_enabled")
    .notNull()
    .default(false),
  // ADR-0038: when this machine last matched (or failed to reach OSV). Checks are always on;
  // the old switch stays for a rollback to the previous release.
  securityUpdatesEnabled: boolean("security_updates_enabled")
    .notNull()
    .default(true),
  securityCheckedAt: isoTimestamptz("security_checked_at"),
  securityFailingSince: isoTimestamptz("security_failing_since"),
  kevFetchedAt: isoTimestamptz("kev_fetched_at"),
  // Unread: tunnels left Experiments. Kept while the rollback stable still reads it.
  experimentTunnels: boolean("experiment_tunnels").notNull().default(true),
  // The English Activity catalog old entries were last keyed against (lib/data/activity-backfill.ts).
  activityKeysCatalog: text("activity_keys_catalog"),
  // DEP-305: the zone generated App addresses are named in; null is deplo.site.
  generatedDomainZone: text("generated_domain_zone"),
  // DEP-299: how the instance's own mail leaves; null provider sends none.
  emailProvider: text("email_provider"),
  emailSmtpHost: text("email_smtp_host"),
  emailSmtpPort: integer("email_smtp_port"),
  emailSmtpUser: text("email_smtp_user"),
  emailSecretEnc: text("email_secret_enc"),
  // standard | hosting, written once at the first boot from DEPLO_PROFILE; nothing changes it after.
  profile: text("profile"),
  // DEP-279: how long a closed team waits before it is deleted for good.
  teamClosureGraceDays: integer("team_closure_grace_days").notNull().default(7),
  // How many times its cores a server may hand out as team CPU.
  quotaCpuOvercommit: doublePrecision("quota_cpu_overcommit")
    .notNull()
    .default(4),
  // Hosting: how long each server keeps its network logs.
  connectionLogDays: integer("connection_log_days").notNull().default(30),
  accessLogDays: integer("access_log_days").notNull().default(90),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

// ADR-0056: one brand per instance; images are data URIs, like an App logo. Null name is Deplo.
export const instanceBranding = pgTable("instance_branding", {
  id: text("id").primaryKey().default("default"),
  name: text("name"),
  logoLight: text("logo_light"),
  logoDark: text("logo_dark"),
  icon: text("icon"),
  senderName: text("sender_name"),
  senderAddress: text("sender_address"),
  emailSignature: text("email_signature"),
  supportUrl: text("support_url"),
  privacyUrl: text("privacy_url"),
  termsUrl: text("terms_url"),
  poweredBy: boolean("powered_by").notNull().default(true),
  docsLinks: boolean("docs_links").notNull().default(true),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

// ADR-0041: never cleared, and read with raw SQL by a later release before its migrations run.
export const passedUpdateStops = pgTable("passed_update_stops", {
  version: text("version").primaryKey(),
  passedAt: isoTimestamptz("passed_at").notNull(),
});

// One row per update of Deplo itself, however it was started, kept 90 days.
export const deploUpdateLog = pgTable(
  "deplo_update_log",
  {
    id: text("id").primaryKey(),
    trigger: text("trigger").notNull(),
    outcome: text("outcome").notNull(),
    fromVersion: text("from_version").notNull(),
    toVersion: text("to_version").notNull(),
    actor: text("actor"),
    // The user who clicked Update, so their own top bar can say it is running.
    actorId: text("actor_id"),
    reason: text("reason"),
    logPath: text("log_path"),
    at: isoTimestamptz("at").notNull(),
    finishedAt: isoTimestamptz("finished_at"),
    notifiedAt: isoTimestamptz("notified_at"),
  },
  (t) => [index("deplo_update_log_at_idx").on(t.at)],
);

// Unread since github_cache holds the list. Kept while the rollback release still reads it.
export const deploReleaseCache = pgTable("deplo_release_cache", {
  tag: text("tag").primaryKey(),
  position: integer("position").notNull(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  publishedAt: isoTimestamptz("published_at"),
  body: text("body").notNull(),
  prerelease: boolean("prerelease").notNull(),
});

// What GitHub last said about each budget Deplo spends: lib/github/limit.ts.
export const githubLimits = pgTable("github_limits", {
  bucket: text("bucket").primaryKey(),
  quota: integer("quota"),
  remaining: integer("remaining"),
  resetAt: isoTimestamptz("reset_at"),
  blockedUntil: isoTimestamptz("blocked_until"),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

// Deplo's reads of its own public repository, trimmed to what is used and capped in size.
export const githubCache = pgTable(
  "github_cache",
  {
    url: text("url").primaryKey(),
    status: integer("status").notNull(),
    body: text("body").notNull(),
    etag: text("etag"),
    fetchedAt: isoTimestamptz("fetched_at").notNull(),
    readAt: isoTimestamptz("read_at").notNull(),
  },
  (t) => [index("github_cache_read_at_idx").on(t.readAt)],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: isoTimestamptz("reset_at").notNull(),
  },
  (t) => [index("rate_limits_reset_at_idx").on(t.resetAt)],
);
