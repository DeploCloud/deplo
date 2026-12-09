import { sql } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";

import { isoTimestamptz } from "./columns";

export const schedulerLease = pgTable("scheduler_lease", {
  name: text("name").primaryKey(),
  owner: text("owner").notNull(),
  heartbeatAt: isoTimestamptz("heartbeat_at")
    .notNull()
    .default(sql`now()`),
  acquiredAt: isoTimestamptz("acquired_at")
    .notNull()
    .default(sql`now()`),
});
