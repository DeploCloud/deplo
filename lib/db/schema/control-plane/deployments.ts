import {
  pgTable,
  pgEnum,
  text,
  integer,
  bigint,
  boolean,
  uniqueIndex,
  index,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { bytea, isoTimestamptz } from "../columns";
import { apps } from "./apps";
import { teams, users } from "./identity";
import { servers } from "./servers";

export const deploymentLogLevel = pgEnum("deployment_log_level", [
  "info",
  "warn",
  "error",
  "debug",
  "command",
  "success",
]);

export const deployments = pgTable(
  "deployments",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    appId: text("app_id")
      .notNull()
      .references(() => apps.id, { onDelete: "cascade" }),
    // Denormalized and deliberately not a FK: a deployment is history and must survive its server's deletion.
    serverId: text("server_id"),
    buildServerId: text("build_server_id"),
    status: text("status").notNull(),
    environment: text("environment").notNull(),
    deployKey: text("deploy_key").notNull(),
    // SET NULL, not cascade: destroying a preview must not delete the build history of what it deployed.
    previewId: text("preview_id").references(
      (): AnyPgColumn => appPreviews.id,
      {
        onDelete: "set null",
      },
    ),
    prNumber: integer("pr_number"),
    commitSha: text("commit_sha").notNull(),
    commitMessage: text("commit_message").notNull(),
    commitAuthor: text("commit_author").notNull(),
    commitSignature: text("commit_signature"),
    branch: text("branch").notNull(),
    url: text("url").notNull(),
    readyAt: isoTimestamptz("ready_at"),
    startedAt: isoTimestamptz("started_at"),
    buildDurationMs: bigint("build_duration_ms", { mode: "number" }),
    forceRecreate: boolean("force_recreate").notNull().default(false),
    // Rebuild: fetch the Dockerfile's base images again (agent `deploy.pull-base`).
    pullBase: boolean("pull_base").notNull().default(false),
    imageRef: text("image_ref"),
    // A git build's input minus the commit: a redeploy of the same commit reuses this image.
    buildFingerprint: text("build_fingerprint"),
    rollbackOf: text("rollback_of"),
    creator: text("creator").notNull(),
    creatorUserId: text("creator_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // The extension that deployed it, by slug, beside the person or alone (ADR-0053 §5).
    creatorExtension: text("creator_extension"),
    creatorProvider: text("creator_provider"),
    createdAt: isoTimestamptz("created_at").notNull(),
    // Queued until GitHub lets it through: the queue starts it then, and a cancel drops the wait with the row.
    waitUntil: isoTimestamptz("wait_until"),
    waitReason: text("wait_reason"),
    waitBucket: text("wait_bucket"),
    waitCount: integer("wait_count").notNull().default(0),
  },
  (t) => [
    index("deployments_app_created_idx").on(t.appId, t.createdAt, t.seq),
    // The team's page reads the newest of every App at once.
    index("deployments_created_idx").on(t.createdAt, t.seq),
    index("deployments_creator_user_idx").on(t.creatorUserId),
    index("deployments_queued_server_idx")
      .on(t.serverId, t.createdAt, t.seq)
      .where(sql`${t.status} = 'queued'`),
    index("deployments_queued_lane_idx")
      .on(sql`coalesce(${t.buildServerId}, ${t.serverId})`, t.createdAt, t.seq)
      .where(sql`${t.status} = 'queued'`),
    // The sidebar's live count reads only these (REL-13), never the team's whole history.
    index("deployments_in_flight_app_idx")
      .on(t.appId)
      .where(sql`${t.status} in ('queued', 'building')`),
    index("deployments_preview_idx").on(t.previewId, t.createdAt, t.seq),
  ],
);

export const deploymentLogs = pgTable(
  "deployment_logs",
  {
    id: bigint("id", { mode: "number" })
      .generatedAlwaysAsIdentity()
      .primaryKey(),
    deploymentId: text("deployment_id")
      .notNull()
      .references(() => deployments.id, { onDelete: "cascade" }),
    ts: isoTimestamptz("ts").notNull(),
    level: deploymentLogLevel("level").notNull(),
    text: text("text").notNull(),
  },
  (t) => [index("deployment_logs_deployment_idx").on(t.deploymentId, t.id)],
);

// A deployment's own picture, light and dark (https://deplo.build/docs/guides/configure/build-settings#deployment-screenshots).
export const deploymentScreenshots = pgTable("deployment_screenshots", {
  deploymentId: text("deployment_id")
    .primaryKey()
    .references(() => deployments.id, { onDelete: "cascade" }),
  light: bytea("light").notNull(),
  dark: bytea("dark"),
  capturedAt: isoTimestamptz("captured_at").notNull(),
});

export const appPreviews = pgTable(
  "app_previews",
  {
    id: text("id").primaryKey(),
    appId: text("app_id")
      .notNull()
      .references(() => apps.id, { onDelete: "cascade" }),
    prNumber: integer("pr_number").notNull(),
    prTitle: text("pr_title").notNull().default(""),
    prAuthor: text("pr_author").notNull().default(""),
    prUrl: text("pr_url").notNull().default(""),
    headBranch: text("head_branch").notNull(),
    headSha: text("head_sha").notNull().default(""),
    headRepo: text("head_repo").notNull().default(""),
    headCloneUrl: text("head_clone_url").notNull().default(""),
    baseBranch: text("base_branch").notNull().default(""),
    isFork: boolean("is_fork").notNull().default(false),
    approvedByUserId: text("approved_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedByExtension: text("approved_by_extension"),
    approvedAt: isoTimestamptz("approved_at"),
    approvedSha: text("approved_sha"),
    deployKey: text("deploy_key").notNull(),
    host: text("host").notNull(),
    certProvider: text("cert_provider").notNull().default("none"),
    port: integer("port"),
    status: text("status").notNull().default("queued"),
    statusBeforeDeploy: text("status_before_deploy"),
    latestDeploymentId: text("latest_deployment_id").references(
      (): AnyPgColumn => deployments.id,
      { onDelete: "set null" },
    ),
    url: text("url").notNull().default(""),
    commentId: bigint("comment_id", { mode: "number" }),
    // The comment GitHub's limit held back, by state kind and its detail: the reaper posts it once GitHub lets it.
    commentPending: text("comment_pending"),
    commentPendingDetail: text("comment_pending_detail"),
    state: text("state").notNull().default("open"),
    closedAt: isoTimestamptz("closed_at"),
    tornDownAt: isoTimestamptz("torn_down_at"),
    // Where its stack was last deployed; null on a row older than the column.
    serverId: text("server_id").references(() => servers.id, {
      onDelete: "set null",
    }),
    lastActivityAt: isoTimestamptz("last_activity_at").notNull(),
    createdAt: isoTimestamptz("created_at").notNull(),
    updatedAt: isoTimestamptz("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("app_previews_app_pr_uq").on(t.appId, t.prNumber),
    uniqueIndex("app_previews_deploy_key_uq").on(t.deployKey),
    uniqueIndex("app_previews_host_uq").on(t.host),
    index("app_previews_app_idx").on(t.appId),
    index("app_previews_server_idx").on(t.serverId),
    index("app_previews_open_idx")
      .on(t.lastActivityAt)
      .where(sql`${t.state} = 'open'`),
    index("app_previews_untorn_idx")
      .on(t.closedAt)
      .where(sql`${t.tornDownAt} is null`),
  ],
);

export const pendingTeardowns = pgTable(
  "pending_teardowns",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    deployKey: text("deploy_key").notNull(),
    projectLabel: text("project_label").notNull(),
    label: text("label").notNull(),
    teamId: text("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    // JSON list of volume names reclaimed by name: a retry later removes what the first try would have.
    reclaimVolumes: text("reclaim_volumes").notNull().default("[]"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    nextAttemptAt: isoTimestamptz("next_attempt_at").notNull(),
    abandonedAt: isoTimestamptz("abandoned_at"),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("pending_teardowns_server_key_uq").on(t.serverId, t.deployKey),
  ],
);
