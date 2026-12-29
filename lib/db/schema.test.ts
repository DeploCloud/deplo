import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { PGlite } from "@electric-sql/pglite";

import journal from "./migrations/meta/_journal.json";
import previousStable from "./previous-stable.json";
import { makeTestDb, type TestDb } from "./test-harness";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  void db;
});

after(async () => {
  await pg.close();
});

const PRE_EXISTING = [
  "account",
  "session",
  "verification",
  "two_factor",
  "passkey",
  "scheduler_lease",
  "oauth_client",
  "oauth_consent",
  "oauth_access_token",
  "oauth_refresh_token",
  "oauth_resource",
  "oauth_client_resource",
  "oauth_client_assertion",
] as const;

const CONTROL_PLANE = [
  "users",
  "teams",
  "team_ceilings",
  "team_quotas",
  "team_traffic",
  "team_server_usage",
  "team_workload_usage",
  "workload_server_usage",
  "workload_traffic",
  "server_ip_addresses",
  "server_ip_subnets",
  "ip_assignments",
  "ip_ports_left",
  "workload_transfers",
  "server_reach_probes",
  "team_ceiling_capabilities",
  "suspension_running",
  "folders",
  "folder_grants",
  "projects",
  "project_grants",
  "app_grants",
  "environment_grants",
  "team_project_order",
  "environments",
  "app_environments",
  "memberships",
  "membership_capabilities",
  "team_roles",
  "team_role_capabilities",
  "team_role_scope_projects",
  "team_role_scope_environments",
  "team_role_scope_folders",
  "team_role_scope_apps",
  "invites",
  "invite_capabilities",
  "account_links",
  "registration_links",
  "registration_link_teams",
  "registration_link_team_capabilities",
  "team_app_order",
  "team_folder_order",
  "servers",
  "server_teams",
  "server_agent_capabilities",
  "server_retired_certs",
  "server_agent_updates",
  "dns_provider_teams",
  "dns_provider_tunnels",
  "dns_providers",
  "docker_cleanup_runs",
  "monitoring_settings",
  "instance_settings",
  "passed_update_stops",
  "deplo_update_log",
  "deplo_release_cache",
  "github_cache",
  "github_limits",
  "migration_runs",
  "migration_run_db_hosts",
  "migration_run_items",
  "migration_run_members",
  "migration_source_addresses",
  "migration_run_targets",
  "migration_run_servers",
  "rate_limits",
  "apps",
  "app_build",
  "app_build_method_settings",
  "app_store_installs",
  "app_store_update_changes",
  "app_store_updates",
  "app_volumes",
  "app_ports",
  "app_traefik_labels",
  "app_mounts",
  "deployments",
  "deployment_logs",
  "deployment_screenshots",
  "app_previews",
  "app_preview_env_vars",
  "pending_teardowns",
  "env_example_keys",
  "env_vars",
  "env_var_targets",
  "domains",
  "domain_cors_origins",
  "domain_dns_records",
  "domain_middlewares",
  "app_basic_auth_users",
  "databases",
  "database_mounts",
  "team_database_order",
  "backup_destination",
  "backups",
  "backup_runs",
  "pending_backup_sweeps",
  "cron_jobs",
  "cron_job_env",
  "cron_runs",
  "api_tokens",
  "api_token_capabilities",
  "api_token_teams",
  "api_token_projects",
  "api_token_folders",
  "api_token_apps",
  "activities",
  "extension_installations",
  "extension_runs",
  "extension_settings",
  "extension_badges",
  "extension_destinations",
  "extension_decisions",
  "extension_user_grants",
  "activity_params",
  "notification_channels",
  "notification_alerts",
  "push_subscriptions",
  "registries",
  "shared_env_vars",
  "shared_env_var_targets",
  "shared_env_var_environments",
  "shared_env_var_projects",
  "shared_env_var_apps",
  "shared_env_var_teams",
  "github_apps",
  "github_installation",
  "github_user_tokens",
  "git_connections",
  "deplo_moves",
  "deplo_move_servers",
  "deplo_move_workloads",
  "deplo_move_pauses",
  "image_inventories",
  "image_inventory_packages",
  "workload_images",
  "osv_affected",
  "osv_ranges",
  "kev_cves",
  "epss_scores",
  "security_findings",
  "security_ignores",
  "tls_certificates",
  "tls_certificate_teams",
  "tls_certificate_kept",
  "instance_branding",
] as const;

