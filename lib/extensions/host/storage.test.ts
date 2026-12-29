import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import type { PGlite, QueryOptions } from "@electric-sql/pglite";
import { asc, eq, ne } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionDecisions,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import { holdKeyedLock } from "../../data/keyed-mutex";
import { packDepx } from "../depx-test-helpers";
import { STORAGE_SCHEMA } from "../judge";
import { STORAGE_AT_ONCE } from "./executor";
import { install, seedInstance } from "./host-test-helpers";
import { type CallContext, hostCall, RUN_INPUT_MB } from "./sdk-host";
import { openRun, type Run } from "../judge/run";

let db: TestDb;
let pg: PGlite;
let store: string;
let reader: string;
let bare: string;

const SCHEMA = {
  tables: {
    item: {
      columns: {
        id: { type: "text" },
        n: { type: "integer", default: 0 },
        note: { type: "text", nullable: true },
        order: { type: "integer", nullable: true },
      },
      primaryKey: ["id"],
    },
    // The names Deplo's own SQL gives its rows.
    r: {
      columns: {
        r: { type: "text" },
        t: { type: "text" },
        w: { type: "text" },
      },
      primaryKey: ["r"],
    },
  },
};
const withTables = { "db/schema.json": JSON.stringify(SCHEMA) };
const pkg = (slug: string, permissions: string[], quotaMb?: number) =>
  packDepx(
    {
      slug,
      name: slug,
      permissions,
      actions: { notes: "view" },
      ...(quotaMb ? { storage: { quotaMb } } : {}),
    },
    undefined,
    withTables,
  );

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
  store = await install(pkg("store", ["storage.read", "storage.write"], 1));
  reader = await install(pkg("reader", ["storage.read"]));
  bare = await install(pkg("bare", []));
});

const cron = (installationId = store) =>
  openRun({
    installationId,
    trigger: "cron",
    teamId: null,
    mainAction: "tick",
  });

const click = () =>
  openRun({
    installationId: store,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: "notes",
    userId: USER_1,
  });

const call = (run: Run, action: string, input: unknown) =>
  hostCall(
    { run, manifest: {} as never, calls: 0, toasts: [] },
    action,
    JSON.stringify(input),
  );

const value = async (run: Run, action: string, input: unknown) => {
  const r = await call(run, action, input);
  assert.ok(r.ok, `${action}: ${JSON.stringify(r)}`);
  return r.value;
};

const code = async (run: Run, action: string, input: unknown) => {
  const r = await call(run, action, input);
  assert.ok(!r.ok, `${action} passed`);
  return r.code;
};

const decisions = () =>
  db
    .select()
    .from(extensionDecisions)
    // The install's own DDL decision is not the worker's.
    .where(ne(extensionDecisions.action, STORAGE_SCHEMA))
    .orderBy(asc(extensionDecisions.seq));

test("a cron with no team and a click in a team share one storage", async () => {
  const alone = await cron();
  assert.equal(
    await value(alone, "storage.write", { key: "k", value: { a: [1] } }),
    null,
  );
  await value(alone, "storage.insert", { table: "item", rows: [{ id: "a" }] });
  const person = await click();
  assert.deepEqual(await value(person, "storage.read", { key: "k" }), {
    a: [1],
  });
  assert.equal(await value(person, "storage.read", { key: "missing" }), null);
  assert.deepEqual(await value(person, "storage.select", { table: "item" }), [
    { id: "a", n: 0, note: null, order: null },
  ]);
  const log = await decisions();
  assert.deepEqual(
    log.map((d) => [d.action, d.decision, d.teamId, d.capability]),
    [
      ["storage.write", "allow", null, null],
      ["storage.insert", "allow", null, null],
      ["storage.read", "allow", TEAM_A, null],
      ["storage.read", "allow", TEAM_A, null],
      ["storage.select", "allow", TEAM_A, null],
    ],
  );
  assert.equal(log[2].userPermission, "view");
});

