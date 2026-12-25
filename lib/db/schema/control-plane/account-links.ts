import { index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { apps } from "./apps";
import { teams, users } from "./identity";

// A single-use link that lets its person in: to choose their first password, or straight to a team or an App.
export const accountLinks = pgTable(
  "account_links",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"activation" | "login">().notNull(),
    tokenHash: text("token_hash").notNull(),
    targetTeamId: text("target_team_id").references(() => teams.id, {
      onDelete: "cascade",
    }),
    targetAppId: text("target_app_id").references(() => apps.id, {
      onDelete: "cascade",
    }),
    expiresAt: isoTimestamptz("expires_at").notNull(),
    usedAt: isoTimestamptz("used_at"),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("account_links_token_hash_uq").on(t.tokenHash),
    index("account_links_user_idx").on(t.userId, t.kind),
  ],
);
