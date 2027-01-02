import {
  pgTable,
  text,
  integer,
  boolean,
  primaryKey,
  uniqueIndex,
  index,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { isoTimestamptz } from "../columns";
import { apps } from "./apps";

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    username: text("username").notNull(),
    name: text("name").notNull(),
    role: text("role").notNull(),
    isInstanceAdmin: boolean("is_instance_admin").notNull().default(false),
    suspended: boolean("suspended").notNull().default(false),
    canConfigureTraefik: boolean("can_configure_traefik")
      .notNull()
      .default(false),
    canExposePorts: boolean("can_expose_ports").notNull().default(false),
    canMountHostVolumes: boolean("can_mount_host_volumes")
      .notNull()
      .default(false),
    avatarColor: text("avatar_color").notNull(),
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    // Set when the installer created the account with a temporary password.
    mustChangePassword: boolean("must_change_password")
      .notNull()
      .default(false),
    emailVerified: boolean("email_verified").notNull().default(true),
    image: text("image"),
    // Null is automatic: the browser's language, then the instance default (ADR-0054).
    locale: text("locale"),
    // False only for who was here when the update brought it (0361): a new account never sees the 1.0 news.
    v1Seen: boolean("v1_seen").notNull().default(true),
    updatedAt: isoTimestamptz("updated_at")
      .notNull()
      .default(sql`now()`),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`),
    uniqueIndex("users_username_uq").on(t.username),
  ],
);

export const teams = pgTable(
  "teams",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    // Frozen after creation: the API takes it in X-Deplo-Team instead of the id, so a rename breaks every caller.
    slug: text("slug").notNull(),
    plan: text("plan").notNull(),
    founderUserId: text("founder_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    requireTwoFactor: boolean("require_two_factor").notNull().default(false),
    mcpEnabled: boolean("mcp_enabled").notNull().default(true),
    backupDefaultSeededAt: isoTimestamptz("backup_default_seeded_at"),
    image: text("image"),
    // DEP-279: a suspended team is read-only and stopped; a closing one is deleted after terminate_after.
    suspendedAt: isoTimestamptz("suspended_at"),
    suspendedReason: text("suspended_reason"),
    // Where a suspended team's members go to pay; given by whoever suspended it.
    suspendedPayUrl: text("suspended_pay_url"),
    terminateAfter: isoTimestamptz("terminate_after"),
    // When that closure was decided: one from before this Deplo was copied is held (ADR-0035).
    closingSince: isoTimestamptz("closing_since"),
    // Set by whoever provisions the team for its Apps alone: it goes with its last App.
    deleteWhenEmpty: boolean("delete_when_empty").notNull().default(false),
    // Where its first workload goes, given by whoever provisions it. No foreign key: a server gone is one not found.
    plannedServerId: text("planned_server_id"),
    // Its Apps may send mail on port 25, which a server with Origin closes to everyone.
    smtpOpen: boolean("smtp_open").notNull().default(false),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [uniqueIndex("teams_slug_uq").on(t.slug)],
);

// DEP-278: the row exists = the team has a ceiling, and no member holds a capability outside it.
export const teamCeilings = pgTable("team_ceilings", {
  teamId: text("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

export const teamCeilingCapabilities = pgTable(
  "team_ceiling_capabilities",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teamCeilings.teamId, { onDelete: "cascade" }),
    capability: text("capability").notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.capability] })],
);

// DEP-279: what was running when the team or App was suspended, so reactivation starts only that.
export const suspensionRunning = pgTable(
  "suspension_running",
  {
    kind: text("kind").notNull(),
    id: text("id").notNull(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    // The suspended App this row belongs to; null is the team's own suspension.
    appId: text("app_id").references((): AnyPgColumn => apps.id, {
      onDelete: "cascade",
    }),
    // Set while the server did not stop it; the lifecycle sweep tries again.
    stopError: text("stop_error"),
    // Since when its server answers and the start a reactivation owes fails.
    startFailedAt: isoTimestamptz("start_failed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.id] }),
    index("suspension_running_team_idx").on(t.teamId),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    status: text("status").notNull(),
    invitedBy: text("invited_by").notNull(),
    expiresAt: isoTimestamptz("expires_at").notNull(),
    createdAt: isoTimestamptz("created_at").notNull(),
    acceptedAt: isoTimestamptz("accepted_at"),
  },
  (t) => [
    uniqueIndex("invites_token_hash_uq").on(t.tokenHash),
    uniqueIndex("invites_team_email_pending_uq")
      .on(t.teamId, t.email)
      .where(sql`${t.status} = 'pending'`),
  ],
);

export const inviteCapabilities = pgTable(
  "invite_capabilities",
  {
    inviteId: text("invite_id")
      .notNull()
      .references(() => invites.id, { onDelete: "cascade" }),
    capability: text("capability").notNull(),
  },
  (t) => [primaryKey({ columns: [t.inviteId, t.capability] })],
);

export const registrationLinks = pgTable(
  "registration_links",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    tokenEnc: text("token_enc"),
    status: text("status").notNull(),
    mode: text("mode").notNull().default("own_team"),
    createdBy: text("created_by").notNull(),
    usedByUsername: text("used_by_username"),
    expiresAt: isoTimestamptz("expires_at").notNull(),
    createdAt: isoTimestamptz("created_at").notNull(),
    usedAt: isoTimestamptz("used_at"),
  },
  (t) => [uniqueIndex("registration_links_token_hash_uq").on(t.tokenHash)],
);

export const registrationLinkTeams = pgTable(
  "registration_link_teams",
  {
    id: text("id").primaryKey(),
    linkId: text("link_id")
      .notNull()
      .references(() => registrationLinks.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
  },
  (t) => [
    uniqueIndex("registration_link_teams_link_team_uq").on(t.linkId, t.teamId),
    index("registration_link_teams_link_idx").on(t.linkId),
  ],
);

export const registrationLinkTeamCapabilities = pgTable(
  "registration_link_team_capabilities",
  {
    linkTeamId: text("link_team_id")
      .notNull()
      .references(() => registrationLinkTeams.id, { onDelete: "cascade" }),
    capability: text("capability").notNull(),
  },
  (t) => [primaryKey({ columns: [t.linkTeamId, t.capability] })],
);
