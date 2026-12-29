import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { currentIdentity, runWithIdentity } from "../auth/request-context";
import { membershipCapabilities } from "../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { users } from "../db/schema/control-plane/identity";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  STORAGE_DROP,
  STORAGE_SCHEMA,
  execute,
  executeOwn,
  isSuperficial,
  judge,
  judgeClick,
  judgeOrphanStorageDrop,
  judgeStorageDrop,
  judgeStorageSchema,
} from "./judge";
import { ExtensionForbidden, ExtensionRefused } from "./judge/refusal";
import { openRun } from "./judge/run";

const VIEWER = "user_viewer";
const INSTALL = "ext_uptime";

const manifest = {
  slug: "uptime",
  version: "1.0.0",
  permissions: [
    "apps.read",
    "apps.deploy",
    "servers.manage",
    "net.fetch: hooks.slack.com",
  ],
  actions: {
    redeploy: "deploy_apps",
    invoice: "ext.uptime.invoice",
    members: "manage_members",
  },
};

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
    ],
  });
  await db.insert(extensionInstallations).values({
    id: INSTALL,
    slug: "uptime",
    version: "1.0.0",
    manifest,
    installedAt: "2026-01-01T00:00:00.000Z",
  });
});

const alone = () =>
  openRun({
    installationId: INSTALL,
    trigger: "cron",
    teamId: null,
    mainAction: "uptime.check",
  });
const click = (userId: string, fn: string) =>
  openRun({
    installationId: INSTALL,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: fn,
    userId,
  });
const decisions = () =>
  db.select().from(extensionDecisions).orderBy(extensionDecisions.seq);
const forbidden = (err: unknown) => err instanceof ExtensionForbidden;

test("a declared action is allowed, logged, and runs under a one-capability badge", async () => {
  const run = await alone();
  const d = await judge(run, {
    action: "apps.deploy",
    teamId: TEAM_A,
    target: "prj_1",
  });
  const badge = execute(d, () => currentIdentity()?.extension);
  assert.equal(badge?.capability, "deploy_apps");
  assert.equal(badge?.slug, "uptime");
  const [row] = await decisions();
  assert.equal(row.decision, "allow");
  assert.equal(row.reason, null);
  assert.equal(row.capability, "deploy_apps");
  assert.equal(row.target, "prj_1");
  assert.equal(row.superficial, false);
});

test("an allowed read is superficial; a refused one and a write are not", async () => {
  const run = await alone();
  await judge(run, { action: "apps.read", teamId: TEAM_A });
  await assert.rejects(judge(run, { action: "apps.read", teamId: null }));
  await judge(run, { action: "apps.deploy", teamId: TEAM_A });
  assert.deepEqual(
    (await decisions()).map((r) => r.superficial),
    [true, false, false],
  );
});

test("superficial: what changes nothing in Deplo and sends nothing out", () => {
  for (const a of [
    "apps.list",
    "logs.read",
    "storage.insert",
    "storage.read",
    "ui.toast",
    "ui.slot: app.sidebar",
    "cron",
    "webhook",
    "events.subscribe: deployment.failed",
    "users.read",
    "ip.pool.read",
    "ip.subnets.read",
    "ip.history",
    "instance.teams.read",
    "servers.capacity",
    "usage.read",
    "templates.read",
  ])
    assert.equal(isSuperficial(a), true, a);
  for (const a of [
    "apps.deploy",
    "net.fetch",
    "settings.read",
    "monitoring.manage",
    "storage.schema",
    "storage.drop",
    "settings.write",
    "teams.suspend",
    "abuse.search",
    "users.export",
    "hosting.settings.write",
  ])
    assert.equal(isSuperficial(a), false, a);
  assert.equal(isSuperficial("hosting.settings.write", "read"), true);
  assert.equal(isSuperficial("hosting.settings.write", "write"), false);
  assert.equal(isSuperficial("destinations.approve", "list"), true);
  assert.equal(isSuperficial("destinations.approve", "approve"), false);
  // Only an instance action says what it does in `op`.
  assert.equal(isSuperficial("net.fetch", "read"), false);
});

