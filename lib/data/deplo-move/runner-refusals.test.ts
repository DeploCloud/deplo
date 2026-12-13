import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-move-"));

import { __resetTestDb, __setTestDb, getDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { seedApp } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { seedIdentity } from "../identity-test-helpers";
import { __setRestorerForTest, __waitForMoveForTest } from "./runner";
import {
  DB_VOLUME,
  agents,
  deploys,
  old,
  resetRunnerFixture,
  startedMove,
  undoRunnerFixture,
} from "./runner-test-helpers";
import { retryMove } from "./target";
import { moveStatus } from "./target-status";
import {
  NEW,
  SELF_IP,
  helloOf,
  stepsCalled,
  summary,
  tarGz,
  workloadInfo,
} from "./target-test-helpers";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_PUBLIC_URL = NEW;
  process.env.DEPLO_SERVER_IP = SELF_IP;
});

after(async () => {
  undoRunnerFixture();
  __resetTestDb();
  await pg.close();
  rmSync(process.env.DEPLO_DATA_DIR!, { recursive: true, force: true });
});

beforeEach(() => resetRunnerFixture(db, pg));

// A copy of the old Deplo with only these rows, on the servers the map sends them to.
function restoreOnly(
  seed: (serverOf: (oldServerId: string) => string) => Promise<void>,
) {
  __setRestorerForTest(async (lines, opts) => {
    for await (const line of lines) void line;
    await pg.exec(
      "truncate table memberships, membership_capabilities, users, teams cascade",
    );
    await seedIdentity(db, {
      teams: [
        { id: "team_src1", slug: "src1" },
        { id: "team_src2", slug: "src2" },
      ],
      users: [{ id: "user_src", teamId: "team_src1", role: "owner" }],
    });
    await seed((from) => opts.serverMap.get(from)!);
    const copied = { rows: 6, unreadable: 0 };
    await getDb().transaction((tx) => opts.commit!(tx, copied));
    return copied;
  });
}

const twoOldServers = (apps: number, databases: number) =>
  helloOf({
    servers: [
      summary({ id: "srv_web", name: "web", apps, databases }),
      summary({
        id: "srv_two",
        name: "two",
        address: "198.51.100.20",
        apps,
        databases,
      }),
    ],
  });

test("a second database at the same address on one server here is refused, never merged into the first", async () => {
  old.hello = twoOldServers(0, 1);
  old.workloads = {
    db_one: workloadInfo({
      kind: "database",
      id: "db_one",
      name: "main",
      slug: "db-main",
      volumes: [DB_VOLUME],
    }),
    db_two: workloadInfo({
      kind: "database",
      id: "db_two",
      name: "main",
      slug: "db-main",
      serverId: "srv_two",
      volumes: [DB_VOLUME],
    }),
  };
  restoreOnly(async (serverOf) => {
    await seedDatabase(db, {
      id: "db_one",
      teamId: "team_src1",
      serverId: serverOf("srv_web"),
      name: "main",
    });
    await seedDatabase(db, {
      id: "db_two",
      teamId: "team_src2",
      serverId: serverOf("srv_two"),
      name: "main",
    });
  });
  const id = await startedMove();

  const status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.deepEqual(
    status?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_one", "done", ""],
      [
        "db_two",
        "failed",
        "main, from another server, already uses the database address db-main on this-machine.",
      ],
    ],
  );
  assert.deepEqual(
    agents.calls.filter((c) => c.startsWith("reroute:")),
    ["reroute:srv_self:db-main"],
  );
  assert.equal(stepsCalled(old).includes("pause:db_two"), false);
});

test("a folder or pinned volume an app from another server already brought here is refused; one shared on its old server is not", async () => {
  old.hello = twoOldServers(2, 0);
  const shared = {
    volumes: ["shared-data"],
    hostPaths: [{ path: "/srv/shared", allowFile: true }],
  };
  old.workloads = {
    prj_a: workloadInfo({ kind: "app", id: "prj_a", slug: "a", ...shared }),
    prj_b: workloadInfo({
      kind: "app",
      id: "prj_b",
      slug: "b",
      serverId: "srv_two",
      hostPaths: shared.hostPaths,
    }),
    prj_c: workloadInfo({ kind: "app", id: "prj_c", slug: "c", ...shared }),
  };
  old.data = {
    "volume:shared-data": tarGz("a.txt", "a"),
    "hostpath:/srv/shared": tarGz("b.txt", "b"),
  };
  restoreOnly(async (serverOf) => {
    for (const [id, slug, from] of [
      ["prj_a", "a", "srv_web"],
      ["prj_b", "b", "srv_two"],
      ["prj_c", "c", "srv_web"],
    ])
      await seedApp(db, {
        id,
        slug,
        teamId: "team_src1",
        serverId: serverOf(from),
      });
  });
  const id = await startedMove();

  const refused =
    "prj_a, from another server, already uses the folder /srv/shared on this-machine.";
  assert.deepEqual(
    (await moveStatus(id))?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["prj_a", "done", ""],
      ["prj_b", "failed", refused],
      ["prj_c", "done", ""],
    ],
  );
  assert.deepEqual(
    deploys.map((d) => d.appId),
    ["prj_a", "prj_c"],
    "the refused one is never deployed onto the other's folder",
  );

  // A retry starts with nothing remembered: what holds the folder is read again from the old Deplo.
  const before = old.calls.length;
  await retryMove(id);
  await __waitForMoveForTest();
  assert.deepEqual(stepsCalled(old).slice(before), [
    "workload:prj_b",
    "workload:prj_a",
  ]);
  assert.equal(
    (await moveStatus(id))?.workloads.find((w) => w.id === "prj_b")?.error,
    refused,
  );
});

test("a folder inside one another app from another server already brought here is refused", async () => {
  old.hello = twoOldServers(2, 0);
  old.workloads = {
    prj_a: workloadInfo({
      kind: "app",
      id: "prj_a",
      slug: "a",
      hostPaths: [{ path: "/srv/data", allowFile: true }],
    }),
    prj_b: workloadInfo({
      kind: "app",
      id: "prj_b",
      slug: "b",
      serverId: "srv_two",
      hostPaths: [{ path: "/srv/data/y", allowFile: true }],
    }),
  };
  old.data = {
    "hostpath:/srv/data": tarGz("a.txt", "a"),
    "hostpath:/srv/data/y": tarGz("b.txt", "b"),
  };
  restoreOnly(async (serverOf) => {
    for (const [id, slug, from] of [
      ["prj_a", "a", "srv_web"],
      ["prj_b", "b", "srv_two"],
    ])
      await seedApp(db, {
        id,
        slug,
        teamId: "team_src1",
        serverId: serverOf(from),
      });
  });
  const id = await startedMove();

  assert.deepEqual(
    (await moveStatus(id))?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["prj_a", "done", ""],
      [
        "prj_b",
        "failed",
        "prj_a, from another server, already uses the folder /srv/data/y on this-machine.",
      ],
    ],
  );
});
