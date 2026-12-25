import { pgTable, text, integer } from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { teams } from "./identity";

// What a team was sold. Values only: nothing reads them to limit it. NULL = not sold.
export const teamQuotas = pgTable("team_quotas", {
  teamId: text("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  cpuMillis: integer("cpu_millis"),
  memoryMb: integer("memory_mb"),
  pids: integer("pids"),
  diskGb: integer("disk_gb"),
  bandwidthMbit: integer("bandwidth_mbit"),
  maxApps: integer("max_apps"),
  maxDatabases: integer("max_databases"),
  backupGb: integer("backup_gb"),
  upgradeUrl: text("upgrade_url"),
  updatedAt: isoTimestamptz("updated_at").notNull(),
});
