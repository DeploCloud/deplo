import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../../db/client";
import { runWithIdentity } from "../../../auth/request-context";
import { activities } from "../../../db/schema/control-plane/activity";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../../../db/schema/control-plane/extensions";
import { users } from "../../../db/schema/control-plane/identity";
import { UserError } from "../../../i18n/user-error";
import { packDepx } from "../../../extensions/depx-test-helpers";
import {
  asAdmin,
  install,
  seedInstance,
} from "../../../extensions/host/host-test-helpers";
import {
  installExtension,
  listExtensions,
  stageExtensionPackage,
  uninstallExtension,
} from "../packages";
import { runStorageCall } from "./calls";
import {
  deleteRemovedExtensionData,
  listRemovedExtensionData,
} from "./removed";
import { liveDbSchema, storageChanges } from "./schema";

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
  await seedInstance(db);
});

const SLUG = "notes-app";
const SCHEMA = "ext_notes_app";

// Reserved words as names, and every column type with a default.
const V1 = {
  tables: {
    user: {
      columns: {
        id: { type: "text" },
        order: { type: "integer", default: 0 },
        select: { type: "text", nullable: true, default: "it's" },
        on: { type: "boolean", default: false },
        score: { type: "real", default: 0.5 },
        big: { type: "bigint", default: -5 },
        at: { type: "timestamptz", default: "now" },
        since: { type: "timestamptz", default: "2024-01-01T10:00:00+02:00" },
      },
      primaryKey: ["id"],
      indexes: [["order", "at"]],
    },
  },
};

const notes = (schema: object | null, over: Record<string, unknown> = {}) =>
  packDepx(
    { slug: SLUG, name: "Notes", permissions: ["storage.read"], ...over },
    undefined,
    schema ? { "db/schema.json": JSON.stringify(schema) } : {},
  );

const stage = (zip: Uint8Array) => asAdmin(() => stageExtensionPackage(zip));
const uninstall = (id: string) => asAdmin(() => uninstallExtension(id));
const call = (c: Parameters<typeof runStorageCall>[1], input: object) =>
  runStorageCall(SLUG, c, input as Record<string, unknown>);

test("an install creates ext_<slug> with kv and every declared table, names quoted", async () => {
  await install(notes(V1));
  const live = await liveDbSchema(getDb(), SCHEMA);
  const user = V1.tables.user;
  assert.deepEqual(live, {
    tables: {
      user: {
        ...user,
        columns: {
          ...user.columns,
          since: { type: "timestamptz", default: "2024-01-01T08:00:00.000Z" },
        },
      },
    },
  });
  // Read back, the same declaration adds nothing and changes nothing.
  assert.deepEqual(await storageChanges(getDb(), SCHEMA, V1 as never), []);
  const kv = await pg.query<{ c: string }>(
    `select column_name as c from information_schema.columns where table_schema = $1 and table_name = 'kv' order by ordinal_position`,
    [SCHEMA],
  );
  assert.deepEqual(
    kv.rows.map((r) => r.c),
    ["key", "value", "updated_at"],
  );
  await call("storage.insert", { table: "user", rows: [{ id: "a" }] });
  const [row] = (await call("storage.select", {
    table: "user",
    columns: ["order", "select", "on", "score", "big", "since"],
  })) as Record<string, unknown>[];
  assert.deepEqual(
    { ...row, since: new Date(row.since as string).toISOString() },
    {
      order: 0,
      select: "it's",
      on: false,
      score: 0.5,
      big: -5,
      since: "2024-01-01T08:00:00.000Z",
    },
  );
});

test("a table may be called constructor", async () => {
  await pg.exec(
    `create schema ${SCHEMA}; create table ${SCHEMA}.constructor (id text primary key);`,
  );
  assert.deepEqual(
    Object.entries((await liveDbSchema(getDb(), SCHEMA))!.tables),
    [
      [
        "constructor",
        { columns: { id: { type: "text" } }, primaryKey: ["id"] },
      ],
    ],
  );
});