test("every table call works on declared names, and values never become SQL", async () => {
  const run = await cron();
  const evil = `x'); drop table "item"; --`;
  assert.deepEqual(
    await value(run, "storage.insert", {
      table: "item",
      rows: [
        { id: "a", n: 1, order: 2 },
        { id: "b", n: 5, note: evil },
        { id: "c", n: 9 },
      ],
    }),
    { count: 3 },
  );
  assert.deepEqual(
    await value(run, "storage.select", {
      table: "item",
      columns: ["id", "order"],
      where: { n: { gte: 1, lt: 9 } },
      orderBy: [{ column: "n", direction: "desc" }],
      limit: 1,
    }),
    [{ id: "b", order: null }],
  );
  assert.deepEqual(
    await value(run, "storage.select", {
      table: "item",
      columns: ["id"],
      where: { order: null },
      orderBy: [{ column: "id" }],
      offset: 1,
    }),
    [{ id: "c" }],
  );
  assert.deepEqual(
    await value(run, "storage.update", {
      table: "item",
      where: { note: { ne: null } },
      set: { order: 7, note: null },
    }),
    { count: 1 },
  );
  assert.deepEqual(
    await value(run, "storage.delete", { table: "item", where: { order: 7 } }),
    { count: 1 },
  );
  assert.deepEqual(
    await value(run, "storage.select", {
      table: "item",
      columns: ["id"],
      orderBy: [{ column: "id" }],
    }),
    [{ id: "a" }, { id: "c" }],
  );
});

test("a column may have the name Deplo's SQL gives a row", async () => {
  const run = await cron();
  const row = { r: "1", t: "2", w: "3" };
  await value(run, "storage.insert", { table: "r", rows: [row] });
  assert.deepEqual(
    await value(run, "storage.select", { table: "r", where: { r: "1" } }),
    [row],
  );
});

test("the Judge refuses an undeclared permission, an unknown name and a bad input, and logs each", async () => {
  assert.equal(
    await code(await cron(reader), "storage.insert", {
      table: "item",
      rows: [{ id: "a" }],
    }),
    "FORBIDDEN",
  );
  assert.equal(
    await code(await cron(reader), "storage.write", { key: "k", value: 1 }),
    "FORBIDDEN",
  );
  assert.equal(
    await code(await cron(bare), "storage.read", { key: "k" }),
    "FORBIDDEN",
  );
  assert.deepEqual(
    await value(await cron(reader), "storage.select", { table: "item" }),
    [],
  );

  const run = await cron();
  const cases: [string, object, string][] = [
    ["storage.select", { table: "nope" }, "not a declared table"],
    ["storage.select", { table: "kv" }, "not a declared table"],
    [
      "storage.select",
      { table: "item", columns: ["ghost"] },
      "not a declared column",
    ],
    [
      "storage.select",
      { table: "item", orderBy: [{ column: "ghost" }] },
      "not a declared column",
    ],
    [
      "storage.insert",
      { table: "item", rows: [{ id: "a", ghost: 1 }] },
      "not a declared column",
    ],
    [
      "storage.update",
      { table: "item", where: { id: "a" }, set: { ghost: 1 } },
      "not a declared column",
    ],
    [
      "storage.delete",
      { table: "item", where: { ghost: 1 } },
      "not a declared column",
    ],
    [
      "storage.delete",
      { table: "item", where: {} },
      "the input does not match the schema",
    ],
    [
      "storage.select",
      { table: "Item" },
      "the input does not match the schema",
    ],
    [
      "storage.select",
      { table: "item", limit: 5000 },
      "the input does not match the schema",
    ],
    [
      "storage.read",
      { key: "x".repeat(201) },
      "the input does not match the schema",
    ],
    ["storage.write", { key: "k" }, "the input does not match the schema"],
  ];
  for (const [action, input] of cases)
    assert.equal(
      await code(run, action, input),
      "BAD_INPUT",
      JSON.stringify(input),
    );
  const log = await decisions();
  assert.deepEqual(
    log.map((d) => [d.action, d.decision, d.reason]),
    [
      ["storage.insert", "deny", "not declared in the manifest"],
      ["storage.write", "deny", "not declared in the manifest"],
      ["storage.read", "deny", "not declared in the manifest"],
      ["storage.select", "allow", null],
      ...cases.map(([action, , reason]) => [action, "deny", reason]),
    ],
  );
});

