import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  integer,
  boolean,
  primaryKey,
  index,
  check,
  jsonb,
} from "drizzle-orm/pg-core";

import { isoTimestamptz } from "../columns";
import { servers } from "./servers";

// No row: the address is out of the pool.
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
      sql`${t.kind} IN ('shared', 'dedicated')`,
    ),
  ],
);

export interface PortsLeftOn {
  apps: string[];
  databases: string[];
}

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
    // Workloads whose ports a release could not move: the address is given to nobody until they render again (decision 2026-12-25).
    portsLeftOn: jsonb("ports_left_on").$type<PortsLeftOn>(),
  },
  (t) => [
    index("ip_assignments_server_idx").on(t.serverId, t.address),
    index("ip_assignments_team_idx").on(t.teamId),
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