test("a decision is spent once", async () => {
  const d = await judge(await alone(), { action: "apps.read", teamId: TEAM_A });
  execute(d, () => null);
  assert.throws(() => execute(d, () => null), forbidden);
});

test("an undeclared or unknown action gets the same FORBIDDEN, and its reason is logged", async () => {
  const run = await alone();
  for (const action of [
    "apps.delete",
    "no.such.action",
    "net.fetch: evil.example",
  ])
    await assert.rejects(judge(run, { action, teamId: TEAM_A }), forbidden);
  const rows = await decisions();
  assert.deepEqual(
    rows.map((r) => [r.decision, r.reason]),
    Array(3).fill(["deny", "not declared in the manifest"]),
  );
});

test("an extension-only permission passes without a team, but gives no badge", async () => {
  const d = await judge(await alone(), {
    action: "net.fetch: hooks.slack.com",
    teamId: null,
  });
  assert.throws(() => execute(d, () => null), /no Deplo action/);
});

test("a fetch passes only to the exact host the manifest declares", async () => {
  const run = await alone();
  const d = await judge(run, {
    action: "net.fetch",
    teamId: null,
    target: "https://hooks.slack.com/services/T0/B0",
  });
  assert.equal(
    executeOwn(d, (slug) => slug),
    "uptime",
  );
  for (const target of [
    "https://evil.example/",
    "https://api.hooks.slack.com/",
    "https://hooks.slack.com.evil.example/",
    "https://hooks.slack.com:8443/",
    "not a url",
    undefined,
  ])
    await assert.rejects(
      judge(run, { action: "net.fetch", teamId: null, target }),
      forbidden,
      String(target),
    );
  assert.deepEqual(
    (await decisions()).map((r) => [r.action, r.decision, r.reason]),
    [
      ["net.fetch", "allow", null],
      ...Array(6).fill(["net.fetch", "deny", "not declared in the manifest"]),
    ],
  );
});

test("instance actions and team actions without a team are refused", async () => {
  const run = await alone();
  await assert.rejects(
    judge(run, { action: "servers.manage", teamId: TEAM_A }),
    forbidden,
  );
  await assert.rejects(
    judge(run, { action: "apps.read", teamId: null }),
    (e) => e instanceof ExtensionRefused && e.code === "BAD_INPUT",
  );
  assert.deepEqual(
    (await decisions()).map((r) => r.reason),
    [
      "instance actions wait for instance permissions",
      "a Deplo action needs a team",
    ],
  );
});

test("a removed installation is refused", async () => {
  const run = await alone();
  await db
    .update(extensionInstallations)
    .set({ status: "removed", removedAt: "2026-01-02T00:00:00.000Z" })
    .where(eq(extensionInstallations.id, INSTALL));
  await assert.rejects(
    judge(run, { action: "apps.read", teamId: TEAM_A }),
    forbidden,
  );
});

test("a click passes only while the person holds the function's permission", async () => {
  const owner = await click(USER_1, "redeploy");
  const d = await judge(owner, { action: "apps.deploy", teamId: TEAM_A });
  assert.equal(
    execute(d, () => currentIdentity()?.userId),
    USER_1,
    "the badge carries the person",
  );
  await assert.rejects(
    judge(await click(VIEWER, "redeploy"), {
      action: "apps.deploy",
      teamId: TEAM_A,
    }),
    forbidden,
  );
  await db
    .delete(membershipCapabilities)
    .where(eq(membershipCapabilities.membershipId, `mem_${USER_1}`));
  await assert.rejects(
    judge(owner, { action: "apps.read", teamId: TEAM_A }),
    forbidden,
  );
  assert.deepEqual(
    (await decisions()).map((r) => [r.userPermission, r.reason]),
    [
      ["deploy_apps", null],
      ["deploy_apps", "the person lacks the function's permission"],
      ["deploy_apps", "the person lacks the function's permission"],
    ],
  );
});