test("a value off its column type is BAD_INPUT, a taken primary key CONFLICT, and the insert is all or nothing", async () => {
  const run = await cron();
  await value(run, "storage.insert", { table: "item", rows: [{ id: "a" }] });
  assert.equal(
    await code(run, "storage.insert", {
      table: "item",
      rows: [{ id: "b", n: "many" }],
    }),
    "BAD_INPUT",
  );
  assert.equal(
    await code(run, "storage.insert", { table: "item", rows: [{ id: null }] }),
    "BAD_INPUT",
  );
  assert.equal(
    await code(run, "storage.insert", {
      table: "item",
      rows: [{ id: "b" }, { id: "a" }],
    }),
    "CONFLICT",
  );
  assert.equal(
    await code(run, "storage.select", { table: "item", where: { n: true } }),
    "BAD_INPUT",
  );
  assert.deepEqual(
    await value(run, "storage.select", { table: "item", columns: ["id"] }),
    [{ id: "a" }],
  );
});

test("over its quota, every write answers CONFLICT while reads and deletes still work", async () => {
  await pg.query(
    `insert into ext_store.item (id, note) select g::text, (select string_agg(md5(random()::text), '') from generate_series(1, 40)) from generate_series(1, 1000) g`,
  );
  const run = await cron();
  for (const [action, input] of [
    ["storage.write", { key: "k", value: 1 }],
    ["storage.insert", { table: "item", rows: [{ id: "new" }] }],
    ["storage.update", { table: "item", where: { id: "1" }, set: { n: 2 } }],
  ] as const) {
    const r = await call(run, action, input);
    assert.deepEqual(
      r.ok ? r : [r.code, r.refusal],
      ["CONFLICT", true],
      action,
    );
    assert.match(
      !r.ok ? r.message : "",
      /quota exceeded: this extension may keep 1 MB/,
    );
  }
  assert.equal(
    (
      (await value(run, "storage.select", {
        table: "item",
        limit: 5,
      })) as unknown[]
    ).length,
    5,
  );
  assert.deepEqual(
    await value(run, "storage.delete", { table: "item", where: { id: "1" } }),
    { count: 1 },
  );
  const reasons = (await decisions()).map((d) => d.reason);
  assert.deepEqual(
    reasons.slice(0, 3),
    Array(3).fill("over the storage quota"),
  );
});

test("an extension over its quota that deletes its rows writes again", async () => {
  await pg.query(
    `insert into ext_store.item (id, note) select g::text, (select string_agg(md5(random()::text), '') from generate_series(1, 40)) from generate_series(1, 1000) g`,
  );
  const run = await cron();
  await value(run, "storage.delete", {
    table: "item",
    where: { id: { gt: "1" } },
  });
  await value(run, "storage.insert", { table: "item", rows: [{ id: "new" }] });
  assert.deepEqual(await ids(run, {}), ["1", "new"]);
});

test("a key too long for its index is BAD_INPUT, not Deplo's own fault", async () => {
  const id = randomBytes(9000).toString("hex");
  assert.equal(
    await code(await cron(), "storage.insert", {
      table: "item",
      rows: [{ id }],
    }),
    "BAD_INPUT",
  );
});

const fill = (rows: number, mb: number) =>
  pg.query(
    `insert into ext_store.item (id, n, note) select 'big' || g, g, repeat('é', ${(mb * 1024 * 1024) / 2}) from generate_series(1, ${rows}) g`,
  );

