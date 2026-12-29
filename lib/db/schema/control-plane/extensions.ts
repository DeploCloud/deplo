import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { apps } from "./apps";
import { databases } from "./databases";
import { deployments } from "./deployments";
import { domains } from "./domains";
import { users } from "./identity";
import { servers } from "./servers";

// One row per installation: a removed one stays, so the decision log still names it (ADR-0053).
export const extensionInstallations = pgTable(
  "extension_installations",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    version: text("version").notNull(),
    manifest: jsonb("manifest").notNull(),
    // Signed by the marketplace; a .depx uploaded by hand is not.
    verified: boolean("verified").notNull().default(false),
    // `profile`: shipped inside the image for the instance's profile, never uploaded.
    origin: text("origin").notNull().default("upload"),
    // The key of Deplo's that signed it; NULL for an upload, whose signature is not read.
    signedBy: text("signed_by"),
    status: text("status").notNull().default("active"),
    installedBy: text("installed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    installedAt: isoTimestamptz("installed_at").notNull(),
    removedAt: isoTimestamptz("removed_at"),
    // The worker breaker: paused until this time, after `pauses` trips in a row; failures before `resumedAt` no longer count.
    pausedUntil: isoTimestamptz("paused_until"),
    pauses: integer("pauses").notNull().default(0),
    resumedAt: isoTimestamptz("resumed_at"),
    // When its version finished installing: NULL is an install cut short, and the card shows no run from before it.
    updatedAt: isoTimestamptz("updated_at"),
  },
  (t) => [
    uniqueIndex("extension_installations_live_slug_idx")
      .on(t.slug)
      .where(sql`${t.status} <> 'removed'`),
    check(
      "extension_installations_status_check",
      sql`${t.status} IN ('active', 'incompatible', 'removed')`,
    ),
    check(
      "extension_installations_removed_check",
      sql`(${t.status} = 'removed') = (${t.removedAt} IS NOT NULL)`,
    ),
    check(
      "extension_installations_origin_check",
      sql`${t.origin} IN ('upload', 'profile')`,
    ),
    check(
      "extension_installations_signed_by_check",
      sql`${t.signedBy} IN ('production', 'development')`,
    ),
    check(
      "extension_installations_profile_signed_check",
      sql`${t.origin} <> 'profile' OR ${t.signedBy} IS NOT NULL`,
    ),
  ],
);

// One trigger and everything the extension did for it. Team and user ids are plain text: the log outlives them.
export const extensionRuns = pgTable(
  "extension_runs",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    // NULL only for Deplo dropping data no installation is on record for.
    installationId: text("installation_id").references(
      () => extensionInstallations.id,
    ),
    // NULL: an instance trigger, seen only by an instance admin.
    teamId: text("team_id"),
    triggeredByUser: text("triggered_by_user"),
    trigger: text("trigger").notNull(),
    mainAction: text("main_action").notNull(),
    startedAt: isoTimestamptz("started_at").notNull(),
    // NULL while a worker run is going: an update waits for it before switching version.
    finishedAt: isoTimestamptz("finished_at"),
    // Set when the worker failed: what the breaker counts. A refusal it left uncaught is not a failure.
    failure: text("failure"),
    error: text("error"),
  },
  (t) => [
    index("extension_runs_installation_idx").on(t.installationId, t.startedAt),
    index("extension_runs_failed_idx")
      .on(t.installationId, t.startedAt)
      .where(sql`${t.failure} IS NOT NULL`),
    index("extension_runs_started_idx").on(t.startedAt),
    check(
      "extension_runs_trigger_check",
      sql`${t.trigger} IN ('ui', 'cron', 'event', 'webhook', 'install')`,
    ),
    check(
      "extension_runs_installation_check",
      sql`${t.installationId} IS NOT NULL OR (${t.trigger} = 'install' AND ${t.teamId} IS NULL AND ${t.triggeredByUser} IS NULL)`,
    ),
    check(
      "extension_runs_failure_check",
      sql`${t.failure} IN ('crash', 'timeout', 'memory', 'exception')`,
    ),
  ],
);

