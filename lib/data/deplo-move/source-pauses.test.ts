import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_PUBLIC_URL = "https://old.example";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  deploMovePauses,
  deploMoves,
} from "../../db/schema/control-plane/deplo-move";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rebuildApp, startApp, stopApp } from "../apps/lifecycle";
import {
  wipeDatabase,
  redeployDatabase,
  restartDatabase,
  setDatabaseRunning,
} from "../databases/lifecycle";
import { redeploy, reloadApp } from "../deployments/stack-actions";
import { restartServerWorkloads } from "../servers/maintenance";
import { instanceFrozen } from "./freeze";
import { assertNotPausedForMove } from "./source-guard";
import { rerouteApp } from "../../deploy/build/reroute";
import { rerouteDatabase } from "../databases/stack";
import { rotateDatabasePassword } from "../databases/rotate-password";
import { setDatabaseMounts } from "../databases/mounts";
import { cancelMoveCode } from "./source";
import { deployments } from "../../db/schema/control-plane/deployments";
import { seedDeployment } from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";
import { appStoreUpdates } from "../../db/schema/control-plane/app-store";
import { seedInstall, seedUpdate } from "../app-store/app-store-test-helpers";
import { __setPauseTimingForTest, resumeLapsedPauses } from "./source-pauses";
import { moveHello } from "./source-api";
import { moveVolume } from "./source-streams";
import { movePause, moveResume } from "./source-workload";
import {
  MAIN,
  PAST,
  SRV,
  WEB,
  agent,
  asAdmin,
  copying,
  pauses,
  resetSourceFixture,
  seedMain,
  seedWeb,
  text,
  undoSourceFixture,
} from "./source-test-helpers";

let db: TestDb;
let pg: PGlite;
let dataDir: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  dataDir = mkdtempSync(join(tmpdir(), "deplo-move-source-"));
});

after(async () => {
  undoSourceFixture();
  __resetTestDb();
  await pg.close();
  rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => resetSourceFixture(db, pg, dataDir));

test("pause stops a running workload under a lease; a second pause only renews it", async () => {
  await seedWeb();
  await seedMain();
  const caller = await copying();
  agent.running.set("web", true);
  const first = await movePause(caller, WEB);
  assert.equal(first.wasRunning, true);
  assert.ok(Date.parse(first.leaseUntil) > Date.now() + 60_000);
  assert.deepEqual(agent.calls, ["stop:web"]);

  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  const again = await movePause(caller, WEB);
  assert.equal(again.wasRunning, true, "remembered, not re-read");
  assert.ok(Date.parse(again.leaseUntil) > Date.now());
  assert.deepEqual(agent.calls, ["stop:web"], "nothing stopped twice");

  assert.equal((await movePause(caller, MAIN)).wasRunning, false);
  assert.deepEqual(agent.calls, ["stop:web"], "a stopped database is left be");
  assert.equal(await instanceFrozen(), null);

  assert.deepEqual(await moveResume(caller, MAIN), { resumed: true });
  assert.deepEqual(await moveResume(caller, WEB), { resumed: true });
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  assert.deepEqual(await moveResume(caller, WEB), { resumed: false });
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  assert.equal((await pauses()).length, 0);
});

test("an app with a deploy under way is not lent: the deploy would start it under the copy", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await seedDeployment(db, {
    id: "dep_now",
    appId: WEB.id,
    serverId: SRV,
    status: "building",
  });
  await assert.rejects(movePause(caller, WEB), {
    status: 409,
    message: /being deployed/,
  });
  assert.deepEqual(agent.calls, [], "it was not even stopped");

  await db.update(deployments).set({ status: "ready" });
  agent.onStop = async () => {
    await db
      .update(deployments)
      .set({ status: "queued" })
      .where(eq(deployments.id, "dep_now"));
  };
  await assert.rejects(movePause(caller, WEB), /being deployed/);
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  assert.equal((await pauses()).length, 0);
});

test("an app being updated from the App Store is not lent", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await seedUpdate(db, WEB.id, { teamId: TEAM_A, serverId: SRV });
  await assert.rejects(movePause(caller, WEB), {
    status: 409,
    message: /being updated/,
  });
  await seedInstall(db, WEB.id, { createdAt: "2020-01-01T00:00:00.000Z" });
  await db.update(appStoreUpdates).set({
    status: "failed",
    phase: "restoring",
    objectKey: "store-updates/x",
  });
  await assert.rejects(movePause(caller, WEB), {
    status: 409,
    message: /Choose Go back/,
  });
  assert.deepEqual(agent.calls, []);
});

test("a lapsed lease starts the workload again, and only once", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  await resumeLapsedPauses();
  assert.deepEqual(agent.calls, ["stop:web"], "a live lease is kept");

  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  await resumeLapsedPauses();
  await resumeLapsedPauses();
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  assert.equal((await pauses()).length, 0);
  assert.deepEqual(await moveResume(caller, WEB), { resumed: false });
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
});

test("a resumed workload is never started again by the sweep", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  await moveResume(caller, WEB);
  await resumeLapsedPauses();
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
});

test("a workload that will not start stays for the next sweep", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  agent.failStart = true;
  await assert.rejects(moveResume(caller, WEB), {
    status: 409,
    message: /daemon is busy/,
  });
  assert.equal((await pauses()).length, 1, "back in the table, lapsed");
  await resumeLapsedPauses();
  assert.equal((await pauses()).length, 1);
  agent.failStart = false;
  await resumeLapsedPauses();
  assert.equal((await pauses()).length, 0);
  assert.equal(agent.running.get("web"), true);
});

