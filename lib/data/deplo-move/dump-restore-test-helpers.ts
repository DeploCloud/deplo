import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { symmetricEncrypt } from "better-auth/crypto";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { deriveKey, encryptSecret, sha256Hex } from "../../crypto";
import {
  MOVE_TABLES,
  serverColumns,
  tableShapes,
} from "../../deplo-move/tables";
import { ipToHex } from "../../deploy/domains";
import { WILDCARD_DOMAIN } from "../../domains/wildcard-dns";
import { seedIdentity, USER_1, TEAM_A } from "../identity-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
} from "../app-graph-test-helpers";
import {
  seedBackup,
  seedDatabase,
  seedDestination,
  seedRun,
} from "../backup-test-helpers";
import { isSealed, openValue } from "./rekey";
import { type RestoreOptions } from "./restore";

export type Row = Record<string, unknown>;

export const T0 = "2026-01-01T00:00:00.000Z";
export const T1 = "2026-09-01T00:00:00.000Z";
const LOST_KEY = "a-secret-nobody-has-anymore-0000";
const OLD_KEY = "old-deplo-secret-1111111111111111";
const NEW_KEY = "new-deplo-secret-2222222222222222";
export const SELF_IP = "192.0.2.200";
export const HOST_IP = "198.51.100.10";
const WORKER_IP = "198.51.100.11";
export const PEER = "https://old.deplo.test";
export const generated = (word: string, ip: string) =>
  `${word}-${ipToHex(ip)}.${WILDCARD_DOMAIN}`;
// Both old workload servers land on the new machine; the build server is left out.
export const MAP = new Map<string, string | null>([
  ["srv_old_host", "srv_new_host"],
  ["srv_worker", "srv_new_host"],
  ["srv_builder", null],
]);
export const OPTS: RestoreOptions = { serverMap: MAP, peerUrl: PEER };
const ENV = ["DEPLO_SECRET", "DEPLO_SERVER_IP", "DEPLO_PUBLIC_URL"] as const;

let db: TestDb;
let pg: PGlite;
const savedEnv: Partial<Record<(typeof ENV)[number], string>> = {};

export const q = (text: string, params: unknown[] = []) =>
  pg.query(text, params);
export const baKey = () => deriveKey("better-auth").toString("hex");