async function publicTables(): Promise<Set<string>> {
  const r = await pg.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'`,
  );
  return new Set(r.rows.map((x) => x.table_name));
}

test("schema: every designed table exists and there are no extras", async () => {
  const expected = new Set<string>([
    ...PRE_EXISTING,
    ...CONTROL_PLANE,
    ...Object.values(snapshot(PREVIOUS_STABLE_LAST))
      .map((t) => t.name)
      .filter((t) => !UNREAD_BY_PREVIOUS_STABLE.has(t)),
  ]);
  const got = await publicTables();
  got.delete("__drizzle_migrations");

  const missing = [...expected].filter((t) => !got.has(t)).sort();
  const extra = [...got].filter((t) => !expected.has(t)).sort();

  assert.deepEqual(missing, [], `missing tables: ${missing.join(", ")}`);
  assert.deepEqual(extra, [], `unexpected tables: ${extra.join(", ")}`);
});

test("schema: the two control-plane enums exist with the designed values", async () => {
  const r = await pg.query<{ enum_name: string; values: string }>(
    `select t.typname as enum_name,
            string_agg(e.enumlabel, ',' order by e.enumsortorder) as values
       from pg_type t
       join pg_enum e on e.enumtypid = t.oid
      group by t.typname`,
  );
  const byName = new Map(r.rows.map((x) => [x.enum_name, x.values]));

  assert.equal(
    byName.get("deployment_log_level"),
    "info,warn,error,debug,command,success",
  );
  assert.equal(byName.get("github_account_type"), "User,Organization");
});

test("schema: the load-bearing constraints from PLAN §2 are present", async () => {
  const idx = await pg.query<{ indexname: string }>(
    `select indexname from pg_indexes where schemaname='public'`,
  );
  const indexes = new Set(idx.rows.map((x) => x.indexname));
  for (const name of [
    "domains_one_primary_uq",
    "invites_team_email_pending_uq",
    "users_email_lower_uq",
    "domains_name_pathprefix_uq",
    "servers_cert_fingerprint_uq",
    "backup_runs_running_idx",
    "cron_runs_running_idx",
    "cron_runs_dedupe_uq",
    "cron_jobs_enabled_idx",
    "git_connections_webhook_token_uq",
  ]) {
    assert.ok(indexes.has(name), `index ${name} should exist`);
  }

  const chk = await pg.query<{ conname: string }>(
    `select conname from pg_constraint where contype='c'`,
  );
  const checks = new Set(chk.rows.map((x) => x.conname));
  assert.ok(checks.has("backups_target_kind_xor"), "backups XOR check");
  assert.ok(checks.has("cron_jobs_target_kind_xor"), "cron jobs XOR check");
  assert.ok(
    checks.has("servers_role_exclusive"),
    "server role exclusivity check",
  );
});

test("schema: the append-only tables carry a bigint identity seq", async () => {
  for (const table of [
    "activities",
    "deployments",
    "backup_runs",
    "cron_runs",
  ]) {
    const r = await pg.query<{ is_identity: string; data_type: string }>(
      `select is_identity, data_type from information_schema.columns
        where table_schema='public' and table_name=$1 and column_name='seq'`,
      [table],
    );
    assert.equal(r.rows[0]?.is_identity, "YES", `${table}.seq is identity`);
    assert.equal(r.rows[0]?.data_type, "bigint", `${table}.seq is bigint`);
  }
  const logs = await pg.query<{ is_identity: string }>(
    `select is_identity from information_schema.columns
      where table_schema='public' and table_name='deployment_logs' and column_name='id'`,
  );
  assert.equal(logs.rows[0]?.is_identity, "YES");
});

