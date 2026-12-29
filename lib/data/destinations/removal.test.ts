import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  backups as backupsTable,
  backupRuns as backupRunsTable,
  backupDestination as destTable,
} from "../../db/schema/control-plane/backups";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  seedBackup,
  seedDatabase,
  seedDestination,
  seedRun,
} from "../backup-test-helpers";
import { deleteDestination, destinationRemovalImpact } from "./removal";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedServer } from "../app-graph-test-helpers";
import {
  TRUNCATE,
  USER_STORAGE,
  asUser1,
  seedDestinationFixtures,
} from "./destinations-test-helpers";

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
  await pg.exec(TRUNCATE);
  await seedDestinationFixtures(db);
});

const keySaved = (id: string) =>
  db
    .update(destTable)
    .set({ recoveryKeySavedAt: "2026-12-06T10:00:00.000Z" })
    .where(eq(destTable.id, id));

test("deleteDestination removes dependent schedules AND run history in one transaction", async () => {
  await seedDatabase(db, { id: "db_1" });
  await seedDestination(db, { id: "s3_1" });
  await seedBackup(db, {
    id: "bkp_1",
    destinationId: "s3_1",
    databaseId: "db_1",
  });
  await seedRun(db, {
    id: "brun_1",
    destinationId: "s3_1",
    databaseId: "db_1",
    backupId: "bkp_1",
  });
  await keySaved("s3_1");

  await asUser1(() => deleteDestination("s3_1"));

  assert.equal(
    (await db.select().from(destTable).where(eq(destTable.id, "s3_1"))).length,
    0,
  );
  assert.equal(
    (
      await db
        .select()
        .from(backupsTable)
        .where(eq(backupsTable.destinationId, "s3_1"))
    ).length,
    0,
    "dependent schedule removed (RESTRICT FK ⇒ explicit delete)",
  );
  assert.equal(
    (
      await db
        .select()
        .from(backupRunsTable)
        .where(eq(backupRunsTable.destinationId, "s3_1"))
    ).length,
    0,
    "dependent run history removed (no dangling destinationId)",
  );
});

test("deleteDestination is team-scoped (a foreign destination is not found)", async () => {
  await seedDestination(db, { id: "s3_b", teamId: TEAM_B });
  await asUser1(async () => {
    await assert.rejects(() => deleteDestination("s3_b"), /Not found/);
  });
  assert.equal(
    (await db.select().from(destTable).where(eq(destTable.id, "s3_b"))).length,
    1,
  );
});

test("destinationRemovalImpact counts what the confirm dialog has to name", async () => {
  await seedDestination(db, { id: "dst_1", kind: "s3" });
  await seedDatabase(db, { id: "db_1", name: "main" });
  await seedBackup(db, {
    id: "bkp_1",
    destinationId: "dst_1",
    databaseId: "db_1",
  });
  await seedRun(db, { id: "r_ok", destinationId: "dst_1", databaseId: "db_1" });
  await seedRun(db, {
    id: "r_bad",
    destinationId: "dst_1",
    databaseId: "db_1",
    status: "failed",
  });
  await asUser1(async () => {
    const impact = await destinationRemovalImpact("dst_1");
    assert.equal(impact.schedules, 1);
    assert.equal(impact.runs, 2, "history, whatever its outcome");
    assert.equal(impact.artifacts, 1, "only a successful run wrote a file");
  });
});