test("an answer past 8 MB is refused with its limit, and a smaller one passes", async () => {
  await fill(9, 1);
  const run = await cron();
  const r = await call(run, "storage.select", { table: "item" });
  assert.deepEqual(r, {
    ok: false,
    code: "BAD_INPUT",
    message: "One answer may hold 8 MB: ask for fewer rows or columns.",
    refusal: false,
  });
  assert.deepEqual(
    (
      (await value(run, "storage.select", {
        table: "item",
        orderBy: [{ column: "n", direction: "desc" }],
        limit: 7,
      })) as { n: number }[]
    ).map((row) => row.n),
    [9, 8, 7, 6, 5, 4, 3],
  );
  assert.equal((await ids(run, {})).length, 9);
});

test("the answers of one run hold 64 MB in all, asked together or not", async () => {
  await fill(7, 1);
  const ctx = {
    run: await cron(),
    manifest: {} as never,
    calls: 0,
    toasts: [],
  };
  const all = () =>
    hostCall(ctx, "storage.select", JSON.stringify({ table: "item" }));
  const answers = await Promise.all(Array.from({ length: 10 }, all));
  assert.equal(answers.filter((a) => a.ok).length, 9);
  const refused = await all();
  assert.equal(
    !refused.ok && refused.message,
    "One run may read 64 MB of storage.",
  );
});

test("the input of one run holds 64 MB in all, and the call past it is logged", async () => {
  const ctx: CallContext = {
    run: await cron(),
    manifest: {} as never,
    calls: 0,
    toasts: [],
    sent: RUN_INPUT_MB * 1024 * 1024 - 100,
  };
  const write = (v: string) =>
    hostCall(ctx, "storage.write", JSON.stringify({ key: "k", value: v }));
  assert.ok((await write("fits")).ok);
  const message = `over ${RUN_INPUT_MB} MB sent in one run`;
  assert.deepEqual(await write("é".repeat(50)), {
    ok: false,
    code: "BAD_INPUT",
    message,
    refusal: true,
  });
  assert.equal(await value(await cron(), "storage.read", { key: "k" }), "fits");
  assert.deepEqual(
    (await decisions()).map((d) => d.reason),
    [null, message, null],
  );
});

test("the storage calls of one extension run three at a time, whatever run made them", async () => {
  const query = pg.query.bind(pg);
  let now = 0;
  let most = 0;
  const spy = mock.method(
    pg,
    "query",
    async (text: string, params?: unknown[], options?: QueryOptions) => {
      if (!text.includes("information_schema.columns"))
        return query(text, params, options);
      most = Math.max(most, ++now);
      await sleep(20);
      return query(text, params, options).finally(() => now--);
    },
  );
  try {
    const runs: CallContext[] = [await cron(), await cron()].map((run) => ({
      run,
      manifest: {} as never,
      calls: 0,
      toasts: [],
    }));
    const replies = await Promise.all(
      runs.flatMap((ctx) =>
        Array.from({ length: 10 }, () =>
          hostCall(ctx, "storage.select", JSON.stringify({ table: "item" })),
        ),
      ),
    );
    assert.ok(replies.every((r) => r.ok));
  } finally {
    spy.mock.restore();
  }
  assert.ok(most > 1 && most <= STORAGE_AT_ONCE, `${most} at once`);
});

test("a storage call that waited longer than a run may last does nothing", async () => {
  const run = await cron();
  // The first call of a run is on this one.
  const release = await holdKeyedLock(`extension-storage:${store}:1`);
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const late = code(run, "storage.write", { key: "late", value: 1 });
    mock.timers.tick(10_001);
    release();
    assert.equal(await late, "UNAVAILABLE");
  } finally {
    release();
    mock.timers.reset();
  }
  assert.equal(await value(run, "storage.read", { key: "late" }), null);
});