export async function seedOldDeplo(): Promise<void> {
  process.env.DEPLO_SECRET = LOST_KEY;
  const lost = encryptSecret("sealed with a key nobody has");
  process.env.DEPLO_SECRET = OLD_KEY;

  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  for (const [id, name, ip] of [
    ["srv_old_host", "old-host", HOST_IP],
    ["srv_worker", "worker", WORKER_IP],
    ["srv_builder", "builder", "198.51.100.12"],
  ])
    await seedServerRow(db, {
      id,
      name,
      ip,
      host: ip,
      allTeams: false,
      buildOnly: id === "srv_builder",
      agent: {
        certFingerprint: `sha256:${name}`,
        certPem: "-----BEGIN CERTIFICATE-----",
        version: "1.0.0",
      },
    });
  await q(
    `insert into server_teams (server_id, team_id) values ('srv_worker', 'team_a'), ('srv_old_host', 'team_b'), ('srv_builder', 'team_a')`,
  );
  await q(
    `insert into pending_teardowns (id, server_id, deploy_key, project_label, label, next_attempt_at, created_at)
     values ('ptd_old', 'srv_old_host', 'gone', 'prj_gone', 'gone', $1, $1)`,
    [T0],
  );
  await q(
    `insert into team_roles (id, team_id, name, created_at) values ('role_dev', 'team_a', 'Developer', $1)`,
    [T0],
  );
  await q(
    `insert into team_role_capabilities (role_id, capability) values ('role_dev', 'deploy_apps')`,
  );
  await q(
    `update memberships set role_id = 'role_dev' where id = 'mem_user_2'`,
  );
  await q(
    `insert into projects (id, team_id, name, slug, created_at, updated_at) values ('prc_1', 'team_a', 'Shop', 'shop', $1, $1)`,
    [T0],
  );
  await q(
    `insert into environments (id, project_id, name, slug, kind, position, created_at, updated_at)
     values ('environ_1', 'prc_1', 'Production', 'production', 'production', 0, $1, $1)`,
    [T0],
  );
  // Children land in the table before their parents.
  await q(
    `insert into folders (id, team_id, name, created_at, updated_at)
     values ('fld_leaf', 'team_a', 'Leaf', $1, $1), ('fld_child', 'team_a', 'Child', $1, $1), ('fld_root', 'team_a', 'Root', $1, $1)`,
    [T0],
  );
  await q(`update folders set parent_id = 'fld_child' where id = 'fld_leaf'`);
  await q(`update folders set parent_id = 'fld_root' where id = 'fld_child'`);

  await seedApp(db, {
    id: "prj_web",
    serverId: "srv_worker",
    buildServerId: "srv_builder",
    folderId: "fld_child",
    projectId: "prc_1",
    environmentId: "environ_1",
    createdByUserId: USER_1,
  });
  await q(
    `update apps set deploy_hook_token_enc = $1, production_url = $2 where id = 'prj_web'`,
    [encryptSecret("hook-token"), `https://${generated("web", WORKER_IP)}`],
  );
  for (const [id, name, source] of [
    ["dom_auto", generated("web", WORKER_IP), "auto"],
    ["dom_other_ip", generated("api", HOST_IP), "auto"],
    ["dom_custom", "shop.example.com", null],
  ])
    await q(
      `insert into domains (id, app_id, name, status, is_primary, ssl, source, created_at)
       values ($1, 'prj_web', $2, 'valid', $3, true, $4, $5)`,
      [id, name, id === "dom_auto", source, T0],
    );
  await seedDeployment(db, {
    id: "dep_1",
    appId: "prj_web",
    serverId: "srv_worker",
  });
  await seedDeployment(db, {
    id: "dep_2",
    appId: "prj_web",
    serverId: "srv_worker",
  });
  await seedPreview(db, { id: "pv_7", appId: "prj_web", prNumber: 7 });
  await seedDeployment(db, {
    id: "dep_3",
    appId: "prj_web",
    previewId: "pv_7",
    prNumber: 7,
  });
  await q(
    `update apps set latest_deployment_id = 'dep_2' where id = 'prj_web'`,
  );
  await q(
    `update app_previews set latest_deployment_id = 'dep_3' where id = 'pv_7'`,
  );
  await q(
    `insert into app_environments (app_id, environment_id, latest_deployment_id, created_at, updated_at)
     values ('prj_web', 'environ_1', 'dep_2', $1, $1)`,
    [T0],
  );
  for (const text of ["build", "push", "up"])
    await q(
      `insert into deployment_logs (deployment_id, ts, level, text) values ('dep_2', $1, 'info', $2)`,
      [T0, text],
    );
  for (const [id, key, value, type] of [
    [
      "env_db",
      "DATABASE_URL",
      encryptSecret("postgres://app:pw@db/app"),
      "secret",
    ],
    ["env_plain", "GREETING", encryptSecret("hello"), "plain"],
    ["env_lost", "OLD_TOKEN", lost, "secret"],
  ])
    await q(
      `insert into env_vars (id, app_id, key, value_enc, type, created_by_user_id, created_at, updated_at)
       values ($1, 'prj_web', $2, $3, $4, 'user_1', $5, $5)`,
      [id, key, value, type, T0],
    );
  await q(
    `insert into env_var_targets (env_var_id, target) values ('env_db', 'production')`,
  );
  await q(
    `insert into shared_env_vars (id, team_id, key, value_enc, type, created_at, updated_at)
     values ('shv_1', 'team_a', 'SENTRY_DSN', $1, 'secret', $2, $2)`,
    [encryptSecret("https://sentry.example/1"), T0],
  );

  await seedDatabase(db, { id: "db_main", serverId: "srv_worker" });
  await seedDestination(db, { id: "dst_s3" });
  await seedDestination(db, { id: "dst_plain", legacyPlaintext: true });
  await seedDestination(db, {
    id: "dst_disk",
    kind: "server",
    serverId: "srv_worker",
  });
  await seedBackup(db, {
    id: "bk_1",
    destinationId: "dst_s3",
    databaseId: "db_main",
  });
  for (const id of ["run_1", "run_2"])
    await seedRun(db, {
      id,
      backupId: "bk_1",
      destinationId: "dst_s3",
      databaseId: "db_main",
    });

  await q(
    `insert into session (id, user_id, token, expires_at) values ('ses_old', 'user_1', 'old-session', '2030-01-01 00:00:00')`,
  );
  await q(
    `insert into two_factor (id, user_id, secret, backup_codes, locked_until)
     values ('tf_1', 'user_1', $1, $2, '2026-03-04 05:06:07.891')`,
    [
      await symmetricEncrypt({ key: baKey(), data: "TOTP-SEED" }),
      await symmetricEncrypt({ key: baKey(), data: '["aaaaa-bbbbb"]' }),
    ],
  );
  await q(
    `insert into passkey (id, user_id, public_key, credential_id, counter, device_type, backed_up, created_at)
     values ('pk_1', 'user_1', 'pub', 'cred-1', 3, 'singleDevice', true, '2026-02-01 10:00:00')`,
  );
  await q(
    `insert into oauth_client (id, client_id, client_secret, redirect_uris, scopes, metadata, created_at)
     values ('oc_1', 'client-abc', $1, array['https://ai.example/cb'], array['mcp'], '{"software":"x"}', '2026-02-01 10:00:00')`,
    [await symmetricEncrypt({ key: baKey(), data: "client-secret" })],
  );
  await q(
    `insert into oauth_resource (id, identifier, name) values ('ores_1', 'https://old.deplo.test/api/mcp', 'MCP')`,
  );
  await q(
    `insert into oauth_client_resource (id, client_id, resource_id) values ('ocr_1', 'client-abc', 'https://old.deplo.test/api/mcp')`,
  );
  await q(
    `insert into oauth_refresh_token (id, token, client_id, session_id, user_id, scopes, rotation_replay_response)
     values ('ort_1', 'rt-hash', 'client-abc', 'ses_old', 'user_1', array['mcp'], $1)`,
    [await symmetricEncrypt({ key: baKey(), data: '{"replay":true}' })],
  );
  await q(
    `insert into oauth_access_token (id, token, client_id, session_id, user_id, refresh_id, scopes)
     values ('oat_1', 'at-hash', 'client-abc', 'ses_old', 'user_1', 'ort_1', array['mcp'])`,
  );
  await q(
    `insert into api_tokens (id, user_id, name, token_hash, prefix, oauth_client_id, created_at)
     values ('tok_1', 'user_1', 'CI', $1, 'deplo_ab', 'client-abc', $2)`,
    [sha256Hex("deplo_abc"), T0],
  );
  await q(
    `insert into api_token_capabilities (token_id, capability) values ('tok_1', 'deploy_apps')`,
  );

  await q(
    `insert into instance_settings (id, owner_user_id, panel_url, vapid_public_key, vapid_private_key_enc, log_max_days, usage_instance_id, welcome_seen_at, network_sweep_failed, agent_rollout_by, booted_version, updated_at)
     values ('default', 'user_1', 'https://old.deplo.test', 'vapid-pub', $1, 30, 'old-usage', $2, 2, 'user_1', '0.4.0', $2)`,
    [encryptSecret("vapid-private"), T0],
  );
  await q(
    `insert into monitoring_settings (id, save_metrics, updated_at) values ('default', false, $1)`,
    [T0],
  );
  await q(
    `insert into notification_channels (id, team_id, kind, name, secret_enc, secret2_enc, created_at)
     values ('nch_1', 'team_a', 'webhook', 'Ops', '', $1, $2)`,
    [encryptSecret("signing-key"), T0],
  );
  await q(
    `insert into registries (id, team_id, name, type, registry_url, username, password_enc, created_at)
     values ('reg_1', 'team_a', 'GHCR', 'ghcr', 'ghcr.io', 'bot', $1, $2)`,
    [encryptSecret("ghcr-token"), T0],
  );
  for (const m of ["one", "two", "three"])
    await q(
      `insert into activities (id, team_id, type, message, actor, created_at) values ($1, 'team_a', 'deploy', $2, 'user_1', $3)`,
      [`act_${m}`, m, T0],
    );
}

