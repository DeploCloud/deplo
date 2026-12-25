import {
  pgTable,
  text,
  integer,
  bigint,
  boolean,
  primaryKey,
  index,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { teams } from "./identity";
import { servers } from "./servers";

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
  // Set while usage is at 80% or more, so the team is told once per crossing.
  diskWarned: boolean("disk_warned").notNull().default(false),
  backupWarned: boolean("backup_warned").notNull().default(false),
});

// The last reading of a team on one server; the counters are kept raw to integrate by delta.
export const teamServerUsage = pgTable(
  "team_server_usage",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    diskBytes: bigint("disk_bytes", { mode: "number" }).notNull().default(0),
    counterId: text("counter_id").notNull().default(""),
    counterIn: bigint("counter_in", { mode: "number" }).notNull().default(0),
    counterOut: bigint("counter_out", { mode: "number" }).notNull().default(0),
    sampledAt: isoTimestamptz("sampled_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.serverId] })],
);

// What each App or database (`prj_`, `db_`) of a team with a quota used at the last sample.
export const teamWorkloadUsage = pgTable(
  "team_workload_usage",
  {
    workloadId: text("workload_id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    serverId: text("server_id").notNull(),
    cpuMillis: integer("cpu_millis").notNull(),
    memoryBytes: bigint("memory_bytes", { mode: "number" }).notNull(),
    sampledAt: isoTimestamptz("sampled_at").notNull(),
  },
  (t) => [index("team_workload_usage_team_idx").on(t.teamId)],
);

// The last reading of an App or database on one server, kept for one it left: its counter there still counts on.
export const workloadServerUsage = pgTable(
  "workload_server_usage",
  {
    workloadId: text("workload_id").notNull(),
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    // NULL = not measured, or no longer on this server.
    diskBytes: bigint("disk_bytes", { mode: "number" }),
    counterId: text("counter_id").notNull().default(""),
    counterIn: bigint("counter_in", { mode: "number" }).notNull().default(0),
    counterOut: bigint("counter_out", { mode: "number" }).notNull().default(0),
    sampledAt: isoTimestamptz("sampled_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workloadId, t.serverId] }),
    index("workload_server_usage_team_idx").on(t.teamId),
  ],
);

// One App's or database's part of `team_traffic`. No row = that month was not measured.
export const workloadTraffic = pgTable(
  "workload_traffic",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    workloadId: text("workload_id").notNull(),
    month: text("month").notNull(),
    bytesIn: bigint("bytes_in", { mode: "number" }).notNull().default(0),
    bytesOut: bigint("bytes_out", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.workloadId, t.month] })],
);

// Bytes a team's Apps sent and received in a month (UTC, "2026-12").
export const teamTraffic = pgTable(
  "team_traffic",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    bytesIn: bigint("bytes_in", { mode: "number" }).notNull().default(0),
    bytesOut: bigint("bytes_out", { mode: "number" }).notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.month] })],
);
