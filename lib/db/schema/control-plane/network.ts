import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  boolean,
  primaryKey,
  index,
  check,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { teams } from "./identity";
import { servers } from "./servers";

/** dedicated: given one address at a time. team: the whole of it is one team's. */
export type SubnetUse = "shared" | "dedicated" | "team";

// No row: the address follows its subnet, or is out of the pool. left_out: its subnet never gives it.
export const serverIpAddresses = pgTable(
  "server_ip_addresses",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    kind: text("kind").notNull(),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.address] }),
    check(
      "server_ip_addresses_kind_check",
      sql`${t.kind} IN ('shared', 'dedicated', 'left_out')`,
    ),
  ],
);

// A server's addresses taken by the block. Two never overlap, on any server.
export const serverIpSubnets = pgTable(
  "server_ip_subnets",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    cidr: text("cidr").notNull(),
    use: text("use").$type<SubnetUse>().notNull(),
    // Whose it is with the use `team`; null while it waits for one, as after its team is deleted.
    teamId: text("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    createdAt: isoTimestamptz("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.cidr] }),
    index("server_ip_subnets_team_idx").on(t.teamId),
    check(
      "server_ip_subnets_use_check",
      sql`${t.use} IN ('shared', 'dedicated', 'team')`,
    ),
  ],
);

// Kept 24 months after release for abuse lookups: no foreign key, so it outlives its team and server.
export const ipAssignments = pgTable(
  "ip_assignments",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull(),
    address: text("address").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    // Set when the address is one App's alone (a single-App team's add-on).
    appId: text("app_id"),
    appName: text("app_name"),
    billingClientRef: text("billing_client_ref"),
    assignedBy: text("assigned_by").notNull(),
    assignedAt: isoTimestamptz("assigned_at").notNull(),
    releasedBy: text("released_by"),
    releasedAt: isoTimestamptz("released_at"),
    // Released, and still being taken off the server: the maintenance sweep goes on with one a restart cut short.
    releaseOpen: boolean("release_open").notNull().default(false),
  },
  (t) => [
    index("ip_assignments_server_idx").on(t.serverId, t.address),
    index("ip_assignments_team_idx").on(t.teamId),
    uniqueIndex("ip_assignments_held_uq")
      .on(t.serverId, t.address)
      .where(sql`${t.releasedAt} IS NULL`),
  ],
);

export type PortsKind = "app" | "database";

// Workloads whose ports a release could not move: the address is given to nobody until they render again (decision 2026-12-25).
export const ipPortsLeft = pgTable(
  "ip_ports_left",
  {
    assignmentId: text("assignment_id")
      .notNull()
      .references(() => ipAssignments.id, { onDelete: "cascade" }),
    kind: text("kind").$type<PortsKind>().notNull(),
    workloadId: text("workload_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.assignmentId, t.kind, t.workloadId] }),
    index("ip_ports_left_workload_idx").on(t.kind, t.workloadId),
    check("ip_ports_left_kind_check", sql`${t.kind} IN ('app', 'database')`),
  ],
);

/** When an App or a database went to another team, so a log row goes to the team of its time. No foreign key: it outlives both. */
export const workloadTransfers = pgTable(
  "workload_transfers",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<PortsKind>().notNull(),
    workloadId: text("workload_id").notNull(),
    fromTeamId: text("from_team_id").notNull(),
    toTeamId: text("to_team_id").notNull(),
    at: isoTimestamptz("at").notNull(),
  },
  (t) => [
    index("workload_transfers_workload_idx").on(t.workloadId, t.at),
    check(
      "workload_transfers_kind_check",
      sql`${t.kind} IN ('app', 'database')`,
    ),
  ],
);

// The last host check of a server, one row per probe.
export const serverReachProbes = pgTable(
  "server_reach_probes",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => servers.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    target: text("target").notNull(),
    address: text("address").notNull(),
    port: integer("port").notNull(),
    reachable: boolean("reachable").notNull(),
    expected: boolean("expected").notNull(),
    checkedAt: isoTimestamptz("checked_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.position] })],
);
