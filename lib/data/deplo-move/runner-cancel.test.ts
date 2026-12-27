import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-move-"));

import { runWithIdentity } from "../../auth/request-context";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { seedApp } from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deploMoveWorkloads } from "../../db/schema/control-plane/deplo-move";
import { users } from "../../db/schema/control-plane/identity";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { instanceFrozen, invalidateFrozen } from "./freeze";
import {
  T0,
  WEB_IMAGE,
  agents,
  asAdmin,
  asCopiedAdmin,
  deploys,
  old,
  oldDeploGone,
  resetRunnerFixture,
  setDeployStatus,
  startedMove,
  undoRunnerFixture,
} from "./runner-test-helpers";
import { invalidateSchedulesPaused, schedulesPaused } from "./schedules";
import { cancelMove, retryMove, startMove } from "./target";
import { connectMove } from "./target-connect";
import { moveStatus } from "./target-status";
import {
  MOVE_CODE,
  NEW,
  OLD,
  SELF_IP,
  dumpOf,
  stepsCalled,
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

async function until(cond: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error("timed out waiting");
    await sleep(20);
  }
}

test("cancelling after the copy tears down what was deployed here, tells the old Deplo and wipes", async () => {
  old.fail.workload = { status: 409, error: "Not now.", id: "prj_web" };
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "failed");
  agents.calls.length = 0;

  await assert.rejects(() => cancelMove(id), /Unauthorized/);
  await db.insert(users).values({
    id: "user_member",
    email: "member@example.io",
    username: "member",
    name: "member",
    role: "member",
    isInstanceAdmin: false,
    avatarColor: "#abc",
    createdAt: T0,
    updatedAt: T0,
  });
  await assert.rejects(
    () =>
      runWithIdentity({ userId: "user_member", teamId: "team_src1" }, () =>
        cancelMove(id),
      ),
    /Only an instance admin can do that/,
  );
  assert.equal((await moveStatus(id))?.state, "failed", "nothing changed");
  assert.equal(stepsCalled(old).includes("cancel"), false);

  const status = await asCopiedAdmin(() => cancelMove(id));
  assert.equal(status.state, "cancelled");
  assert.equal(status.error, "");
  assert.equal(stepsCalled(old).at(-1), "cancel");
  assert.deepEqual(agents.calls.sort(), [
    "destroy:srv_self:db-main",
    "destroy:srv_self:site",
    "destroy:srv_self:web",
  ]);
  assert.equal((await db.select().from(users)).length, 0);
  assert.equal(await db.$count(appsTable), 0);
  assert.match(status.setupPath ?? "", /^\/setup\?key=.+/);
  assert.ok(
    (await db.select().from(serversTable)).some((s) => s.id === "srv_self"),
    "this Deplo's own servers stay",
  );
  invalidateSchedulesPaused();
  assert.equal(await schedulesPaused(), false);
  invalidateFrozen();
  assert.equal(await instanceFrozen(), null);
});

test("cancelling while the move runs stops it first", async () => {
  setDeployStatus("building");
  const preview = await asAdmin(() =>
    connectMove({ url: OLD, code: MOVE_CODE }),
  );
  await asAdmin(() => startMove(preview.id));
  await until(async () => deploys.length > 0);

  const status = await asCopiedAdmin(() => cancelMove(preview.id));
  assert.equal(status.state, "cancelled");
  assert.equal(stepsCalled(old).at(-1), "cancel");
  assert.ok(agents.calls.includes("destroy:srv_self:site"));
  assert.ok(
    agents.calls.includes("destroy:srv_self:web"),
    "web too, though it was never reached: removing nothing is harmless",
  );
  assert.equal((await db.select().from(users)).length, 0);
});

test("cancelling a move that never started keeps this Deplo's own account", async () => {
  const preview = await asAdmin(() =>
    connectMove({ url: OLD, code: MOVE_CODE }),
  );
  const status = await cancelMove(preview.id);
  assert.equal(status.state, "cancelled");
  assert.equal(stepsCalled(old).at(-1), "cancel");
  assert.equal((await db.select().from(users)).length, 1);
  assert.equal(status.setupPath, null);
});

test("a copy that never landed cannot wipe what was made here since", async () => {
  old.dump = dumpOf({}).slice(0, -1);
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "failed");
  await seedApp(db, {
    id: "prj_mine",
    slug: "mine",
    teamId: TEAM_A,
    serverId: "srv_self",
  });

  old.dump = dumpOf({});
  const calls = old.calls.length;
  await assert.rejects(
    () => retryMove(id),
    /already has apps, databases, teams or people of its own/,
  );
  assert.equal((await moveStatus(id))?.state, "failed");
  assert.equal(old.calls.length, calls, "nothing was asked for again");

  await assert.rejects(() => cancelMove(id), /Unauthorized/);
  const status = await asAdmin(() => cancelMove(id));
  assert.equal(status.state, "cancelled");
  assert.equal(status.setupPath, null);
  assert.equal(await db.$count(appsTable), 1);
  assert.equal((await db.select().from(users)).length, 1);
  assert.equal(stepsCalled(old).at(-1), "cancel");
});

test("cancelling when the old Deplo is unreachable still cancels here, and says so", async () => {
  const preview = await asAdmin(() =>
    connectMove({ url: OLD, code: MOVE_CODE }),
  );
  oldDeploGone();
  const status = await cancelMove(preview.id);
  assert.equal(status.state, "cancelled");
  assert.match(status.error, /cancel the move there too/);
});

test("cancelling after a retry tears down even what the retry had not reached yet", async () => {
  old.fail.pause = { status: 409, error: "Not now.", id: "prj_web" };
  const id = await startedMove();
  assert.equal(
    (await moveStatus(id))?.workloads.find((w) => w.id === "prj_web")?.state,
    "failed",
  );
  assert.ok(agents.calls.includes(`image:srv_self:${WEB_IMAGE}`));
  // Where a retry stopped before reaching them leaves them: waiting, though deployed here.
  await db
    .update(deploMoveWorkloads)
    .set({ state: "waiting", error: "" })
    .where(eq(deploMoveWorkloads.moveId, id));
  agents.calls.length = 0;

  await asCopiedAdmin(() => cancelMove(id));
  assert.deepEqual(agents.calls.sort(), [
    "destroy:srv_self:db-main",
    "destroy:srv_self:site",
    "destroy:srv_self:web",
  ]);
});
