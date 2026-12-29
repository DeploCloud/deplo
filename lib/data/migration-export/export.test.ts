import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import {
  appGrants,
  folderGrants,
  membershipCapabilities,
  memberships,
  teamRoleCapabilities,
  teamRoleScopeFolders,
  teamRoles,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  environments as environmentsTable,
  folders as foldersTable,
} from "../../db/schema/control-plane/projects";
import { createProject, reorderProjects } from "../projects/lifecycle";
import { ALL_CAPABILITIES } from "../../types/identity";
import { appPreviewEnvVars } from "../../db/schema/control-plane/env-vars";
import { cronJobEnv, cronJobs } from "../../db/schema/control-plane/crons";
import {
  gitConnections,
  registries,
} from "../../db/schema/control-plane/integrations";
import { encryptSecret } from "../../crypto";
import { insertDomain } from "../app-graph-load";
import { seedServer } from "../app-graph-test-helpers";
import { seedBackup, seedDestination, seedRun } from "../backup-test-helpers";
import { TEAM_A, USER_1 } from "../identity-test-helpers";
import { DEPLO_EXPORT_VERSION } from "../../migration/deplo/export-shape";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { exportTeamForMigration } from "./export";
import { ExportRefusedError, openWorkloadData } from "./data-stream";
import {
  INTRUDER,
  T0,
  USER_NO_REVEAL,
  as,
  resetExportFixture,
  uploadArchive,
} from "./export-test-helpers";
import type { Domain } from "../../types/domain";
import { saveFoundCertificates } from "../certificates/store";
import { ACME_CERT, ACME_KEY } from "../certificates/certificate-test-fixtures";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let db: TestDb;
let pg: PGlite;

let dataDir = "";
const priorDataDir = process.env.DEPLO_DATA_DIR;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  dataDir = mkdtempSync(join(tmpdir(), "deplo-export-"));
  process.env.DEPLO_DATA_DIR = dataDir;
});

