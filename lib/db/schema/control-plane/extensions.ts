import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { users } from "./identity";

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
    status: text("status").notNull().default("active"),
    installedBy: text("installed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    installedAt: isoTimestamptz("installed_at").notNull(),
    removedAt: isoTimestamptz("removed_at"),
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
  ],
);