// Drizzle's migrator skips every entry not newer than the last one applied.
test("schema: migration journal timestamps strictly increase", () => {
  journal.entries.slice(1).forEach((entry, i) => {
    const prev = journal.entries[i];
    assert.ok(entry.when > prev.when, `${entry.tag} is not after ${prev.tag}`);
  });
});

type Snapshot = {
  tables: Record<
    string,
    {
      name: string;
      columns: Record<string, { notNull: boolean; default?: unknown }>;
    }
  >;
};
const snapshot = (tag: string): Snapshot["tables"] =>
  JSON.parse(
    readFileSync(
      path.join(
        process.cwd(),
        "lib/db/migrations/meta",
        `${tag.slice(0, 4)}_snapshot.json`,
      ),
      "utf8",
    ),
  ).tables;

// The last stable release's last migration: the installer rolls a failed update back onto this
// database. `bun run api:snapshot` moves it at each stable release.
const PREVIOUS_STABLE_LAST = previousStable.lastMigration;
// Tables that release defines but only a Deplo move ever reads.
const UNREAD_BY_PREVIOUS_STABLE = new Set([
  "docker_cleanup_excluded_servers",
  "docker_cleanup_policy",
  "docker_cleanup_policy_scopes",
  "docker_cleanup_run_items",
  "installed_plugins",
]);

// Read from the migrated database, so a hand-written migration that keeps a column counts.
test("schema: the previous stable release still reads and writes this database", async () => {
  const r = await pg.query<{
    t: string;
    c: string;
    nullable: string;
    def: string | null;
  }>(
    `select table_name t, column_name c, is_nullable nullable,
            coalesce(column_default, nullif(is_identity, 'NO')) def
     from information_schema.columns where table_schema = 'public'`,
  );
  const now = new Map(r.rows.map((x) => [`${x.t}.${x.c}`, x]));
  const broken: string[] = [];
  const was = new Set<string>();
  const tables = new Set<string>();
  for (const t of Object.values(snapshot(PREVIOUS_STABLE_LAST)))
    for (const name of UNREAD_BY_PREVIOUS_STABLE.has(t.name)
      ? []
      : Object.keys(t.columns)) {
      tables.add(t.name);
      was.add(`${t.name}.${name}`);
      if (!now.has(`${t.name}.${name}`))
        broken.push(`${t.name}.${name} is gone`);
    }
  for (const [key, x] of now)
    if (tables.has(x.t) && !was.has(key) && x.nullable === "NO" && !x.def)
      broken.push(`${key} has no default`);
  assert.deepEqual(broken, []);
});

// A column only the previous stable still reads waits one release; after that a migration drops it.
test("schema: a column nothing reads any more is dropped", async () => {
  const r = await pg.query<{ t: string; c: string }>(
    `select table_name t, column_name c from information_schema.columns
     where table_schema = 'public'`,
  );
  const known = new Set<string>();
  for (const tag of [PREVIOUS_STABLE_LAST, journal.entries.at(-1)!.tag])
    for (const t of Object.values(snapshot(tag)))
      for (const c of Object.keys(t.columns)) known.add(`${t.name}.${c}`);
  const tables = new Set([...known].map((k) => k.split(".")[0]));
  const leftover = r.rows
    .filter((x) => tables.has(x.t) && !known.has(`${x.t}.${x.c}`))
    .map((x) => `${x.t}.${x.c}`);
  assert.deepEqual(leftover, [], "add a migration with DROP COLUMN IF EXISTS");
});

test("no index is NULLS LAST: ORDER BY ... DESC could not read it", async () => {
  // Leave `.desc()` off an index; Postgres reads an ascending one backwards.
  const { rows } = await pg.query<{ indexname: string }>(
    "select indexname from pg_indexes where schemaname = 'public' and indexdef like '%NULLS LAST%'",
  );
  assert.deepEqual(rows, []);
});