// A fresh install on the new machine: one person, one team, its own server.
export async function becomeNewDeplo(
  hostId = "srv_new_host",
  fingerprint = "sha256:new-host",
): Promise<void> {
  await truncateAll(pg);
  process.env.DEPLO_SECRET = NEW_KEY;
  await seedIdentity(db, {
    teams: [{ id: "team_new", slug: "new" }],
    users: [{ id: "user_new", teamId: "team_new", role: "owner" }],
  });
  for (const [id, name, ip, print] of [
    [hostId, "new-host", SELF_IP, fingerprint],
    ["srv_new_spare", "new-spare", "192.0.2.201", "sha256:new-spare"],
  ])
    await seedServerRow(db, {
      id,
      name,
      ip,
      host: ip,
      allTeams: false,
      agent: {
        certFingerprint: print,
        certPem: "-----BEGIN CERTIFICATE-----",
        version: "1.0.0",
      },
    });
  await q(
    `insert into server_teams (server_id, team_id) values ($1, 'team_new'), ('srv_new_spare', 'team_new')`,
    [hostId],
  );
  await q(`update servers set certificates_imported_at = $1`, [T1]);
  await q(
    `insert into pending_teardowns (id, server_id, deploy_key, project_label, label, next_attempt_at, created_at)
     values ('ptd_new', $1, 'left', 'prj_left', 'left', $2, $2)`,
    [hostId, T1],
  );
  await q(
    `insert into session (id, user_id, token, expires_at) values ('ses_new', 'user_new', 'new-session', '2030-01-01 00:00:00')`,
  );
  await q(
    `insert into verification (id, identifier, value, expires_at) values ('ver_1', 'reset', 'x', '2030-01-01 00:00:00')`,
  );
  await q(
    `insert into instance_settings (id, owner_user_id, panel_url, usage_instance_id, booted_version, network_sweep_failed, agent_rollout_by, updated_at)
     values ('default', 'user_new', 'https://new.deplo.test', 'new-usage', '0.5.0', 0, 'user_new', $1)`,
    [T1],
  );
  await q(
    `insert into rate_limits (key, count, reset_at) values ('login:new', 1, $1)`,
    [T1],
  );
  await q(
    `insert into scheduler_lease (name, owner) values ('backups', 'new-process')`,
  );
  await q(
    `insert into deplo_moves (id, side, state, started_by, created_at, updated_at)
     values ('dmv_new', 'target', 'copying', 'Admin', $1, $1)`,
    [T1],
  );
  await q(
    `insert into activities (id, team_id, type, message, actor, created_at) values ('act_new', 'team_new', 'setup', 'Set up', 'user_new', $1)`,
    [T1],
  );
}

