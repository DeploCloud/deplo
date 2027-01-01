import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import { schema } from "../db/schema";

// Which key a re-keyed column is sealed with: lib/crypto's `secrets`, or Better Auth's own.
export type MoveKey = "secrets" | "better-auth";

type TablePolicy =
  | {
      kind: "copy";
      // Opened on the old Deplo, sealed again under the new one's DEPLO_SECRET.
      rekey?: Readonly<Record<string, MoveKey>>;
      // The new Deplo keeps its own value: the table is merged by primary key, never wiped.
      keepTarget?: readonly string[];
      // Written NULL: the row they point at is not copied.
      nullOnCopy?: readonly string[];
      // Inserted NULL and set once every table is in: they close a foreign-key cycle.
      deferred?: readonly string[];
      // Read for the server map, never inserted: this Deplo keeps its own servers.
      mapped?: true;
      // Must land on a server here: the copy refuses a row whose server the map leaves out.
      needsServer?: readonly string[];
    }
  // Never copied; `clear` empties it on the new Deplo when the copy lands.
  | { kind: "skip"; clear?: boolean }
  // Belongs to the machine it is on: never copied, never wiped.
  | { kind: "local" };

const COPY: TablePolicy = { kind: "copy" };
const SECRET: MoveKey = "secrets";
const BA: MoveKey = "better-auth";

