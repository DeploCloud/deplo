import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import {
  listAllAppEnv,
  listEnvManageableApps,
  listEnv,
  upsertEnv,
  renameEnv,
  addEnv,
  setEnvNote,
} from "./index";
import { NOTE_MAX, parseEnvFile } from "../../env-file";

const pasteEnv = (appId: string, blob: string) =>
  addEnv(appId, parseEnvFile(blob));

let db: TestDb;
let pg: PGlite;

const T0 = "2026-01-01T00:00:00.000Z";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db);
  await seedServer(db);
  await seedApp(db, { id: "app_web", slug: "web", teamId: TEAM_A });
  await seedApp(db, { id: "app_bare", slug: "bare", teamId: TEAM_A });
  await db
    .update(appsTable)
    .set({ logo: "https://cdn.example/logo.png" })
    .where(eq(appsTable.id, "app_web"));
  await db.insert(domainsTable).values([
    {
      id: "dom_1",
      appId: "app_web",
      name: "shop.example.com",
      status: "active",
      isPrimary: true,
      ssl: true,
      createdAt: T0,
    },
    {
      id: "dom_2",
      appId: "app_web",
      name: "old.example.com",
      status: "active",
      isPrimary: false,
      ssl: true,
      createdAt: T0,
    },
  ]);
});

test("listAllAppEnv carries each app's logo and PRIMARY domain", async () => {
  const groups = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    listAllAppEnv(),
  );
  const byId = new Map(groups.map((g) => [g.app.id, g.app]));

  const web = byId.get("app_web");
  assert.equal(web?.logo, "https://cdn.example/logo.png");
  assert.equal(web?.primaryDomain, "shop.example.com");

  const bare = byId.get("app_bare");
  assert.equal(bare?.logo, null);
  assert.equal(bare?.primaryDomain, null);
});