test("the DDL is a decision of the Judge, logged before it runs: no row, no schema", async () => {
  await install(notes(V1));
  const rows = await db.select().from(extensionDecisions);
  assert.deepEqual(
    rows.map((r) => [r.action, r.decision, r.target]),
    [["storage.schema", "allow", SCHEMA]],
  );
  await truncateAll(pg);
  await seedInstance(db);
  await pg.exec(`
    create function refuse() returns trigger language plpgsql as $$ begin raise exception 'log down'; end $$;
    create trigger refuse before insert on extension_decisions for each row execute function refuse();`);
  try {
    await assert.rejects(
      install(notes(V1)),
      /insert into "extension_decisions"/,
    );
    assert.equal(await liveDbSchema(getDb(), SCHEMA), null);
  } finally {
    await pg.exec(
      `drop trigger refuse on extension_decisions; drop function refuse();`,
    );
  }
});

test("a package with no storage permission and no db/schema.json gets no schema", async () => {
  await install(notes(null, { permissions: [] }));
  assert.equal(await liveDbSchema(getDb(), SCHEMA), null);
});

test("uninstall keeps the data, and the same slug installed again finds it with what it adds or relaxes", async () => {
  const first = await install(notes(V1));
  await call("storage.write", { key: "seen", value: { n: 1 } });
  await call("storage.insert", { table: "user", rows: [{ id: "a" }] });
  await uninstall(first);
  assert.ok(await liveDbSchema(getDb(), SCHEMA));

  const listed = await asAdmin(() => listRemovedExtensionData());
  assert.deepEqual(
    listed.map((d) => [d.slug, d.name]),
    [[SLUG, "Notes"]],
  );
  assert.ok(listed[0].bytes > 0 && listed[0].removedAt);

  const v2 = structuredClone(V1) as typeof V1 & {
    tables: Record<string, object>;
  };
  Object.assign(v2.tables.user.columns, {
    tag: { type: "text", nullable: true },
    // A column that becomes optional keeps its data and drops its NOT NULL.
    order: { type: "integer", default: 0, nullable: true },
  });
  v2.tables.user.indexes.push(["tag"]);
  v2.tables.log = {
    columns: { n: { type: "integer" } },
    primaryKey: ["n"],
  };
  await install(notes(v2, { version: "1.1.0" }));
  assert.deepEqual(await call("storage.read", { key: "seen" }), { n: 1 });
  assert.deepEqual(
    await call("storage.select", { table: "user", columns: ["id", "tag"] }),
    [{ id: "a", tag: null }],
  );
  const live = (await liveDbSchema(getDb(), SCHEMA))!;
  assert.deepEqual(live.tables.user.indexes, [["order", "at"], ["tag"]]);
  assert.equal(live.tables.user.columns.order.nullable, true);
  await call("storage.insert", {
    table: "user",
    rows: [{ id: "b", order: null }],
  });
  assert.ok(live.tables.log);
  assert.deepEqual(await asAdmin(() => listRemovedExtensionData()), []);
});

test("a version that would drop or change kept data is refused at upload and at install", async () => {
  const changed = structuredClone(V1);
  (changed.tables.user.columns.order as { type: string }).type = "bigint";
  // Staged while nothing was kept: the install checks again.
  const early = await stage(notes(changed, { version: "2.0.0" }));
  assert.ok(early.ok);

  await uninstall(await install(notes(V1)));
  const refused = await stage(notes(changed, { version: "2.0.0" }));
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.check === "manifest");
  assert.match(
    !refused.ok ? refused.message : "",
    /Notes has data from an earlier install .*column "user\.order" is changed/,
  );
  const dropped = await stage(notes(null, { version: "2.0.0" }));
  assert.match(!dropped.ok ? dropped.message : "", /table "user" is dropped/);

  await assert.rejects(
    asAdmin(() => installExtension(early.ok ? early.staged.stagedId : "")),
    (e) =>
      e instanceof UserError && e.key === "instance.extensions.storageChanged",
  );
  const live = await db
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.slug, SLUG));
  assert.ok(live.every((r) => r.status === "removed"));
  const denied = (await db.select().from(extensionDecisions)).filter(
    (r) => r.decision === "deny",
  );
  assert.deepEqual(
    denied.map((r) => [r.action, r.reason]),
    [
      [
        "storage.schema",
        'kept data would change: column "user.order" is changed',
      ],
    ],
  );
  assert.equal(
    (await liveDbSchema(getDb(), SCHEMA))!.tables.user.columns.order.type,
    "integer",
  );
});