after(async () => {
  __resetTestDb();
  await pg.close();
  if (priorDataDir === undefined) delete process.env.DEPLO_DATA_DIR;
  else process.env.DEPLO_DATA_DIR = priorDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => resetExportFixture(db, pg));

const seedDomain = (d: Partial<Domain> & { id: string; name: string }) =>
  insertDomain(db as unknown as Parameters<typeof insertDomain>[0], {
    appId: "prj_web",
    status: "valid",
    primary: false,
    redirectTo: null,
    ssl: true,
    source: "custom",
    createdAt: T0,
    ...d,
  });

async function listed(certificates: { certPem: string; keyPem: string }[]) {
  await pg.exec("truncate table tls_certificates cascade;");
  await saveFoundCertificates(certificates);
}

const certificateOf = async (userId: string, host: string) =>
  (await as(userId, TEAM_A, () => exportTeamForMigration())).apps
    .find((a) => a.id === "prj_web")
    ?.domains.find((d) => d.host === host)?.certificate;

const CRON_ROW = {
  teamId: TEAM_A,
  description: "nightly",
  service: null,
  schedule: "0 3 * * *",
  timezone: "Europe/Rome",
  shell: "bash",
  command: "./cleanup.sh",
  enabled: false,
  timeoutSeconds: 600,
  maxAttempts: 3,
  overlap: "allow",
  keepRuns: 20,
  workdir: "/srv",
  user: "app",
  createdAt: T0,
  updatedAt: T0,
};

async function seedGitConnection() {
  await db.insert(gitConnections).values({
    id: "gitc_acme",
    teamId: TEAM_A,
    provider: "gitlab",
    label: "Acme GitLab",
    baseUrl: "https://gitlab.acme.com",
    allowPrivateEndpoint: false,
    username: "oauth2",
    tokenEnc: encryptSecret("glpat-secret"),
    webhookSecretEnc: encryptSecret("w"),
    webhookToken: "wht_acme",
    createdAt: T0,
    createdBy: USER_1,
  });
}

async function withoutCapability(userId: string, capability: string) {
  await db
    .delete(membershipCapabilities)
    .where(
      and(
        eq(membershipCapabilities.membershipId, `mem_${userId}`),
        eq(membershipCapabilities.capability, capability),
      ),
    );
}

async function seedRegistry() {
  await db.insert(registries).values({
    id: "reg_acme",
    teamId: TEAM_A,
    name: "Acme images",
    type: "generic",
    registryUrl: "registry.acme.com",
    username: "ci",
    passwordEnc: encryptSecret("reg-password"),
    createdAt: T0,
  });
}

test("the export carries the team's apps and databases with their secret values", async () => {
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(out.version, DEPLO_EXPORT_VERSION);
  assert.equal(out.team.id, TEAM_A);
  assert.equal(out.instance, instanceFingerprint());

  const web = out.apps.find((a) => a.id === "prj_web");
  assert.ok(web);
  assert.deepEqual(web.env.map((e) => [e.key, e.value, e.secret]).sort(), [
    ["API_KEY", "s3cr3t", true],
    ["PUBLIC_URL", "https://example.com", false],
  ]);
  assert.deepEqual(web.basicAuth, [
    { username: "alice", password: "hunter22" },
  ]);
  assert.match(web.compose ?? "", /image: nginx/);
  assert.ok(
    web.data.volumes.every((v) => v.name.startsWith("deplo-prj_web")),
    "volume names are the ones on the host",
  );

  const main = out.databases.find((d) => d.id === "db_main");
  assert.equal(main?.password, "pw");
  assert.equal(main?.data.volumes[0]?.name, "deplo-db-main_db-main-data");
});

test("the export carries every preview setting and override", async () => {
  await seedServer(db, "srv_previews");
  await db
    .update(appsTable)
    .set({
      previewBaseDomain: "pr.example.com",
      previewMaxActive: 7,
      previewTtlDays: 14,
      previewForkPolicy: "deny",
      previewServerId: "srv_previews",
      previewHttps: true,
      previewAutoDeploy: false,
      previewPort: 8080,
      previewBuildDrafts: true,
      previewComment: false,
      previewRequiredLabels: "preview\nqa",
    })
    .where(eq(appsTable.id, "prj_web"));
  await db.insert(appPreviewEnvVars).values([
    {
      id: "penv_1",
      appId: "prj_web",
      key: "API_URL",
      valueEnc: encryptSecret("https://staging.example.com"),
      type: "plain",
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: "penv_2",
      appId: "prj_web",
      key: "STRIPE_KEY",
      valueEnc: encryptSecret("sk_test"),
      type: "secret",
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const web = out.apps.find((a) => a.id === "prj_web");
  assert.deepEqual(web?.preview, {
    baseDomain: "pr.example.com",
    maxActive: 7,
    ttlDays: 14,
    forkPolicy: "deny",
    serverId: "srv_previews",
    https: true,
    autoDeploy: false,
    port: 8080,
    buildDrafts: true,
    comment: false,
    requiredLabels: "preview\nqa",
  });
  assert.deepEqual(web?.previewEnv, [
    { key: "API_URL", value: "https://staging.example.com", secret: false },
    { key: "STRIPE_KEY", value: "sk_test", secret: true },
  ]);
});

test("another team's apps never leave in this team's export", async () => {
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(
    out.apps.some((a) => a.id === "prj_other"),
    false,
  );
});

test("a member who cannot reveal secrets cannot export", async () => {
  await assert.rejects(() =>
    as(USER_NO_REVEAL, TEAM_A, () => exportTeamForMigration()),
  );
});

test("reading the export is written to Activity once per sitting", async () => {
  await as(USER_1, TEAM_A, () => exportTeamForMigration());
  await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const rows = await db
    .select({ message: activities.message })
    .from(activities)
    .where(eq(activities.teamId, TEAM_A));
  assert.equal(rows.filter((r) => /another Deplo/.test(r.message)).length, 1);
});

test("an app in a private folder the reader cannot open is counted, never handed over", async () => {
  await db
    .delete(membershipCapabilities)
    .where(eq(membershipCapabilities.membershipId, `mem_${INTRUDER}`));
  await db.insert(membershipCapabilities).values(
    ALL_CAPABILITIES.filter((c) => c !== "manage_team").map((capability) => ({
      membershipId: `mem_${INTRUDER}`,
      capability,
    })),
  );
  await db.insert(foldersTable).values({
    id: "fld_private",
    teamId: TEAM_A,
    name: "Private",
    ownerUserId: USER_1,
    createdAt: T0,
    updatedAt: T0,
  });
  await db
    .update(appsTable)
    .set({ folderId: "fld_private" })
    .where(eq(appsTable.id, "prj_web"));

  const out = await as(INTRUDER, TEAM_A, () => exportTeamForMigration());
  assert.equal(
    out.apps.some((a) => a.id === "prj_web"),
    false,
  );
  assert.equal(out.withheld, 1);
  await assert.rejects(
    () =>
      as(INTRUDER, TEAM_A, () =>
        openWorkloadData(
          { kind: "app", id: "prj_web" },
          { volume: "deplo-prj_web-data" },
        ),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );

  const owner = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(owner.withheld, 0);
  assert.ok(owner.apps.some((a) => a.id === "prj_web"));
});

test("every backup destination, schedule and restore point leaves in the export", async () => {
  await seedDestination(db, { id: "dst_s3", name: "bucket" });
  await seedDestination(db, {
    id: "dst_disk",
    name: "disk",
    kind: "server",
    path: "/mnt/backups",
  });
  await seedBackup(db, {
    id: "bkp_off",
    destinationId: "dst_disk",
    databaseId: "db_main",
    schedule: "0 2 * * *",
    timezone: "Europe/Paris",
    enabled: false,
  });
  await seedRun(db, {
    id: "brun_ok",
    destinationId: "dst_s3",
    databaseId: "db_main",
    objectKey: "deplo/a/db_main/1.sql.gz.age",
    sizeBytes: 2048,
    sha256: "abc",
    startedAt: "2026-02-01T03:00:00.000Z",
  });
  await seedRun(db, {
    id: "brun_bad",
    destinationId: "dst_s3",
    databaseId: "db_main",
    status: "failed",
  });

  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const s3 = out.destinations.find((d) => d.name === "bucket");
  assert.match(s3?.ageIdentity ?? "", /^AGE-SECRET-KEY-/);
  assert.equal(s3?.provider, "aws");
  assert.deepEqual(
    out.serverDestinations?.map((d) => ({
      ...d,
      ageIdentity: !!d.ageIdentity,
    })),
    [
      {
        name: "disk",
        serverId: "srv_1",
        serverName: out.servers.find((s) => s.id === "srv_1")?.name ?? null,
        path: "/mnt/backups",
        ageIdentity: true,
      },
    ],
  );
  const main = out.databases.find((d) => d.id === "db_main")!;
  assert.deepEqual(main.backups, [
    {
      schedule: "0 2 * * *",
      enabled: false,
      timezone: "Europe/Paris",
      retentionCount: 7,
      destination: "disk",
    },
  ]);
  assert.deepEqual(main.backupRuns, [
    {
      destination: "bucket",
      objectKey: "deplo/a/db_main/1.sql.gz.age",
      sizeBytes: 2048,
      decryptedSizeBytes: null,
      sha256: "abc",
      startedAt: "2026-02-01T03:00:00.000Z",
      finishedAt: T0,
    },
  ]);
});

test("a bucket's keys stay behind when the reader may not manage backup destinations", async () => {
  await seedDestination(db, { id: "dst_s3", name: "bucket" });
  await withoutCapability(USER_1, "manage_backup_destinations");
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const s3 = out.destinations.find((d) => d.name === "bucket");
  assert.equal(s3?.accessKeyId, null);
  assert.equal(s3?.secretAccessKey, null);
  assert.equal(s3?.ageIdentity, undefined);
});

test("an app built from an uploaded archive names that archive in the export", async () => {
  const stored = await uploadArchive("prj_web", "the site");
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const web = out.apps.find((a) => a.id === "prj_web");
  assert.deepEqual(web?.upload, {
    filename: "site.tar.gz",
    size: 8,
    uploadedAt: stored.uploadedAt,
  });
});

test("an app with no archive says so rather than leaving the field out", async () => {
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(out.apps.find((a) => a.id === "prj_web")?.upload, null);
});

test("projects leave in the team's order, with their colour and each environment's kind and branch", async () => {
  const alpha = await as(USER_1, TEAM_A, () => createProject("Alpha"));
  const zeta = await as(USER_1, TEAM_A, () => createProject("Zeta", "#ff8800"));
  await as(USER_1, TEAM_A, () => reorderProjects([zeta.id, alpha.id]));
  await db
    .update(environmentsTable)
    .set({ gitBranch: "main" })
    .where(
      and(
        eq(environmentsTable.projectId, zeta.id),
        eq(environmentsTable.kind, "production"),
      ),
    );
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.deepEqual(
    out.projects.map((p) => [p.name, p.color]),
    [
      ["Zeta", "#ff8800"],
      ["Alpha", null],
    ],
  );
  assert.deepEqual(
    out.projects[0].environments.map((e) => [e.name, e.kind, e.gitBranch]),
    [
      ["Production", "production", "main"],
      ["Preview", "preview", ""],
      ["Development", "development", ""],
    ],
  );
});

test("a domain's routing rules leave in the export", async () => {
  await seedDomain({
    id: "dom_shop",
    name: "shop.example.com",
    primary: true,
    entrypoint: "websecure",
    certProvider: "letsencrypt",
    middlewares: ["ratelimit@file", "auth"],
    securityHeaders: false,
    corsOrigins: ["https://a.example.com", "https://b.example.com"],
    proxied: true,
  });
  await seedDomain({
    id: "dom_www",
    name: "www.shop.example.com",
    redirectTo: "shop.example.com",
    source: "redirect",
  });
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const domains = out.apps.find((a) => a.id === "prj_web")?.domains ?? [];
  const shop = domains.find((d) => d.host === "shop.example.com");
  assert.deepEqual(
    {
      entrypoint: shop?.entrypoint,
      middlewares: shop?.middlewares,
      corsOrigins: shop?.corsOrigins,
      securityHeaders: shop?.securityHeaders,
      proxied: shop?.proxied,
    },
    {
      entrypoint: "websecure",
      middlewares: ["ratelimit@file", "auth"],
      corsOrigins: ["https://a.example.com", "https://b.example.com"],
      securityHeaders: false,
      proxied: true,
    },
  );
  const www = domains.find((d) => d.host === "www.shop.example.com");
  assert.equal(www?.redirectTo, "shop.example.com");
  assert.equal(www?.securityHeaders, true);
  assert.deepEqual(www?.middlewares, []);
});

test("only a name Deplo made leaves as generated, never a real domain typed with the app", async () => {
  await db
    .insert(instanceSettings)
    .values({ generatedDomainZone: "apps.acme.com", updatedAt: T0 });
  const names = [
    "web-fox-cb007107.deplo.site",
    "web-fox.apps.acme.com",
    "shop.example.com",
  ];
  for (const [i, name] of names.entries())
    await seedDomain({ id: `dom_auto_${i}`, name, source: "auto" });
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const domains = out.apps.find((a) => a.id === "prj_web")?.domains ?? [];
  assert.deepEqual(
    names.map((n) => domains.find((d) => d.host === n)?.generated),
    [true, true, false],
  );
  await db.delete(instanceSettings);
});

test("a custom certificate leaves with its key only for an instance admin", async () => {
  await db
    .insert(membershipCapabilities)
    .values(
      ALL_CAPABILITIES.filter((c) => c !== "manage_team").map((capability) => ({
        membershipId: `mem_${INTRUDER}`,
        capability,
      })),
    )
    .onConflictDoNothing();
  await seedDomain({
    id: "dom_acme",
    name: "acme.example.com",
    certProvider: "custom",
  });
  await seedDomain({
    id: "dom_le",
    name: "le.example.com",
    certProvider: "letsencrypt",
  });
  await listed([{ certPem: ACME_CERT, keyPem: ACME_KEY }]);

  assert.deepEqual(await certificateOf(USER_1, "acme.example.com"), {
    certPem: ACME_CERT,
    keyPem: ACME_KEY,
  });
  assert.equal(await certificateOf(USER_1, "le.example.com"), undefined);
  assert.deepEqual(await certificateOf(INTRUDER, "acme.example.com"), {
    withheld: "admin",
  });
});

test("a custom certificate this Deplo does not have says so", async () => {
  await seedDomain({
    id: "dom_other",
    name: "other.example.com",
    certProvider: "custom",
  });
  await listed([{ certPem: ACME_CERT, keyPem: ACME_KEY }]);
  assert.deepEqual(await certificateOf(USER_1, "other.example.com"), {
    withheld: "missing",
  });
});

test("every cron job leaves with all its settings and variables, on apps and databases", async () => {
  await db
    .update(appsTable)
    .set({ cronEnabled: true })
    .where(eq(appsTable.id, "prj_web"));
  await db.insert(cronJobs).values([
    {
      ...CRON_ROW,
      id: "cron_app",
      targetKind: "app",
      appId: "prj_web",
      name: "cleanup",
    },
    {
      ...CRON_ROW,
      id: "cron_db",
      targetKind: "database",
      databaseId: "db_main",
      name: "vacuum",
    },
  ]);
  await db.insert(cronJobEnv).values({
    id: "cenv_1",
    jobId: "cron_db",
    key: "TOKEN",
    valueEnc: encryptSecret("s3cr3t"),
    createdAt: T0,
  });
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const web = out.apps.find((a) => a.id === "prj_web")!;
  const main = out.databases.find((d) => d.id === "db_main")!;
  assert.equal(web.cronEnabled, true);
  assert.equal(main.cronEnabled, false);
  assert.deepEqual(web.crons, [
    {
      name: "cleanup",
      description: "nightly",
      schedule: "0 3 * * *",
      timezone: "Europe/Rome",
      shell: "bash",
      command: "./cleanup.sh",
      service: null,
      enabled: false,
      timeoutSeconds: 600,
      maxAttempts: 3,
      overlap: "allow",
      keepRuns: 20,
      workdir: "/srv",
      user: "app",
      env: [],
    },
  ]);
  assert.equal(main.crons[0]?.name, "vacuum");
  assert.deepEqual(main.crons[0]?.env, [{ key: "TOKEN", value: "s3cr3t" }]);
});

test("an app's compose flags, rollback count and deploy hook leave in the export", async () => {
  await db
    .update(appsTable)
    .set({
      composeUpArgs: "--remove-orphans --wait",
      rollbackKeep: 7,
      deployHookEnabled: true,
      deployHookTokenEnc: encryptSecret("hook-token"),
    })
    .where(eq(appsTable.id, "prj_web"));
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  const web = out.apps.find((a) => a.id === "prj_web")!;
  assert.equal(web.composeUpArgs, "--remove-orphans --wait");
  assert.equal(web.rollbackKeep, 7);
  assert.deepEqual(web.deployHook, { enabled: true, used: true });
  assert.doesNotMatch(JSON.stringify(out), /hook-token/);
});

test("the team's git connections leave with their tokens", async () => {
  await seedGitConnection();
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.deepEqual(out.gitConnections, [
    {
      id: "gitc_acme",
      provider: "gitlab",
      label: "Acme GitLab",
      baseUrl: "https://gitlab.acme.com",
      allowPrivateEndpoint: false,
      username: "oauth2",
      token: "glpat-secret",
    },
  ]);
});

test("a git token stays behind when the reader may not manage git connections", async () => {
  await seedGitConnection();
  await withoutCapability(USER_1, "manage_git");
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(out.gitConnections?.[0]?.label, "Acme GitLab");
  assert.equal(out.gitConnections?.[0]?.token, null);
  assert.doesNotMatch(JSON.stringify(out), /glpat-secret/);
});

test("the team's registries leave with their passwords", async () => {
  await seedRegistry();
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.deepEqual(out.registries, [
    {
      name: "Acme images",
      type: "generic",
      registryUrl: "registry.acme.com",
      username: "ci",
      password: "reg-password",
    },
  ]);
});

test("a registry password stays behind when the reader may not manage registries", async () => {
  await seedRegistry();
  await withoutCapability(USER_1, "manage_registries");
  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.equal(out.registries?.[0]?.name, "Acme images");
  assert.equal(out.registries?.[0]?.password, null);
  assert.doesNotMatch(JSON.stringify(out), /reg-password/);
});

test("roles, each member's role and their per-folder and per-app access leave by email", async () => {
  await db.insert(foldersTable).values([
    {
      id: "fld_root",
      teamId: TEAM_A,
      name: "Clients",
      ownerUserId: USER_1,
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: "fld_ops",
      teamId: TEAM_A,
      name: "Ops",
      parentId: "fld_root",
      color: "#123456",
      ownerUserId: INTRUDER,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await db.insert(teamRoles).values({
    id: "role_deployers",
    teamId: TEAM_A,
    name: "Deployers",
    description: "Ship it",
    scoped: true,
    requireTwoFactor: true,
    createdAt: T0,
  });
  await db.insert(teamRoleCapabilities).values(
    ["view", "deploy_apps"].map((capability) => ({
      roleId: "role_deployers",
      capability,
    })),
  );
  await db
    .insert(teamRoleScopeFolders)
    .values({ roleId: "role_deployers", folderId: "fld_ops" });
  await db
    .update(memberships)
    .set({ roleId: "role_deployers", granular: true })
    .where(eq(memberships.id, `mem_${INTRUDER}`));
  await db.insert(folderGrants).values({
    folderId: "fld_ops",
    userId: INTRUDER,
    capability: "deploy_apps",
  });
  await db.insert(appGrants).values([
    { appId: "prj_web", userId: INTRUDER, capability: "configure_apps" },
    { appId: "prj_other", userId: INTRUDER, capability: "configure_apps" },
  ]);

  const out = await as(USER_1, TEAM_A, () => exportTeamForMigration());
  assert.deepEqual(
    out.folders.find((f) => f.id === "fld_ops"),
    {
      id: "fld_ops",
      name: "Ops",
      parentId: "fld_root",
      color: "#123456",
      ownerEmail: `${INTRUDER}@example.io`,
    },
  );
  const role = out.access!.roles.find((r) => r.id === "role_deployers");
  assert.deepEqual(role, {
    id: "role_deployers",
    name: "Deployers",
    description: "Ship it",
    builtinKey: null,
    capabilities: ["view", "deploy_apps"],
    scoped: true,
    requireTwoFactor: true,
    scope: {
      projectIds: [],
      environmentIds: [],
      folderIds: ["fld_ops"],
      appIds: [],
    },
  });
  const who = out.access!.members.find(
    (m) => m.email === `${INTRUDER}@example.io`,
  )!;
  assert.equal(who.roleId, "role_deployers");
  assert.equal(who.granular, true);
  assert.deepEqual(
    who.grants.map((g) => [g.kind, g.nodeId, g.capabilities]),
    [
      ["folder", "fld_ops", ["deploy_apps"]],
      ["app", "prj_web", ["configure_apps"]],
    ],
  );
});

test("a reader who cannot manage members hands over no one's access", async () => {
  await db.insert(membershipCapabilities).values({
    membershipId: `mem_${USER_NO_REVEAL}`,
    capability: "reveal_secrets",
  });
  const out = await as(USER_NO_REVEAL, TEAM_A, () => exportTeamForMigration());
  assert.equal(out.access, null);
});