test("a storage query stops at 10 seconds, and the panel's own keep no limit", async () => {
  // Says the limit it ran under; "slow" is Postgres cancelling it there.
  await pg.exec(`
    create function ext_store.limits() returns trigger language plpgsql as $$
    begin
      if new.id = 'slow' then
        raise exception 'canceling statement due to statement timeout' using errcode = 'query_canceled';
      end if;
      new.note := current_setting('statement_timeout');
      return new;
    end $$;
    create trigger limits before insert on ext_store.item
      for each row execute function ext_store.limits();`);
  const run = await cron();
  const add = (id: string) => ({ table: "item", rows: [{ id }] });
  await value(run, "storage.insert", add("a"));
  assert.deepEqual(
    await value(run, "storage.select", { table: "item", columns: ["note"] }),
    [{ note: "10s" }],
  );
  assert.equal(await code(run, "storage.insert", add("slow")), "TIMEOUT");
  const { rows } = await pg.query("show statement_timeout");
  assert.deepEqual(rows, [{ statement_timeout: "0" }]);
});

const ids = async (run: Run, where: unknown) =>
  (
    (await value(run, "storage.select", {
      table: "item",
      columns: ["id"],
      where,
      orderBy: [{ column: "id" }],
    })) as { id: string }[]
  ).map((r) => r.id);

test("like finds a row in another case, and treats an escaped percent as text", async () => {
  const run = await cron();
  await value(run, "storage.insert", {
    table: "item",
    rows: [
      { id: "a", note: "Anna Rossi" },
      { id: "b", note: "100% cotton" },
      { id: "c", note: "100 shirts" },
      { id: "d" },
    ],
  });
  assert.deepEqual(await ids(run, { note: { like: "%rOSSI" } }), ["a"]);
  assert.deepEqual(await ids(run, { note: { like: "100_%" } }), ["b", "c"]);
  assert.deepEqual(await ids(run, { note: { like: "100\\%%" } }), ["b"]);
  assert.deepEqual(
    await ids(run, { note: { like: "'; drop table item; --" } }),
    [],
  );
  assert.deepEqual(
    await ids(run, { note: { like: "100%" }, id: { ne: "b" } }),
    ["c"],
  );
});

test("like on a column that is not text is refused, whatever the call", async () => {
  const run = await cron();
  const where = { n: { like: "1%" } };
  for (const [action, input] of [
    ["storage.select", { table: "item", where }],
    ["storage.update", { table: "item", where, set: { note: "x" } }],
    ["storage.delete", { table: "item", where }],
  ] as const) {
    const r = await call(run, action, input);
    assert.ok(!r.ok);
    assert.deepEqual(
      [r.code, r.message],
      ["BAD_INPUT", 'Column "n" of "item" is not text.'],
    );
  }
  // Compared as anything else, a number column still answers.
  assert.deepEqual(await ids(run, { n: 1 }), []);
});

test("a quota over the common 100 MB counts only for the profile's extension, signed", async () => {
  const slot = globalThis as Record<symbol, unknown>;
  const PROFILE = Symbol.for("deplo.instance-profile");
  const mine = eq(extensionInstallations.id, store);
  const [{ manifest }] = await db
    .select()
    .from(extensionInstallations)
    .where(mine);
  await db
    .update(extensionInstallations)
    .set({
      manifest: {
        ...(manifest as object),
        profile: "hosting",
        storage: { quotaMb: 1024 },
      },
      origin: "profile",
      signedBy: "production",
    })
    .where(mine);
  const write = async () =>
    call(await cron(), "storage.write", { key: "k", value: 1 });
  // Every table reads as 200 MB, without writing them.
  await pg.exec(`create function public.pg_total_relation_size(oid) returns bigint
    language sql as 'select 209715200::bigint';
    set search_path = public, pg_catalog`);
  slot[PROFILE] = "hosting";
  try {
    assert.ok((await write()).ok, "the profile's keeps its 1024 MB");
    // The key it was signed with is no longer accepted.
    await db
      .update(extensionInstallations)
      .set({ signedBy: "development" })
      .where(mine);
    const r = await write();
    assert.ok(!r.ok);
    assert.equal(r.code, "CONFLICT");
    assert.match(r.message, /this extension may keep 100 MB/);
  } finally {
    delete slot[PROFILE];
    await pg.exec(`reset search_path;
      drop function public.pg_total_relation_size(oid)`);
  }
});