// Every table, re-keyed values opened under the key in force.
export async function snapshotAll(): Promise<Map<string, Row[]>> {
  const out = new Map<string, Row[]>();
  for (const [table, policy] of Object.entries(MOVE_TABLES)) {
    const res = await pg.query<{ j: string }>(
      `select row_to_json(t)::text as j from "${table}" t`,
    );
    const rekey = Object.entries(
      policy.kind === "copy" ? (policy.rekey ?? {}) : {},
    );
    const rows: Row[] = [];
    for (const { j } of res.rows) {
      const row = JSON.parse(j) as Row;
      for (const [c, key] of rekey) {
        const v = row[c];
        if (isSealed(v))
          row[c] = (await openValue(key, v)) ?? { unreadable: v };
      }
      rows.push(row);
    }
    out.set(table, sortRows(rows));
  }
  return out;
}

export function sortRows(rows: Row[]): Row[] {
  return [...rows].sort((a, b) =>
    JSON.stringify(a).localeCompare(JSON.stringify(b)),
  );
}

export async function collect(lines: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const line of lines) out.push(line);
  return out;
}

export async function* replay(lines: string[], pulled = { count: 0 }) {
  for (const line of lines) {
    pulled.count++;
    yield line;
  }
}

// What a copied row looks like once its servers are placed: dropped, nulled or rewritten through MAP.
export function placed(table: string, rows: Row[]): Row[] {
  const notNull = tableShapes().get(table)!.notNull;
  const out = new Map<string, Row>();
  for (const r of rows) {
    const row = { ...r };
    let keep = true;
    for (const c of serverColumns(table)) {
      if (typeof row[c] !== "string") continue;
      row[c] = MAP.get(row[c] as string) ?? null;
      if (row[c] === null && notNull.has(c)) keep = false;
    }
    if (keep) out.set(JSON.stringify(row), row);
  }
  return [...out.values()];
}

/** Registers the database, the fakes and what each test starts from. */
export function dumpRestoreFixture(): void {
  before(async () => {
    for (const k of ENV) savedEnv[k] = process.env[k];
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    process.env.DEPLO_SERVER_IP = SELF_IP;
    process.env.DEPLO_PUBLIC_URL = "https://new.deplo.test";
  });

  after(async () => {
    for (const k of ENV)
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    await truncateAll(pg);
  });
}