export const MOVE_TABLES: Readonly<Record<string, TablePolicy>> = {
  account: COPY,
  // Hashes only: an activation link mailed before the move still opens on the new Deplo.
  account_links: COPY,
  activities: COPY,
  activity_params: COPY,
  api_token_apps: COPY,
  api_token_capabilities: COPY,
  api_token_folders: COPY,
  api_token_projects: COPY,
  api_token_teams: COPY,
  api_tokens: COPY,
  app_basic_auth_users: { kind: "copy", rekey: { password_enc: SECRET } },
  app_build: COPY,
  app_build_method_settings: COPY,
  app_environments: COPY,
  app_grants: COPY,
  app_mounts: COPY,
  app_ports: COPY,
  app_traefik_labels: COPY,
  app_preview_env_vars: { kind: "copy", rekey: { value_enc: SECRET } },
  // Run by the old Deplo on its own servers; the deployments they built stay as history.
  app_previews: { kind: "skip" },
  app_store_installs: COPY,
  // Their copies of the App's data stay on the old Deplo's servers.
  app_store_update_changes: { kind: "local" },
  app_store_updates: { kind: "local" },
  app_volumes: COPY,
  apps: {
    kind: "copy",
    rekey: { deploy_hook_token_enc: SECRET },
    deferred: ["latest_deployment_id"],
    // A server move in flight is between the old servers; the copy fills the app here itself.
    nullOnCopy: ["migrate_from_server_id"],
    needsServer: ["server_id"],
  },
  backup_destination: {
    kind: "copy",
    rekey: {
      access_key_enc: SECRET,
      secret_key_enc: SECRET,
      age_identity_enc: SECRET,
    },
    needsServer: ["server_id"],
  },
  backup_runs: COPY,
  backups: COPY,
  cron_job_env: { kind: "copy", rekey: { value_enc: SECRET } },
  cron_jobs: COPY,
  cron_runs: COPY,
  database_mounts: COPY,
  databases: {
    kind: "copy",
    rekey: { connection_string_enc: SECRET },
    needsServer: ["server_id"],
  },
  deplo_move_pauses: { kind: "local" },
  deplo_move_servers: { kind: "local" },
  deplo_move_workloads: { kind: "local" },
  deplo_moves: { kind: "local" },
  deplo_release_cache: { kind: "local" },
  // The history of this install's own updates.
  deplo_update_log: { kind: "local" },
  deployment_logs: COPY,
  // Derived: the next deploy on the new Deplo takes them again.
  deployment_screenshots: { kind: "skip" },
  deployments: { kind: "copy", nullOnCopy: ["preview_id"] },
  dns_provider_teams: COPY,
  // A tunnel's connector runs in a server's proxy stack the old Deplo wrote; the new one makes its own.
  dns_provider_tunnels: { kind: "skip" },
  dns_providers: { kind: "copy", rekey: { api_token_enc: SECRET } },
  docker_cleanup_runs: COPY,
  domain_cors_origins: COPY,
  domain_dns_records: { kind: "copy", nullOnCopy: ["tunnel_id"] },
  domain_middlewares: COPY,
  domains: COPY,
  env_var_targets: COPY,
  env_example_keys: COPY,
  env_vars: { kind: "copy", rekey: { value_enc: SECRET } },
  environment_grants: COPY,
  environments: COPY,
  extension_badges: COPY,
  extension_decisions: COPY,
  extension_destinations: COPY,
  extension_installations: COPY,
  extension_runs: COPY,
  extension_settings: { kind: "copy", rekey: { value_enc: SECRET } },
  extension_user_grants: COPY,
  epss_scores: { kind: "skip" },
  folder_grants: COPY,
  folders: { kind: "copy", deferred: ["parent_id"] },
  git_connections: {
    kind: "copy",
    rekey: { token_enc: SECRET, webhook_secret_enc: SECRET },
  },
  github_apps: {
    kind: "copy",
    rekey: {
      client_secret_enc: SECRET,
      webhook_secret_enc: SECRET,
      private_key_enc: SECRET,
    },
  },
  // A cache, and GitHub's budget for this address: the new Deplo has its own.
  github_cache: { kind: "local" },
  github_installation: COPY,
  github_limits: { kind: "local" },
  github_user_tokens: {
    kind: "copy",
    rekey: { token_enc: SECRET, refresh_token_enc: SECRET },
  },
  // Read again from the new Deplo's own servers (ADR-0038).
  image_inventories: { kind: "skip" },
  image_inventory_packages: { kind: "skip" },
  // ADR-0056: the brand moves with the instance.
  instance_branding: COPY,
  instance_settings: {
    kind: "copy",
    rekey: {
      vapid_private_key_enc: SECRET,
      panel_tunnel_api_token_enc: SECRET,
      email_secret_enc: SECRET,
    },
    // What describes this machine, this install and its own servers: the old fleet stays with the old Deplo.
    keepTarget: [
      "panel_url",
      "panel_fallback_disabled",
      "panel_move_domain",
      "panel_move_https",
      "panel_tunnel_hostname",
      "panel_tunnel_account_id",
      "panel_tunnel_zone_id",
      "panel_tunnel_id",
      "panel_tunnel_dns_record_id",
      "panel_tunnel_api_token_enc",
      "profile",
      "booted_version",
      "agent_rollout_by",
      "network_sweep_at",
      "network_sweep_failed",
      "takeover_platform",
      "takeover_state",
      "takeover_error",
      "takeover_run_id",
      "takeover_seen_external_at",
      "usage_reports_enabled",
      "usage_instance_id",
      "usage_instance_id_minted_at",
      "usage_report_sent_at",
      "welcome_seen_at",
      "security_checked_at",
      "security_failing_since",
      "kev_fetched_at",
    ],
  },
  invite_capabilities: COPY,
  kev_cves: { kind: "skip" },
  invites: COPY,
  membership_capabilities: COPY,
  memberships: COPY,
  migration_run_db_hosts: COPY,
  migration_run_items: COPY,
  migration_run_members: COPY,
  migration_run_servers: COPY,
  migration_run_targets: COPY,
  migration_runs: { kind: "copy", rekey: { api_key_enc: SECRET } },
  migration_source_addresses: COPY,
  monitoring_settings: COPY,
  notification_alerts: COPY,
  notification_channels: {
    kind: "copy",
    rekey: { secret_enc: SECRET, secret2_enc: SECRET },
  },
  oauth_access_token: { kind: "copy", nullOnCopy: ["session_id"] },
  oauth_client: { kind: "copy", rekey: { client_secret: BA } },
  // A replay cache of assertion ids that expire within minutes.
  oauth_client_assertion: { kind: "skip" },
  oauth_client_resource: COPY,
  oauth_consent: COPY,
  oauth_refresh_token: {
    kind: "copy",
    rekey: { rotation_replay_response: BA },
    nullOnCopy: ["session_id"],
  },
  oauth_resource: COPY,
  osv_affected: { kind: "skip" },
  osv_ranges: { kind: "skip" },
  // The update stops this install has passed (ADR-0041); a new Deplo has passed its own.
  passed_update_stops: { kind: "local" },
  passkey: COPY,
  // The old Deplo's own deleted teams, which it goes on cleaning up after.
  pending_backup_sweeps: { kind: "local" },
  // The old Deplo's clean-up of its own servers; this Deplo's queue stays.
  pending_teardowns: { kind: "skip" },
  project_grants: COPY,
  projects: COPY,
  push_subscriptions: COPY,
  rate_limits: { kind: "skip" },
  registration_link_team_capabilities: COPY,
  registration_link_teams: COPY,
  registration_links: { kind: "copy", rekey: { token_enc: SECRET } },
  registries: { kind: "copy", rekey: { password_enc: SECRET } },
  scheduler_lease: { kind: "skip" },
  // The old machines' addresses: this Deplo keeps the pool of its own.
  server_ip_addresses: { kind: "local" },
  server_ip_subnets: { kind: "local" },
  // Only as history: one still held is copied closed (decision 2026-12-25).
  ip_assignments: COPY,
  ip_ports_left: { kind: "skip", clear: true },
  // Whose an App or a database was, for the logs of that time.
  workload_transfers: COPY,
  // Probed again on the new Deplo's own link.
  server_reach_probes: { kind: "skip", clear: true },
  security_findings: { kind: "skip", clear: true },
  // A team's decisions, with who made them: they move with the team.
  security_ignores: COPY,
  // Updates of this Deplo's own fleet against its own pin.
  server_agent_updates: { kind: "local" },
  // What this Deplo's own fleet said over Hello: the next Hello writes it again.
  server_agent_capabilities: { kind: "local" },
  // The keys this Deplo's own servers rotated away from.
  server_retired_certs: { kind: "local" },
  // The old Deplo's machines: read for the server map and team access, never inserted.
  server_teams: { kind: "copy", mapped: true },
  servers: { kind: "copy", mapped: true },
  // Signed with the old Deplo's key, so everyone signs in again on the new one.
  session: { kind: "skip", clear: true },
  shared_env_var_apps: COPY,
  shared_env_var_environments: COPY,
  shared_env_var_projects: COPY,
  shared_env_var_targets: COPY,
  shared_env_var_teams: COPY,
  shared_env_vars: { kind: "copy", rekey: { value_enc: SECRET } },
  team_app_order: COPY,
  team_database_order: COPY,
  team_folder_order: COPY,
  team_project_order: COPY,
  team_role_capabilities: COPY,
  team_role_scope_apps: COPY,
  team_role_scope_environments: COPY,
  team_role_scope_folders: COPY,
  team_role_scope_projects: COPY,
  team_roles: COPY,
  teams: COPY,
  team_ceiling_capabilities: COPY,
  team_ceilings: COPY,
  team_quotas: COPY,
  team_traffic: COPY,
  workload_traffic: COPY,
  // Sampled again by the Deplo that receives the servers.
  team_server_usage: { kind: "skip", clear: true },
  team_workload_usage: { kind: "skip", clear: true },
  workload_server_usage: { kind: "skip", clear: true },
  suspension_running: COPY,
  // Re-read from each proxy: a server's import starts over on the Deplo it links to.
  tls_certificate_kept: { kind: "skip", clear: true },
  tls_certificate_teams: COPY,
  tls_certificates: { kind: "copy", rekey: { key_pem_enc: SECRET } },
  two_factor: { kind: "copy", rekey: { secret: BA, backup_codes: BA } },
  users: COPY,
  verification: { kind: "skip", clear: true },
  workload_images: { kind: "skip", clear: true },
};

