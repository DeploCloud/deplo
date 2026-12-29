import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { TRUNCATE_INFRA } from "../infra-test-helpers";
import { activityText, localizeActivityText } from "../../i18n/activity-text";
import { listActivity, localizeActivity, recordActivity } from "./index";
import { decodeActivityParams, encodeActivityParams } from "./params";
import { notifyText } from "../../notify/text";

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
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("a keyed entry keeps English as written and reads in the reader's language", async () => {
  await recordActivity(
    "instance",
    activityText("instance.dropped", { count: 2 }),
    "Deplo",
    null,
    TEAM_A,
  );
  const [row] = await asUser1(() => listActivity(5));
  assert.equal(
    row.message,
    "2 activity entries could not be recorded on this instance",
  );
  assert.equal(row.messageKey, "instance.dropped");
  assert.deepEqual(row.params, { count: 2 });
  assert.equal(
    localizeActivity(row, "it").message,
    "2 voci di attività non sono state registrate su questa istanza",
  );
  assert.equal(localizeActivity(row, "en").message, row.message);
});

test("entries lost while the database was away are counted once", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  // Of the whole process: a test file run before this one may have lost some.
  Object.assign(globalThis, { [Symbol.for("deplo.activity.dropped")]: 0 });
  const record = (text: string) =>
    recordActivity("app", text, "Ada", null, TEAM_A);
  await pg.exec("alter table activities rename to activities_away");
  await Promise.all([record("lost"), record("lost too")]);
  await pg.exec("alter table activities_away rename to activities");
  await Promise.all([record("a"), record("b"), record("c")]);
  await record("d");
  const rows = await asUser1(() => listActivity(20));
  assert.deepEqual(
    rows
      .filter((r) => r.messageKey === "instance.dropped")
      .map((r) => r.params),
    [{ count: 2 }],
  );
});

test("a sentence with no key, or a key this release dropped, stays as written", async () => {
  await recordActivity("app", "Updated published ports", "Ada", null, TEAM_A);
  const [row] = await asUser1(() => listActivity(5));
  assert.equal(localizeActivity(row, "de").message, "Updated published ports");
  const gone = { ...row, messageKey: "apps.noSuchKey" };
  assert.equal(localizeActivity(gone, "de").message, "Updated published ports");
});

test("params round-trip, a quoted error with its own params included", () => {
  const at = new Date("2026-12-09T10:00:00.000Z");
  const params = {
    app: "web",
    count: 3,
    at,
    why: { error: "apps.notFound", params: { name: "web", n: 2 } },
  };
  const rows = encodeActivityParams(params);
  assert.deepEqual(rows.map((r) => `${r.name}:${r.kind}`).sort(), [
    "app:s",
    "at:d",
    "count:n",
    "why.n:n",
    "why.name:s",
    "why:e",
  ]);
  assert.deepEqual(decodeActivityParams(rows), params);
});

test("the link lands on the App's name, even when the name is also a word of the sentence", () => {
  const en = localizeActivityText("en", "apps.created", { app: "Created" });
  assert.deepEqual(en, { message: "Created app Created", mentionAt: 12 });
  const it = localizeActivityText("it", "apps.created", { app: "web" });
  assert.deepEqual(it, { message: "Creata l'App web", mentionAt: 13 });
});

test("an entry names the extension that acted, beside the person (ADR-0053 §5)", async () => {
  const extension = {
    slug: "uptime",
    installationId: "ext_uptime",
    capability: "control_apps" as const,
    scope: null,
  };
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A, extension }, () =>
    recordActivity("app", "Restarted web", "Ada", null, TEAM_A),
  );
  await asUser1(() =>
    recordActivity("app", "Restarted api", "Ada", null, TEAM_A),
  );
  const rows = await asUser1(() => listActivity(5));
  const by = Object.fromEntries(rows.map((r) => [r.message, r]));
  assert.equal(by["Restarted web"].actor, "Ada");
  assert.equal(by["Restarted web"].actorExtension, "uptime");
  assert.equal(by["Restarted api"].actorExtension, null);
  assert.equal(
    notifyText("it", "activity.byVia", { name: "Ada", extension: "uptime" }),
    "Eseguito da Ada tramite uptime.",
  );
});