// One row per yes or no of the Judge, written before the action runs (ADR-0053).
export const extensionDecisions = pgTable(
  "extension_decisions",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    runId: text("run_id")
      .notNull()
      .references(() => extensionRuns.id),
    teamId: text("team_id"),
    // Swept after 14 days, or sooner when the log is over its cap: see `isSuperficial`.
    superficial: boolean("superficial").notNull().default(false),
    action: text("action").notNull(),
    capability: text("capability"),
    userPermission: text("user_permission"),
    decision: text("decision").notNull(),
    reason: text("reason"),
    target: text("target"),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    index("extension_decisions_run_idx").on(t.runId, t.seq),
    index("extension_decisions_team_created_idx").on(t.teamId, t.createdAt),
    index("extension_decisions_superficial_idx")
      .on(t.createdAt)
      .where(sql`${t.superficial}`),
    check(
      "extension_decisions_decision_check",
      sql`${t.decision} IN ('allow', 'deny')`,
    ),
    check(
      "extension_decisions_reason_check",
      sql`(${t.decision} = 'deny') = (${t.reason} IS NOT NULL)`,
    ),
  ],
);

// What a person set for an extension, one value for the whole instance. By slug, like its storage: kept data waits for a reinstall.
export const extensionSettings = pgTable(
  "extension_settings",
  {
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    // The type it was set under: a manifest that changes it finds the setting empty, so a secret is never shown.
    type: text("type").notNull(),
    valueEnc: text("value_enc").notNull(),
    // An admin let this destination be a private address.
    allowPrivate: boolean("allow_private").notNull().default(false),
    updatedAt: isoTimestamptz("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.slug, t.name] }),
    check(
      "extension_settings_type_check",
      sql`${t.type} IN ('string', 'secret', 'url')`,
    ),
  ],
);

// Where `net.fetch.approved` may go, by slug like its settings: who approved is plain text, so it outlives the account.
export const extensionDestinations = pgTable(
  "extension_destinations",
  {
    slug: text("slug").notNull(),
    origin: text("origin").notNull(),
    // An instance admin let it be a private address.
    allowPrivate: boolean("allow_private").notNull().default(false),
    approvedBy: text("approved_by").notNull(),
    approvedAt: isoTimestamptz("approved_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.slug, t.origin] })],
);

// What an extension's worker last drew in a slot, on the one resource the slot is about; no row, nothing drawn.
export const extensionBadges = pgTable(
  "extension_badges",
  {
    installationId: text("installation_id")
      .notNull()
      .references(() => extensionInstallations.id, { onDelete: "cascade" }),
    slot: text("slot").notNull(),
    appId: text("app_id").references(() => apps.id, { onDelete: "cascade" }),
    deploymentId: text("deployment_id").references(() => deployments.id, {
      onDelete: "cascade",
    }),
    domainId: text("domain_id").references(() => domains.id, {
      onDelete: "cascade",
    }),
    databaseId: text("database_id").references(() => databases.id, {
      onDelete: "cascade",
    }),
    serverId: text("server_id").references(() => servers.id, {
      onDelete: "cascade",
    }),
    label: text("label"),
    tone: text("tone"),
    rows: jsonb("rows"),
    points: jsonb("points"),
    updatedAt: isoTimestamptz("updated_at").notNull(),
  },
  (t) => [
    // One index per resource, not a key: a column a row leaves empty cannot be in one.
    uniqueIndex("extension_badges_app_uq").on(
      t.installationId,
      t.slot,
      t.appId,
    ),
    uniqueIndex("extension_badges_deployment_uq").on(
      t.installationId,
      t.slot,
      t.deploymentId,
    ),
    uniqueIndex("extension_badges_domain_uq").on(
      t.installationId,
      t.slot,
      t.domainId,
    ),
    uniqueIndex("extension_badges_database_uq").on(
      t.installationId,
      t.slot,
      t.databaseId,
    ),
    index("extension_badges_app_idx").on(t.appId),
    index("extension_badges_deployment_idx").on(t.deploymentId),
    index("extension_badges_domain_idx").on(t.domainId),
    index("extension_badges_database_idx").on(t.databaseId),
    // Not unique: a Deplo move can place two old servers on one here.
    index("extension_badges_server_idx").on(t.serverId),
    check(
      "extension_badges_subject_check",
      sql`num_nonnulls(${t.appId}, ${t.deploymentId}, ${t.domainId}, ${t.databaseId}, ${t.serverId}) = 1`,
    ),
    check(
      "extension_badges_tone_check",
      sql`${t.tone} IN ('neutral', 'success', 'warning', 'error')`,
    ),
  ],
);

// A function permission of reach `instance`, given to one person for every team: no role holds it (decisions §4i).
export const extensionUserGrants = pgTable(
  "extension_user_grants",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    grantedAt: isoTimestamptz("granted_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permission] })],
);