export interface ForeignKey {
  table: string;
  columns: string[];
  foreignTable: string;
  foreignColumns: string[];
  onDelete: string;
}

// Constraints that exist only in the SQL migrations, so drizzle's schema cannot report them.
const SQL_ONLY_FOREIGN_KEYS: readonly ForeignKey[] = [
  {
    table: "api_tokens",
    columns: ["oauth_client_id"],
    foreignTable: "oauth_client",
    foreignColumns: ["client_id"],
    onDelete: "cascade",
  },
];

interface TableShape {
  name: string;
  columns: string[];
  notNull: Set<string>;
  primaryKey: string[];
}

let shapes: Map<string, TableShape> | null = null;
let fks: ForeignKey[] | null = null;
let order: string[] | null = null;

function pgTables(): PgTable[] {
  return (Object.values(schema) as unknown[]).filter((v): v is PgTable =>
    is(v, PgTable),
  );
}

export function tableShapes(): Map<string, TableShape> {
  if (shapes) return shapes;
  shapes = new Map();
  for (const t of pgTables()) {
    const c = getTableConfig(t);
    const primaryKey = c.primaryKeys[0]?.columns.map((col) => col.name) ?? [];
    shapes.set(c.name, {
      name: c.name,
      columns: c.columns.map((col) => col.name),
      notNull: new Set(
        c.columns.filter((col) => col.notNull).map((col) => col.name),
      ),
      primaryKey: primaryKey.length
        ? primaryKey
        : c.columns.filter((col) => col.primary).map((col) => col.name),
    });
  }
  return shapes;
}