test("data with no installation on record is refused pointing at the card", async () => {
  const early = await stage(notes(null, { version: "2.0.0" }));
  assert.ok(early.ok);
  await pg.exec(
    `create schema ${SCHEMA}; create table ${SCHEMA}."user" (id text primary key);`,
  );
  const refused = await stage(notes(null, { version: "2.0.0" }));
  assert.match(
    !refused.ok ? refused.message : "",
    /^Notes has data from an earlier install .*table "user" is dropped.*Delete it under Data of removed extensions/,
  );
  await assert.rejects(
    asAdmin(() => installExtension(early.ok ? early.staged.stagedId : "")),
    (e) =>
      e instanceof UserError && e.key === "instance.extensions.storageChanged",
  );
  assert.ok(await liveDbSchema(getDb(), SCHEMA));
});

test("uninstall keeps the data by default, and deletes it when the admin chooses", async () => {
  const plain = await install(
    notes(null, { slug: "plain-app", permissions: [] }),
  );
  const id = await install(notes(V1));
  const bytes = new Map(
    (await asAdmin(() => listExtensions())).map((e) => [e.id, e.dataBytes]),
  );
  assert.equal(bytes.get(plain), null);
  assert.ok(bytes.get(id)! > 0);
  // The decision log refuses the row: nothing is uninstalled and nothing is dropped.
  await pg.exec(`
    create function refuse() returns trigger language plpgsql as $$ begin raise exception 'log down'; end $$;
    create trigger refuse before insert on extension_decisions for each row execute function refuse();`);
  try {
    await assert.rejects(
      asAdmin(() => uninstallExtension(id, { deleteData: true })),
      /insert into "extension_decisions"/,
    );
  } finally {
    await pg.exec(
      `drop trigger refuse on extension_decisions; drop function refuse();`,
    );
  }
  assert.ok(await liveDbSchema(getDb(), SCHEMA));
  const [still] = await db
    .select({ status: extensionInstallations.status })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, id));
  assert.equal(still.status, "active");

  await asAdmin(() => uninstallExtension(id, { deleteData: true }));
  assert.equal(await liveDbSchema(getDb(), SCHEMA), null);
  assert.deepEqual(await asAdmin(() => listRemovedExtensionData()), []);
  const keys = (await db.select().from(activities)).map((a) => a.messageKey);
  assert.ok(keys.includes("instance.extensionDataDeleted"));
  const drops = await db
    .select({
      action: extensionDecisions.action,
      decision: extensionDecisions.decision,
      target: extensionDecisions.target,
      trigger: extensionRuns.trigger,
      mainAction: extensionRuns.mainAction,
      user: extensionRuns.triggeredByUser,
    })
    .from(extensionDecisions)
    .innerJoin(extensionRuns, eq(extensionRuns.id, extensionDecisions.runId))
    .where(eq(extensionDecisions.action, "storage.drop"));
  assert.deepEqual(drops, [
    {
      action: "storage.drop",
      decision: "allow",
      target: SCHEMA,
      trigger: "install",
      mainAction: "uninstall",
      user: null,
    },
  ]);

  // Nothing stored: deleting finds nothing to drop and says nothing about data.
  await asAdmin(() => uninstallExtension(plain, { deleteData: true }));
  const after = (await db.select().from(activities)).map((a) => a.messageKey);
  assert.equal(
    after.filter((k) => k === "instance.extensionDataDeleted").length,
    1,
  );
});