test("every data step renews the lease of its workload", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  assert.equal(
    await text(moveVolume(caller, { ...WEB, volume: "deplo-web-data" })),
    "volume:deplo-web-data|end",
  );
  const [row] = await pauses();
  assert.ok(Date.parse(row.leaseUntil) > Date.now() + 60_000);
});

test("the lease keeps renewing while a long stream runs", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  agent.chunkDelayMs = 300;
  __setPauseTimingForTest({ renewMs: 20 });
  await movePause(caller, WEB);
  const stream = await moveVolume(caller, { ...WEB, volume: "deplo-web-data" });
  const it = stream.chunks[Symbol.asyncIterator]();
  await it.next();
  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  const pending = it.next();
  await new Promise((r) => setTimeout(r, 120));
  const [row] = await pauses();
  assert.ok(
    Date.parse(row.leaseUntil) > Date.now(),
    "renewed while the agent worked on the next chunk",
  );
  await pending;
  await it.return?.();
  stream.close();
});

test("a paused workload refuses every start, restart, deploy and redeploy until it is given back", async () => {
  await seedWeb();
  await seedMain();
  const caller = await copying();
  agent.running.set("web", true);
  agent.running.set("db-main", true);
  await movePause(caller, WEB);
  await movePause(caller, MAIN);
  agent.calls = [];

  const app =
    /^prj_web is paused while a copy of this Deplo reads its data\. Try again in a few minutes\.$/;
  for (const [what, attempt] of [
    ["start", () => startApp(WEB.id)],
    ["stop", () => stopApp(WEB.id)],
    ["redeploy", () => redeploy(WEB.id)],
    ["rebuild", () => rebuildApp(WEB.id)],
    ["reload", () => reloadApp(WEB.id)],
    [
      "a push or a deploy hook",
      () => startDeployment(WEB.id, { creator: "GitHub" }),
    ],
  ] as [string, () => Promise<unknown>][])
    await assert.rejects(asAdmin(attempt), { message: app }, what);

  const database = /^main is paused while a copy of this Deplo reads its data/;
  for (const [what, attempt] of [
    ["start", () => setDatabaseRunning(MAIN.id, true)],
    ["stop", () => setDatabaseRunning(MAIN.id, false)],
    ["restart", () => restartDatabase(MAIN.id)],
    ["redeploy", () => redeployDatabase(MAIN.id)],
    ["rebuild", () => wipeDatabase(MAIN.id)],
  ] as [string, () => Promise<unknown>][])
    await assert.rejects(asAdmin(attempt), { message: database }, what);
  for (const [what, attempt] of [
    [
      "a password rotation",
      async () => void (await rotateDatabasePassword(MAIN.id)),
    ],
    ["a mounts edit", () => setDatabaseMounts(MAIN.id, [])],
  ] as [string, () => Promise<unknown>][])
    await assert.rejects(asAdmin(attempt), { message: database }, what);
  assert.equal(await rerouteApp(WEB.id), "deferred", "a domain edit waits");
  assert.equal(await rerouteDatabase(MAIN.id), "deferred");

  const report = await asAdmin(() => restartServerWorkloads(SRV));
  assert.equal(report.skipped, 2, "a server restart leaves them to the copy");
  assert.deepEqual(agent.calls, [], "nothing reached the server");

  await moveResume(caller, WEB);
  await asAdmin(() => startApp(WEB.id));
  assert.deepEqual(agent.calls, ["start:web", "start:web"]);

  await assert.rejects(assertNotPausedForMove("database", MAIN.id));
  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  await assertNotPausedForMove("database", MAIN.id);
});

test("a second pause stops again whatever started it since", async () => {
  await seedWeb();
  await seedMain();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  agent.running.set("web", true);
  const again = await movePause(caller, WEB);
  assert.equal(again.wasRunning, true);
  assert.ok(Date.parse(again.leaseUntil) > Date.now() + 60_000);
  assert.deepEqual(agent.calls, ["stop:web", "stop:web"]);
  assert.equal(agent.running.get("web"), false);

  assert.equal((await movePause(caller, MAIN)).wasRunning, false);
  agent.running.set("db-main", true);
  assert.equal(
    (await movePause(caller, MAIN)).wasRunning,
    true,
    "started since, so it is started again when given back",
  );
  await moveResume(caller, MAIN);
  assert.deepEqual(agent.calls.slice(2), ["stop:db-main", "start:db-main"]);
});

test("a stop that outlasts its lease starts the workload again and refuses the pause", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  agent.onStop = async () => {
    await db.update(deploMovePauses).set({ leaseUntil: PAST });
    await resumeLapsedPauses();
  };
  await assert.rejects(movePause(caller, WEB), {
    status: 409,
    message: /^prj_web was started again while it was being paused/,
  });
  assert.deepEqual(agent.calls, ["stop:web", "start:web", "start:web"]);
  assert.equal(agent.running.get("web"), true, "never left stopped");
  assert.equal((await pauses()).length, 0);
});

test("a cancel during a start that then fails still leaves the sweep a row to retry", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  await db.update(deploMovePauses).set({ leaseUntil: PAST });
  agent.failStart = true;
  agent.onStart = () => asAdmin(() => cancelMoveCode());
  await resumeLapsedPauses();

  assert.deepEqual(agent.calls, ["stop:web", "start:web"], "started once");
  const [move] = await db.select().from(deploMoves);
  assert.equal(move.state, "cancelled");
  const [row] = await pauses();
  assert.ok(row, "kept for the sweep");
  assert.ok(Date.parse(row.leaseUntil) <= Date.now(), "and already lapsed");

  agent.failStart = false;
  await resumeLapsedPauses();
  assert.equal(agent.running.get("web"), true);
  assert.equal((await pauses()).length, 0);
  await assert.rejects(moveHello(caller), { status: 401 });
});