test("listEnvManageableApps names the team's apps for the wizard picker", async () => {
  const apps = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    listEnvManageableApps(),
  );
  assert.deepEqual(
    apps.map((a) => a.slug),
    ["bare", "web"],
  );
  const web = apps.find((a) => a.id === "app_web");
  assert.equal(web?.logo, "https://cdn.example/logo.png");
  assert.equal(web?.primaryDomain, "shop.example.com");
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("renameEnv moves the key in place, preserving value, type and identity", async () => {
  await asUser1(() =>
    upsertEnv({
      appId: "app_web",
      key: "OLD_NAME",
      value: "keepme",
      type: "plain",
    }),
  );
  const before = (await asUser1(() => listEnv("app_web"))).find(
    (e) => e.key === "OLD_NAME",
  )!;

  await asUser1(() => renameEnv(before.id, "new_name"));

  const after = await asUser1(() => listEnv("app_web"));
  assert.equal(
    after.some((e) => e.key === "OLD_NAME"),
    false,
  );
  const renamed = after.find((e) => e.key === "new_name")!;
  assert.equal(renamed.id, before.id);
  assert.equal(renamed.value, "keepme");
  assert.equal(renamed.type, "plain");
  assert.equal(after.length, 1);
});

test("renameEnv refuses to collide with an existing key on the same app", async () => {
  await asUser1(() =>
    upsertEnv({ appId: "app_web", key: "ALPHA", value: "a", type: "plain" }),
  );
  await asUser1(() =>
    upsertEnv({ appId: "app_web", key: "BETA", value: "b", type: "plain" }),
  );
  const beta = (await asUser1(() => listEnv("app_web"))).find(
    (e) => e.key === "BETA",
  )!;

  await assert.rejects(
    () => asUser1(() => renameEnv(beta.id, "ALPHA")),
    /already exists/,
  );
  const rows = await asUser1(() => listEnv("app_web"));
  assert.deepEqual(rows.map((e) => e.key).sort(), ["ALPHA", "BETA"]);
});

test("renameEnv rejects a malformed key", async () => {
  await asUser1(() =>
    upsertEnv({ appId: "app_web", key: "GOOD", value: "v", type: "plain" }),
  );
  const good = (await asUser1(() => listEnv("app_web"))).find(
    (e) => e.key === "GOOD",
  )!;
  await assert.rejects(
    () => asUser1(() => renameEnv(good.id, "1BAD KEY")),
    /Invalid variable name/,
  );
});

test("renaming to the same key is a harmless no-op", async () => {
  await asUser1(() =>
    upsertEnv({ appId: "app_web", key: "SAME", value: "v", type: "plain" }),
  );
  const v = (await asUser1(() => listEnv("app_web"))).find(
    (e) => e.key === "SAME",
  )!;
  await asUser1(() => renameEnv(v.id, "SAME"));
  const rows = await asUser1(() => listEnv("app_web"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, "SAME");
});

test("a pasted .env keeps an inline comment out of the value", async () => {
  const r = await asUser1(() =>
    pasteEnv(
      "app_web",
      "# heading\nAPI_URL=https://acme.com # public\nPASS='a #b'",
    ),
  );
  assert.equal(r.added, 2);
  const rows = await asUser1(() => listEnv("app_web"));
  assert.deepEqual(
    rows.map((e) => [e.key, e.value]),
    [
      ["API_URL", "https://acme.com"],
      ["PASS", "a #b"],
    ],
  );
});

test("addEnv stores typed values as they are, hash and quotes included", async () => {
  const r = await asUser1(() =>
    addEnv("app_web", [
      { key: "PASS", value: "abc #1" },
      { key: "QUOTED", value: '"kept"' },
      { key: "1BAD", value: "x" },
    ]),
  );
  assert.equal(r.added, 2);
  const rows = await asUser1(() => listEnv("app_web"));
  assert.deepEqual(
    rows.map((e) => [e.key, e.value]),
    [
      ["PASS", "abc #1"],
      ["QUOTED", '"kept"'],
    ],
  );
});

test("addEnv writes every entry or none of them", async () => {
  await assert.rejects(
    asUser1(() =>
      addEnv("app_web", [
        { key: "FIRST", value: "1" },
        { key: "SECOND", value: "2", note: "x".repeat(NOTE_MAX + 1) },
      ]),
    ),
  );
  assert.deepEqual(await asUser1(() => listEnv("app_web")), []);
});

test("a note travels with the variable and a line without one keeps it", async () => {
  await asUser1(() =>
    upsertEnv({
      appId: "app_web",
      key: "API_URL",
      value: "a",
      type: "plain",
      note: "Public base URL",
    }),
  );
  await asUser1(() => addEnv("app_web", [{ key: "API_URL", value: "b" }]));
  let [row] = await asUser1(() => listEnv("app_web"));
  assert.deepEqual([row.value, row.note], ["b", "Public base URL"]);
  await asUser1(() =>
    pasteEnv("app_web", "# Where the API lives\nAPI_URL=c\nOTHER=1 # second"),
  );
  const rows = await asUser1(() => listEnv("app_web"));
  assert.deepEqual(
    rows.map((e) => [e.key, e.note]),
    [
      ["API_URL", "Where the API lives"],
      ["OTHER", "second"],
    ],
  );
  [row] = rows;
  await assert.rejects(
    () => asUser1(() => setEnvNote(row.id, "x".repeat(1001))),
    /at most 1000/,
  );
});

test("a secret's note changes without touching its value, author or pending changes", async () => {
  await asUser1(() =>
    upsertEnv({
      appId: "app_web",
      key: "TOKEN",
      value: "s3cret",
      type: "secret",
    }),
  );
  await db
    .update(appsTable)
    .set({ pendingChangesAt: null })
    .where(eq(appsTable.id, "app_web"));
  const [before] = await asUser1(() => listEnv("app_web"));
  await asUser1(() => setEnvNote(before.id, "Issued by the payment provider"));
  const [after] = await asUser1(() => listEnv("app_web"));
  assert.equal(after.note, "Issued by the payment provider");
  assert.equal(after.updatedAt, before.updatedAt);
  assert.equal(after.type, "secret");
  const [app] = await db
    .select({ pending: appsTable.pendingChangesAt })
    .from(appsTable)
    .where(eq(appsTable.id, "app_web"));
  assert.equal(app.pending, null);
  await asUser1(() => setEnvNote(before.id, ""));
  const [cleared] = await asUser1(() => listEnv("app_web"));
  assert.equal(cleared.note, null);
});

test("a draft marked secret is stored as one, and a name already secret is skipped either way", async () => {
  const first = await asUser1(() =>
    addEnv("app_web", [
      { key: "RESEND_API_KEY", value: "re_1", secret: true },
      { key: "MAIL_FROM", value: "shop@acme.com" },
    ]),
  );
  assert.deepEqual([first.added, first.skippedSecrets], [2, 0]);
  const again = await asUser1(() =>
    addEnv("app_web", [
      { key: "RESEND_API_KEY", value: "re_2", secret: true },
      { key: "RESEND_API_KEY", value: "plain now" },
    ]),
  );
  assert.deepEqual([again.added, again.skippedSecrets], [0, 2]);
  const rows = await asUser1(() => listEnv("app_web"));
  const byKey = new Map(rows.map((r) => [r.key, r.type]));
  assert.equal(byKey.get("RESEND_API_KEY"), "secret");
  assert.equal(byKey.get("MAIL_FROM"), "plain");
});