test("a person suspended while their click runs stops it at the next call", async () => {
  const run = await click(USER_1, "redeploy");
  await judge(run, { action: "net.fetch: hooks.slack.com", teamId: TEAM_A });
  await db.update(users).set({ suspended: true }).where(eq(users.id, USER_1));
  await assert.rejects(
    judge(run, { action: "net.fetch: hooks.slack.com", teamId: TEAM_A }),
    forbidden,
  );
  assert.deepEqual(
    (await decisions()).map((r) => r.reason),
    [null, "the person's account is not active"],
  );
});

test("a click reads the person's own role, not the badge it runs under", async () => {
  const run = await click(VIEWER, "redeploy");
  await assert.rejects(
    runWithIdentity(
      {
        userId: VIEWER,
        teamId: TEAM_A,
        extension: {
          slug: "uptime",
          installationId: INSTALL,
          capability: "deploy_apps",
          scope: null,
        },
      },
      () => judge(run, { action: "apps.deploy", teamId: TEAM_A }),
    ),
    forbidden,
  );
});

test("undeclared extension permissions, never-granted ones and unknown functions are refused on a click", async () => {
  for (const fn of ["invoice", "members", "ghost"])
    await assert.rejects(
      judge(await click(USER_1, fn), { action: "apps.read", teamId: TEAM_A }),
      forbidden,
    );
  assert.deepEqual(
    (await decisions()).map((r) => r.reason),
    [
      "the function's permission is not declared",
      "the function's permission is never granted",
      "the function is not in the manifest",
    ],
  );
});

test("an install's DDL is its own run, logged, and runs on the extension's slug", async () => {
  const d = await judgeStorageSchema(INSTALL, "ext_uptime", async () => null);
  assert.equal(
    executeOwn(d, (slug) => slug),
    "uptime",
  );
  const [row] = await decisions();
  assert.deepEqual(
    [row.action, row.decision, row.teamId, row.capability, row.target],
    [STORAGE_SCHEMA, "allow", null, null, "ext_uptime"],
  );
  const [run] = await db.select().from(extensionRuns);
  assert.deepEqual(
    [run.trigger, run.mainAction, run.teamId, run.triggeredByUser],
    ["install", "install", null, null],
  );
});

test("a DDL that is not additive is refused and logged; a worker never gets one", async () => {
  await assert.rejects(
    judgeStorageSchema(INSTALL, "ext_uptime", async () => ({
      code: "CONFLICT",
      reason: 'kept data would change: table "t" is dropped',
      message: "no",
    })),
    (e) => e instanceof ExtensionRefused && e.code === "CONFLICT",
  );
  await assert.rejects(
    judge(await alone(), { action: STORAGE_SCHEMA, teamId: null }),
    forbidden,
  );
  assert.deepEqual(
    (await decisions()).map((r) => [r.decision, r.reason]),
    [
      ["deny", 'kept data would change: table "t" is dropped'],
      ["deny", "only Deplo does this, for an admin"],
    ],
  );
});

test("a removed installation lets only Deplo drop its data through", async () => {
  await db
    .update(extensionInstallations)
    .set({ status: "removed", removedAt: "2026-01-02T00:00:00.000Z" })
    .where(eq(extensionInstallations.id, INSTALL));
  const d = await judgeStorageDrop(INSTALL, "ext_uptime");
  assert.equal(
    executeOwn(d, (slug) => slug),
    "uptime",
  );
  await assert.rejects(
    judgeStorageSchema(INSTALL, "ext_uptime", async () => null),
    forbidden,
  );
  await assert.rejects(
    judge(await alone(), { action: STORAGE_DROP, teamId: null }),
    forbidden,
  );
  await assert.rejects(
    judge(await alone(), { action: "apps.read", teamId: TEAM_A }),
    forbidden,
  );
  assert.deepEqual(
    (await decisions()).map((r) => [r.action, r.decision, r.reason]),
    [
      [STORAGE_DROP, "allow", null],
      [STORAGE_SCHEMA, "deny", "the installation is not active"],
      [STORAGE_DROP, "deny", "only Deplo does this, for an admin"],
      ["apps.read", "deny", "the installation is not active"],
    ],
  );
});

