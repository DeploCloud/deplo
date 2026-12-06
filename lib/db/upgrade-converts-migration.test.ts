import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { type PGlite, types } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { makeEmptyTestPg } from "./test-harness";
import { isoTimestampParser } from "./timestamp-parser";
import { schema } from "./schema";
import { __setTestDb, __resetTestDb } from "./client";
import { loadEnvVarsForApp } from "../data/app-graph-load";
import { loadSharedVarsForApp } from "../data/shared-vars/deploy-entries";
import { resolveEnvEntries } from "../deploy/env-resolve";

// 0293 and 0294 on a 0.8.4-shaped database: what reached past its team is converted, never dropped in silence.
const MIG_DIR = path.join(process.cwd(), "lib", "db", "migrations");
const T0 = "2026-01-01T00:00:00.000Z";
let pg: PGlite;

async function applyFile(file: string): Promise<void> {
  const sql = readFileSync(path.join(MIG_DIR, file), "utf8");
  for (const chunk of sql.split("--> statement-breakpoint"))
    if (chunk.trim()) await pg.exec(chunk);
}

before(async () => {
  pg = await makeEmptyTestPg({
    parsers: {
      [types.TIMESTAMPTZ]: isoTimestampParser,
      [types.TIMESTAMP]: isoTimestampParser,
    },
  });
  const files = readdirSync(MIG_DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  for (const f of files.filter((f) => f < "0293")) await applyFile(f);

  await pg.exec(`
    insert into teams (id, name, slug, plan, created_at) values
      ('team_a', 'A', 'a', 'free', '${T0}'), ('team_b', 'B', 'b', 'free', '${T0}'), ('team_c', 'C', 'c', 'free', '${T0}');
    insert into servers (id, name, host, type, status, ip, docker_version, traefik_enabled, cpu_cores, memory_mb, disk_gb, created_at)
      values ('srv_1', 's', 'h', 'remote', 'online', '10.0.0.1', '27', true, 1, 1024, 10, '${T0}');
    insert into apps (id, name, slug, team_id, server_id, source, status, auto_deploy, created_at, updated_at) values
      ('app_a1', 'a1', 'a1', 'team_a', 'srv_1', 'image', 'running', false, '${T0}', '${T0}'),
      ('app_a2', 'a2', 'a2', 'team_a', 'srv_1', 'image', 'running', false, '${T0}', '${T0}'),
      ('app_b1', 'b1', 'b1', 'team_b', 'srv_1', 'image', 'running', false, '${T0}', '${T0}'),
      ('app_b2', 'b2', 'b2', 'team_b', 'srv_1', 'image', 'running', false, '${T0}', '${T0}'),
      ('app_c1', 'c1', 'c1', 'team_c', 'srv_1', 'image', 'running', false, '${T0}', '${T0}');
    insert into env_vars (id, app_id, key, value_enc, type, created_at, updated_at)
      values ('env_b2', 'app_b2', 'G_TOKEN', 'own-b2', 'plain', '${T0}', '${T0}');
    insert into env_var_targets (env_var_id, target) values ('env_b2', 'production');

    insert into shared_env_vars (id, team_id, key, value_enc, type, auto_inject, created_at, updated_at) values
      ('svar_global', null, 'G_TOKEN', 'enc-g', 'secret', true, '${T0}', '${T0}'),
      ('svar_db', 'team_a', 'DATABASE_URL', 'enc-db', 'secret', true, '${T0}', '${T0}'),
      ('svar_api', 'team_a', 'API_KEY', 'enc-api', 'plain', false, '${T0}', '${T0}'),
      ('svar_local', 'team_b', 'PLAIN_LOCAL', 'enc-local', 'plain', false, '${T0}', '${T0}'),
      ('svar_shadow_g', null, 'SHADOW', 'enc-shadow-g', 'plain', true, '${T0}', '${T0}'),
      ('svar_shadow_a', 'team_a', 'SHADOW', 'enc-shadow-a', 'plain', false, '${T0}', '${T0}');
    insert into shared_env_var_targets (var_id, target) values ('svar_global', 'production');
    insert into shared_env_var_teams (var_id, team_id) values
      ('svar_global', 'team_a'), ('svar_global', 'team_b'), ('svar_db', 'team_a'),
      ('svar_api', 'team_a'), ('svar_api', 'team_c'), ('svar_local', 'team_b'), ('svar_shadow_g', 'team_a');
    insert into shared_env_var_apps (var_id, app_id) values
      ('svar_api', 'app_a1'), ('svar_api', 'app_c1'), ('svar_local', 'app_b1'), ('svar_shadow_a', 'app_a2');

    insert into notification_channels (id, team_id, kind, name, url, created_at) values
      ('nch_mm', 'team_a', 'mattermost', 'Ops chat', 'https://chat.acme.com/hooks/x', '${T0}'),
      ('nch_ntfy', 'team_a', 'ntfy', 'Phone', 'https://ntfy.sh', '${T0}'),
      ('nch_discord', 'team_a', 'discord', '', 'https://discord.example/hook', '${T0}');
    insert into notification_alerts (channel_id, alert_key, enabled) values ('nch_mm', 'deploy_failed', true);
  `);

  for (const f of files.filter((f) => f >= "0293")) await applyFile(f);
  __setTestDb(drizzle(pg, { schema }));
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

async function production(appId: string): Promise<Record<string, string>> {
  const [vars, shared] = await Promise.all([
    loadEnvVarsForApp(appId),
    loadSharedVarsForApp(appId),
  ]);
  return Object.fromEntries(
    resolveEnvEntries("production", appId, vars, shared).map((e) => [
      e.key,
      e.valueEnc,
    ]),
  );
}

test("every App deploys the values it received on 0.8.4", async () => {
  assert.deepEqual(await production("app_a1"), {
    G_TOKEN: "enc-g",
    DATABASE_URL: "enc-db",
    API_KEY: "enc-api",
    SHADOW: "enc-shadow-g",
  });
  assert.deepEqual(await production("app_a2"), {
    G_TOKEN: "enc-g",
    DATABASE_URL: "enc-db",
    SHADOW: "enc-shadow-a",
  });
  assert.deepEqual(await production("app_b1"), {
    G_TOKEN: "enc-g",
    PLAIN_LOCAL: "enc-local",
  });
  assert.deepEqual(await production("app_b2"), { G_TOKEN: "own-b2" });
  assert.deepEqual(await production("app_c1"), { API_KEY: "enc-api" });
});

test("each variable now belongs to one team, and no link crosses a team", async () => {
  const stray = await pg.query(`
    select v.id from shared_env_vars v where v.team_id is null or v.auto_inject
    union all
    select l.var_id from shared_env_var_apps l join shared_env_vars v on v.id = l.var_id
      join apps a on a.id = l.app_id where a.team_id <> v.team_id
    union all
    select t.var_id from shared_env_var_teams t join shared_env_vars v on v.id = t.var_id
      where t.team_id <> v.team_id`);
  assert.deepEqual(stray.rows, []);
  const copies = await pg.query<{ team_id: string; key: string; type: string }>(
    `select team_id, key, type from shared_env_vars order by team_id, key, type`,
  );
  assert.deepEqual(
    copies.rows.map((r) => `${r.team_id}:${r.key}:${r.type}`),
    [
      "team_a:API_KEY:plain",
      "team_a:DATABASE_URL:secret",
      "team_a:G_TOKEN:secret",
      "team_a:SHADOW:plain",
      "team_a:SHADOW:plain",
      "team_b:G_TOKEN:secret",
      "team_b:PLAIN_LOCAL:plain",
      "team_c:API_KEY:plain",
    ],
  );
});

test("each team is told in Activity what changed", async () => {
  const rows = await pg.query<{ team_id: string; message: string }>(
    `select team_id, message from activities order by team_id, message`,
  );
  assert.deepEqual(
    rows.rows.map((r) => `${r.team_id}: ${r.message}`),
    [
      "team_a: Shared variables from outside this team are now its own copies, linked to the same Apps: G_TOKEN, SHADOW.",
      "team_a: Shared variables now reach only this team, linked to each App that used them: API_KEY, DATABASE_URL.",
      'team_a: The ntfy alert channel "Phone" was removed: Deplo no longer sends to it. Add an email, Slack, Discord, Telegram, Microsoft Teams or webhook channel to keep getting these alerts.',
      "team_b: Shared variables from outside this team are now its own copies, linked to the same Apps: G_TOKEN.",
      "team_c: Shared variables from outside this team are now its own copies, linked to the same Apps: API_KEY.",
    ],
  );
});

test("a Mattermost channel carries on as Slack with its alerts; the others are untouched", async () => {
  const rows = await pg.query<{ id: string; kind: string; url: string }>(
    `select id, kind, url from notification_channels order by id`,
  );
  assert.deepEqual(rows.rows, [
    { id: "nch_discord", kind: "discord", url: "https://discord.example/hook" },
    { id: "nch_mm", kind: "slack", url: "https://chat.acme.com/hooks/x" },
  ]);
  const alerts = await pg.query(
    `select alert_key from notification_alerts where channel_id = 'nch_mm'`,
  );
  assert.equal(alerts.rows.length, 1);
});
