import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import type { DumpFrame } from "../../deplo-move/protocol";
import { runStorageCall } from "../extensions/storage/calls";
import { applyStorage, liveDbSchema } from "../extensions/storage/schema";
import { dumpInstance } from "./dump";
import { restoreInstance, type RestoreOptions } from "./restore";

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
});

const OPTS: RestoreOptions = {
  serverMap: new Map(),
  peerUrl: "https://old.deplo.test",
};

const TABLES = {
  tables: {
    order: {
      columns: {
        id: { type: "text" },
        at: { type: "timestamptz", default: "now" },
        big: { type: "bigint", nullable: true },
        t: { type: "text", nullable: true },
      },
      primaryKey: ["id"],
      indexes: [["at"]],
    },
  },
} as const;

async function seedStorage(slug: string, schema: string) {
  await getDb().transaction((tx) =>
    applyStorage(tx, schema, structuredClone(TABLES) as never),
  );
  await runStorageCall(slug, "storage.write", { key: "k", value: [1, "two"] });
  await runStorageCall(slug, "storage.insert", {
    table: "order",
    rows: [
      { id: "a", at: "2026-01-01T00:00:00.000Z", big: 9007199254740991 },
      { id: "b" },
    ],
  });
}

const collect = async (lines: AsyncIterable<string>) => {
  const out: string[] = [];
  for await (const line of lines) out.push(line);
  return out;
};

async function* replay(lines: string[]) {
  yield* lines;
}

const rows = async (slug: string) => ({
  kv: await runStorageCall(slug, "storage.read", { key: "k" }),
  order: await runStorageCall(slug, "storage.select", {
    table: "order",
    columns: ["id", "big"],
    orderBy: [{ column: "id" }],
  }),
});

test("a move carries every ext_* schema, its tables and its rows, and drops the new Deplo's own", async () => {
  await seedStorage("notes-app", "ext_notes_app");
  const before = await rows("notes-app");
  const lines = await collect(dumpInstance());
  const frames = lines.map((l) => JSON.parse(l) as DumpFrame);
  assert.deepEqual(
    frames
      .filter((f) => f.kind === "storage" || f.kind === "storageRows")
      .map((f) => [f.kind, f.schema, "table" in f ? f.table : null]),
    [
      ["storage", "ext_notes_app", null],
      ["storageRows", "ext_notes_app", "kv"],
      ["storageRows", "ext_notes_app", "order"],
    ],
  );

  // The new Deplo: its own extension data, which the copy replaces.
  await truncateAll(pg);
  await seedStorage("stale", "ext_stale");
  await restoreInstance(replay(lines), OPTS);
  assert.equal(await liveDbSchema(getDb(), "ext_stale"), null);
  assert.deepEqual(
    await liveDbSchema(getDb(), "ext_notes_app"),
    structuredClone(TABLES),
  );
  assert.deepEqual(await rows("notes-app"), before);
  assert.deepEqual(before.order, [
    { id: "a", big: 9007199254740991 },
    { id: "b", big: null },
  ]);
});

test("a move carries a bigint past what a JSON number holds", async () => {
  await seedStorage("notes-app", "ext_notes_app");
  await runStorageCall("notes-app", "storage.insert", {
    table: "order",
    rows: [{ id: "c", big: "9007199254740993" }],
  });
  const lines = await collect(dumpInstance());
  await truncateAll(pg);
  await restoreInstance(replay(lines), OPTS);
  const { rows } = await pg.query<{ big: string }>(
    `select big::text as big from ext_notes_app."order" where id = 'c'`,
  );
  assert.deepEqual(rows, [{ big: "9007199254740993" }]);
});

test("a copy cut short or carrying a bad schema leaves the new Deplo's data as it was", async () => {
  await seedStorage("notes-app", "ext_notes_app");
  const lines = await collect(dumpInstance());
  await truncateAll(pg);
  await seedStorage("stale", "ext_stale");

  await assert.rejects(restoreInstance(replay(lines.slice(0, -1)), OPTS));
  const forged = lines.map((l) => {
    const f = JSON.parse(l) as DumpFrame;
    return f.kind === "storage"
      ? JSON.stringify({ ...f, schema: 'ext_x"; drop schema public; --' })
      : l;
  });
  await assert.rejects(restoreInstance(replay(forged), OPTS), /damaged/);
  assert.ok(await liveDbSchema(getDb(), "ext_stale"));
  assert.equal(await liveDbSchema(getDb(), "ext_notes_app"), null);
});