test("a run with no installation drops data for an instance admin, and nothing else", async () => {
  const as = <T>(userId: string, fn: () => Promise<T>) =>
    runWithIdentity({ userId, teamId: TEAM_A }, fn);
  const d = await as(USER_1, () => judgeOrphanStorageDrop("gone", "ext_gone"));
  assert.equal(
    executeOwn(d, (slug) => slug),
    "gone",
  );
  await assert.rejects(
    as(VIEWER, () => judgeOrphanStorageDrop("gone", "ext_gone")),
    forbidden,
  );
  const orphan = () =>
    openRun({
      installationId: null,
      trigger: "install",
      teamId: null,
      mainAction: "uninstall",
    });
  for (const action of [STORAGE_DROP, STORAGE_SCHEMA, "apps.read"])
    await assert.rejects(
      as(USER_1, async () =>
        judge(await orphan(), { action, teamId: null, target: "ext_gone" }),
      ),
      forbidden,
    );
  await assert.rejects(
    openRun({
      installationId: null,
      trigger: "cron",
      teamId: null,
      mainAction: "uninstall",
    }),
    /Only Deplo runs with no installation/,
  );
  const why =
    "a run with no installation only drops data for an instance admin";
  assert.deepEqual(
    (await decisions()).map((r) => [r.action, r.decision, r.reason]),
    [
      [STORAGE_DROP, "allow", null],
      [STORAGE_DROP, "deny", why],
      [STORAGE_DROP, "deny", why],
      [STORAGE_SCHEMA, "deny", why],
      ["apps.read", "deny", why],
    ],
  );
});

test("no log row, no decision", async () => {
  const ghost = {
    id: "extrun_missing",
    installationId: INSTALL,
    teamId: null,
    userId: null,
    fn: null,
  };
  await assert.rejects(
    judge(ghost, { action: "apps.read", teamId: TEAM_A }),
    (err) => !(err instanceof ExtensionForbidden),
  );
  assert.equal((await decisions()).length, 0);
});

test("only a click runs for a person", async () => {
  await assert.rejects(
    openRun({
      installationId: INSTALL,
      trigger: "ui",
      teamId: TEAM_A,
      mainAction: "redeploy",
    }),
    /Only a click/,
  );
  await assert.rejects(
    openRun({
      installationId: INSTALL,
      trigger: "cron",
      teamId: null,
      mainAction: "uptime.check",
      userId: USER_1,
    }),
    /Only a click/,
  );
});

test("a standard Deplo refuses an instance action", async () => {
  await db
    .update(extensionInstallations)
    .set({
      manifest: {
        ...manifest,
        profile: "hosting",
        permissions: ["teams.suspend"],
      },
      origin: "profile",
      signedBy: "production",
    })
    .where(eq(extensionInstallations.id, INSTALL));
  await assert.rejects(
    judge(await alone(), { action: "teams.suspend", teamId: TEAM_A }),
    forbidden,
  );
  const [row] = await decisions();
  assert.deepEqual(
    [row.decision, row.reason],
    ["deny", "the extension is not for this Deplo's profile"],
  );
});

test("a click without a team refuses a function of reach team", async () => {
  await db
    .update(extensionInstallations)
    .set({
      manifest: {
        ...manifest,
        user_permissions: [
          { name: "ext.uptime.invoice", label: "Invoice", reach: "team" },
        ],
        actions: { ...manifest.actions, look: "view" },
      },
    })
    .where(eq(extensionInstallations.id, INSTALL));
  // USER_1 may click each of them in the team.
  for (const fn of ["redeploy", "invoice", "look"]) {
    const run = await openRun({
      installationId: INSTALL,
      trigger: "ui",
      teamId: null,
      mainAction: fn,
      userId: USER_1,
    });
    await assert.rejects(judgeClick(run), forbidden, fn);
  }
  assert.deepEqual(
    (await decisions()).map((d) => [d.decision, d.reason, d.teamId]),
    Array(3).fill(["deny", "the function needs a team", null]),
  );
});