test("deleteDestination can take the backup files with it, or leave them", async () => {
  await seedDestination(db, { id: "dst_keep", kind: "s3" });
  await seedDatabase(db, { id: "db_2", name: "two" });
  await seedRun(db, {
    id: "r_keep",
    destinationId: "dst_keep",
    databaseId: "db_2",
  });
  await asUser1(async () => {
    await assert.rejects(
      () => deleteDestination("dst_keep"),
      /Download its recovery key first, or also delete the backup files/,
    );
  });
  assert.equal(
    (await db.select().from(destTable).where(eq(destTable.id, "dst_keep")))
      .length,
    1,
    "kept files would outlive the only key that opens them",
  );
  await keySaved("dst_keep");
  await asUser1(async () => {
    await deleteDestination("dst_keep");
  });
  const left = await db.select().from(backupRunsTable);
  assert.equal(
    left.filter((r) => r.id === "r_keep").length,
    0,
    "the records always go with the destination",
  );

  // An S3 bucket has no server of its own: any server that can reach it deletes the files.
  await seedServer(db, "srv_ok", { provisioned: true });
  for (const ok of [false, true]) {
    const dst = `dst_sweep_${ok}`;
    const run = `r_sweep_${ok}`;
    await seedDestination(db, { id: dst, kind: "s3" });
    await seedRun(db, { id: run, destinationId: dst, databaseId: "db_2" });
    const deleted: string[] = [];
    __setAgentConnectorForTest(async () => fakeAgent(ok, deleted));
    try {
      await asUser1(() =>
        ok
          ? deleteDestination(dst, { deleteArtifacts: true })
          : assert.rejects(() =>
              deleteDestination(dst, { deleteArtifacts: true }),
            ),
      );
    } finally {
      __setAgentConnectorForTest();
    }
    const runs = await db
      .select()
      .from(backupRunsTable)
      .where(eq(backupRunsTable.id, run));
    assert.equal(
      runs.length,
      ok ? 0 : 1,
      "nothing is dropped while its file is still out there",
    );
    assert.equal(deleted.length, 1);
  }
});

const fakeAgent = (ok: boolean, deleted: string[]) =>
  new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "close") return () => {};
        if (prop === "then") return undefined;
        return async (...args: unknown[]) => {
          if (prop === "s3Delete") {
            deleted.push((args[0] as { objectKey?: string }).objectKey ?? "");
            return { ok, error: ok ? "" : "denied", deleted: ok ? 1 : 0 };
          }
          if (prop === "hello")
            return {
              ok: true,
              capabilities: ["backup", "backup-store", "backup-encrypt-s3"],
            };
          return { ok: true, error: "" };
        };
      },
    },
  ) as unknown as AgentConnection;

test("deleting the backup files needs delete_backups too", async () => {
  await seedDestination(db, { id: "dst_files", kind: "s3" });
  await seedDatabase(db, { id: "db_3", name: "three" });
  await seedRun(db, {
    id: "r_files",
    destinationId: "dst_files",
    databaseId: "db_3",
  });
  await runWithIdentity({ userId: USER_STORAGE, teamId: TEAM_A }, () =>
    assert.rejects(
      () => deleteDestination("dst_files", { deleteArtifacts: true }),
      /delete_backups|Delete backups/i,
    ),
  );
  assert.equal(
    (
      await db
        .select()
        .from(backupRunsTable)
        .where(eq(backupRunsTable.id, "r_files"))
    ).length,
    1,
  );
});

test("a removal refused halfway drops the backups whose file is already gone", async () => {
  await seedServer(db, "srv_ok", { provisioned: true });
  await seedDestination(db, { id: "dst_half", kind: "s3" });
  await seedDatabase(db, { id: "db_4", name: "four" });
  for (const id of ["r_gone", "r_kept"])
    await seedRun(db, {
      id,
      destinationId: "dst_half",
      databaseId: "db_4",
      objectKey: id,
    });
  __setAgentConnectorForTest(async () => {
    const conn = Object.create(fakeAgent(true, [])) as AgentConnection;
    conn.s3Delete = async (target) =>
      target.objectKey === "r_gone"
        ? { ok: true, error: "", deleted: 1 }
        : { ok: false, error: "denied", deleted: 0 };
    return conn;
  });
  try {
    await asUser1(() =>
      assert.rejects(
        () => deleteDestination("dst_half", { deleteArtifacts: true }),
        /denied/,
      ),
    );
  } finally {
    __setAgentConnectorForTest();
  }
  const left = await db.select().from(backupRunsTable);
  assert.deepEqual(
    left.map((r) => r.id),
    ["r_kept"],
  );
});
