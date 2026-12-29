import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  bigint,
  boolean,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { apps } from "./apps";
import { databases } from "./databases";
import { teams } from "./identity";

export const activities = pgTable(
  "activities",
  {
    id: text("id").primaryKey(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    // NULL: an instance event, listed in every team but only to an instance admin.
    teamId: text("team_id").references(() => teams.id, {
      onDelete: "cascade",
    }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    // The sentence's key in the `activity` messages; NULL for a sentence written before it had one.
    messageKey: text("message_key"),
    actor: text("actor").notNull(),
    actorUserId: text("actor_user_id"),
    actorProvider: text("actor_provider"),
    // The extension that acted, by slug, beside the person it acted for (ADR-0053 §5).
    actorExtension: text("actor_extension"),
    // The extension run that did it; the run itself may be swept first.
    runId: text("run_id"),
    appId: text("app_id").references(() => apps.id, {
      onDelete: "set null",
    }),
    databaseId: text("database_id").references(() => databases.id, {
      onDelete: "set null",
    }),
    // The workload changed servers with this entry: a move. The charts mark it.
    serverChange: boolean("server_change").notNull().default(false),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    index("activities_team_created_idx").on(t.teamId, t.createdAt, t.seq),
    // An instance admin's list also reads the entries of no team, so no team narrows it.
    index("activities_created_idx").on(t.createdAt, t.seq),
    index("activities_app_idx").on(t.appId),
    index("activities_database_idx").on(t.databaseId),
    index("activities_run_idx")
      .on(t.runId)
      .where(sql`${t.runId} IS NOT NULL`),
    index("activities_actor_created_idx").on(t.actorUserId, t.createdAt),
  ],
);

// One value of a keyed sentence. `kind`: s(tring), n(umber), d(ate), e(rror key, its own params as `name.param`).
export const activityParams = pgTable(
  "activity_params",
  {
    activityId: text("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.name] })],
);
