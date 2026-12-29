import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { isoTimestamptz } from "../columns";
import { apps } from "./apps";
import { servers } from "./servers";
import { teams, users } from "./identity";

/** An App that follows the App Store's signed releases; no row means its compose is its team's own. */
export const appStoreInstalls = pgTable("app_store_installs", {
  appId: text("app_id")
    .primaryKey()
    .references(() => apps.id, { onDelete: "cascade" }),
  templateSlug: text("template_slug").notNull(),
  variantSlug: text("variant_slug").notNull(),
  release: integer("release").notNull(),
  version: text("version").notNull(),
  autoUpdate: boolean("auto_update").notNull().default(true),
  // Failed or undone: never installed by itself again, a newer one is.
  heldRelease: integer("held_release"),
  createdAt: isoTimestamptz("created_at").notNull(),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});

export const appStoreUpdates = pgTable(
  "app_store_updates",
  {
    id: text("id").primaryKey(),
    appId: text("app_id")
      .notNull()
      .references(() => apps.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    fromRelease: integer("from_release").notNull(),
    fromVersion: text("from_version").notNull(),
    toRelease: integer("to_release").notNull(),
    toVersion: text("to_version").notNull(),
    automatic: boolean("automatic").notNull(),
    status: text("status").notNull(),
    phase: text("phase"),
    error: text("error"),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Read before the App is touched: one that was stopped ends stopped.
    wasRunning: boolean("was_running").notNull(),
    // The copy of its data, on the server the App ran on, sealed with a key made for this update.
    serverId: text("server_id").references(() => servers.id, {
      onDelete: "set null",
    }),
    objectKey: text("object_key"),
    sha256: text("sha256"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    identityEnc: text("identity_enc"),
    archiveDeletedAt: isoTimestamptz("archive_deleted_at"),
    composeBefore: text("compose_before").notNull(),
    startedAt: isoTimestamptz("started_at").notNull(),
    heartbeatAt: isoTimestamptz("heartbeat_at").notNull(),
    finishedAt: isoTimestamptz("finished_at"),
  },
  (t) => [
    index("app_store_updates_app_started_idx").on(t.appId, t.startedAt),
    index("app_store_updates_team_idx").on(t.teamId),
    index("app_store_updates_server_idx").on(t.serverId),
    index("app_store_updates_created_by_idx").on(t.createdByUserId),
    uniqueIndex("app_store_updates_running_uq")
      .on(t.appId)
      .where(sql`${t.status} = 'running'`),
  ],
);

/** What an update added or changed beside the compose, so that it can be put back without asking the App Store. */
export const appStoreUpdateChanges = pgTable(
  "app_store_update_changes",
  {
    updateId: text("update_id")
      .notNull()
      .references(() => appStoreUpdates.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    // NULL when it was not there before.
    contentBefore: text("content_before"),
  },
  (t) => [primaryKey({ columns: [t.updateId, t.kind, t.name] })],
);