test("an admin deletes the data of a removed extension, and only that", async () => {
  const id = await install(notes(V1));
  await assert.rejects(
    asAdmin(() => deleteRemovedExtensionData(SLUG)),
    (e) =>
      e instanceof UserError && e.key === "instance.extensions.dataNotFound",
  );
  await uninstall(id);
  await db
    .update(users)
    .set({ isInstanceAdmin: false })
    .where(eq(users.id, "user_b"));
  await assert.rejects(
    runWithIdentity({ userId: "user_b", teamId: "team_b" }, () =>
      deleteRemovedExtensionData(SLUG),
    ),
  );
  await assert.rejects(
    asAdmin(() => deleteRemovedExtensionData("../x")),
    (e) =>
      e instanceof UserError && e.key === "instance.extensions.dataNotFound",
  );
  // The decision log refuses the row: the data stays.
  await pg.exec(`
    create function refuse() returns trigger language plpgsql as $$ begin raise exception 'log down'; end $$;
    create trigger refuse before insert on extension_decisions for each row execute function refuse();`);
  try {
    await assert.rejects(
      asAdmin(() => deleteRemovedExtensionData(SLUG)),
      /insert into "extension_decisions"/,
    );
  } finally {
    await pg.exec(
      `drop trigger refuse on extension_decisions; drop function refuse();`,
    );
  }
  assert.ok(await liveDbSchema(getDb(), SCHEMA));

  await asAdmin(() => deleteRemovedExtensionData(SLUG));
  assert.equal(await liveDbSchema(getDb(), SCHEMA), null);
  const keys = (await db.select().from(activities)).map((a) => a.messageKey);
  assert.ok(keys.includes("instance.extensionDataDeleted"));
  const drops = await db
    .select({
      installationId: extensionRuns.installationId,
      trigger: extensionRuns.trigger,
      mainAction: extensionRuns.mainAction,
      action: extensionDecisions.action,
      decision: extensionDecisions.decision,
      target: extensionDecisions.target,
    })
    .from(extensionDecisions)
    .innerJoin(extensionRuns, eq(extensionRuns.id, extensionDecisions.runId))
    .where(eq(extensionDecisions.action, "storage.drop"));
  assert.deepEqual(drops, [
    {
      installationId: id,
      trigger: "install",
      mainAction: "uninstall",
      action: "storage.drop",
      decision: "allow",
      target: SCHEMA,
    },
  ]);
});

test("data with no installation row behind it is deleted through the Judge", async () => {
  await pg.exec(
    `create schema ext_orphan_app; create table ext_orphan_app.t (id text primary key);`,
  );
  assert.deepEqual(
    (await asAdmin(() => listRemovedExtensionData())).map((d) => d.slug),
    ["orphan-app"],
  );
  // The decision log refuses the row: the data stays.
  await pg.exec(`
    create function refuse() returns trigger language plpgsql as $$ begin raise exception 'log down'; end $$;
    create trigger refuse before insert on extension_decisions for each row execute function refuse();`);
  try {
    await assert.rejects(
      asAdmin(() => deleteRemovedExtensionData("orphan-app")),
      /insert into "extension_decisions"/,
    );
  } finally {
    await pg.exec(
      `drop trigger refuse on extension_decisions; drop function refuse();`,
    );
  }
  assert.ok(await liveDbSchema(getDb(), "ext_orphan_app"));

  await asAdmin(() => deleteRemovedExtensionData("orphan-app"));
  assert.equal(await liveDbSchema(getDb(), "ext_orphan_app"), null);
  const drops = await db
    .select({
      installationId: extensionRuns.installationId,
      teamId: extensionRuns.teamId,
      trigger: extensionRuns.trigger,
      mainAction: extensionRuns.mainAction,
      action: extensionDecisions.action,
      decision: extensionDecisions.decision,
      target: extensionDecisions.target,
    })
    .from(extensionDecisions)
    .innerJoin(extensionRuns, eq(extensionRuns.id, extensionDecisions.runId));
  assert.deepEqual(drops, [
    {
      installationId: null,
      teamId: null,
      trigger: "install",
      mainAction: "uninstall",
      action: "storage.drop",
      decision: "allow",
      target: "ext_orphan_app",
    },
  ]);
});