export function foreignKeys(): ForeignKey[] {
  if (fks) return fks;
  fks = [...SQL_ONLY_FOREIGN_KEYS];
  for (const t of pgTables()) {
    const c = getTableConfig(t);
    for (const fk of c.foreignKeys) {
      const ref = fk.reference();
      fks.push({
        table: c.name,
        columns: ref.columns.map((col) => col.name),
        foreignTable: getTableConfig(ref.foreignTable).name,
        foreignColumns: ref.foreignColumns.map((col) => col.name),
        onDelete: fk.onDelete ?? "no action",
      });
    }
  }
  return fks;
}

function policyOf(table: string): TablePolicy {
  const p = MOVE_TABLES[table];
  if (!p) throw new Error(`Table ${table} has no Deplo move policy.`);
  return p;
}

export function copyPolicy(table: string) {
  const p = policyOf(table);
  if (p.kind !== "copy") throw new Error(`Table ${table} is not copied.`);
  return p;
}

// A foreign key the copy order honours: both ends copied, not a self-reference, no deferred column.
export function orderingEdge(fk: ForeignKey): boolean {
  if (fk.table === fk.foreignTable) return false;
  const from = MOVE_TABLES[fk.table];
  const to = MOVE_TABLES[fk.foreignTable];
  if (from?.kind !== "copy" || to?.kind !== "copy") return false;
  return !fk.columns.some((c) => from.deferred?.includes(c));
}

// Parents before children; ties broken by name, so both Deplos compute the same list.
export function copyOrder(): string[] {
  if (order) return order;
  const tables = [...tableShapes().keys()]
    .filter((t) => MOVE_TABLES[t]?.kind === "copy")
    .sort();
  const parents = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const fk of foreignKeys())
    if (orderingEdge(fk)) parents.get(fk.table)!.add(fk.foreignTable);
  const out: string[] = [];
  const placed = new Set<string>();
  while (out.length < tables.length) {
    const next = tables.find(
      (t) => !placed.has(t) && [...parents.get(t)!].every((p) => placed.has(p)),
    );
    if (!next) {
      const rest = tables.filter((t) => !placed.has(t));
      throw new Error(
        `Foreign keys form a cycle between ${rest.join(", ")}: defer one of the columns in lib/deplo-move/tables.ts.`,
      );
    }
    out.push(next);
    placed.add(next);
  }
  order = out;
  return out;
}

// Server ids kept without a constraint, so history outlives its server: remapped like the rest.
export const UNCONSTRAINED_SERVER_COLUMNS: Readonly<
  Record<string, readonly string[]>
> = {
  deployments: ["server_id", "build_server_id"],
  ip_assignments: ["server_id"],
  migration_run_servers: ["to_id"],
  migration_run_targets: ["server_id", "build_server_id"],
  teams: ["planned_server_id"],
};

const serverCols = new Map<string, string[]>();

// Every column of a table that names a server: rewritten through the server map on the way in.
export function serverColumns(table: string): string[] {
  let cols = serverCols.get(table);
  if (!cols) {
    const constrained = foreignKeys()
      .filter((fk) => fk.table === table && fk.foreignTable === "servers")
      .flatMap((fk) => fk.columns);
    cols = [
      ...new Set([
        ...constrained,
        ...(UNCONSTRAINED_SERVER_COLUMNS[table] ?? []),
      ]),
    ];
    serverCols.set(table, cols);
  }
  return cols;
}

// The copied tables that lose a row whose server the map leaves out (any other table nulls it, or refuses).
export function serverDroppedTables(): string[] {
  return copyOrder().filter((table) => {
    const p = copyPolicy(table);
    if (p.mapped) return false;
    const notNull = tableShapes().get(table)!.notNull;
    return serverColumns(table).some(
      (c) => notNull.has(c) && !p.needsServer?.includes(c),
    );
  });
}

// The foreign-key columns of a merged table that point into copied tables: NULL while the copy runs.
export function mergeForeignColumns(table: string): string[] {
  return foreignKeys()
    .filter(
      (fk) =>
        fk.table === table && MOVE_TABLES[fk.foreignTable]?.kind === "copy",
    )
    .flatMap((fk) => fk.columns);
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
