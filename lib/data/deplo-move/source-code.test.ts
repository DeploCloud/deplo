import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_PUBLIC_URL = "https://old.example";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { runWithIdentity } from "../../auth/request-context";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { schemaTag } from "../../deplo-move/schema-tag";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedApp } from "../app-graph-test-helpers";
import { instanceFrozen, invalidateFrozen } from "./freeze";
import { cancelMoveCode, createMoveCode, sourceMoveStatus } from "./source";
import { resumeLapsedPauses } from "./source-pauses";
import { moveCancel, moveDump, moveFinish, moveHello } from "./source-api";
import { movePause, moveWorkload } from "./source-workload";
import {
  MAIN,
  MEMBER,
  NEW,
  PAST,
  PEER,
  SRV,
  T0,
  WEB,
  agent,
  asAdmin,
  copying,
  drain,
  mint,
  pauses,
  resetSourceFixture,
  seedMain,
  seedWeb,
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

async function messages(): Promise<
  { teamId: string | null; message: string }[]
> {
  return db
    .select({ teamId: activities.teamId, message: activities.message })
    .from(activities);
}

async function inEveryTeam(message: string): Promise<void> {
  const teams = (await messages())
    .filter((m) => m.message === message)
    .map((m) => m.teamId)
    .sort();
  assert.deepEqual(teams, [TEAM_A, TEAM_B], `"${message}" once in every team`);
}

test("only an instance admin mints a move code", async () => {
  await assert.rejects(
    runWithIdentity({ userId: MEMBER, teamId: TEAM_B }, () => createMoveCode()),
    /instance admin/i,
  );
});

test("a fresh code is armed, hashed, and written to every team", async () => {
  const { code, expiresAt } = await asAdmin(() => createMoveCode());
  assert.match(code, /^dmove_[A-Za-z0-9_-]{32}$/);
  assert.ok(Date.parse(expiresAt) > Date.now() + 59 * 60_000);
  const [row] = await db.select().from(deploMoves);
  assert.equal(row.state, "armed");
  assert.notEqual(row.codeHash, code, "never stored in the clear");
  await inEveryTeam("Created a code to move this Deplo");
  const status = await asAdmin(() => sourceMoveStatus());
  assert.equal(status?.state, "armed");
  assert.equal(status?.expiresAt, expiresAt);
});

test("a new code replaces an unused one", async () => {
  const first = await mint();
  await moveHello(first);
  const second = await mint();
  assert.equal((await db.select().from(deploMoves)).length, 1);
  await assert.rejects(moveHello(first), { status: 401 });
  assert.equal((await moveHello(second)).state, "bound");
});

test("an armed code expires; a bound one does not", async () => {
  const caller = await mint();
  await db.update(deploMoves).set({ expiresAt: PAST });
  await assert.rejects(moveHello(caller), {
    status: 401,
    message: /expired/,
  });
  assert.equal(await asAdmin(() => sourceMoveStatus()), null);

  const fresh = await mint();
  await moveHello(fresh);
  await db.update(deploMoves).set({ expiresAt: PAST });
  assert.equal((await moveHello(fresh)).state, "bound");
});

test("the first hello binds the code to that Deplo and describes this one", async () => {
  await seedApp(db, { id: "prj_web", slug: "web", serverId: SRV });
  await seedMain();
  const caller = await mint();
  const hello = await moveHello(caller);
  assert.equal(hello.protocol, 6);
  assert.equal(hello.schema, schemaTag());
  assert.equal(hello.profile, "standard");
  assert.equal(hello.instance, instanceFingerprint());
  assert.equal(hello.panelUrl, "https://old.example");
  assert.equal(hello.state, "bound");
  assert.deepEqual(hello.counts, {
    teams: 2,
    users: 2,
    apps: 1,
    databases: 1,
    servers: 2,
  });
  const web = hello.servers.find((s) => s.id === SRV)!;
  assert.deepEqual(web, {
    id: SRV,
    name: "web-1",
    address: "192.0.2.10",
    role: "workloads",
    isPanelHost: false,
    enrolled: true,
    reachable: true,
    agentVersion: "1.2.3",
    apps: 1,
    databases: 1,
    databaseHosts: [{ id: MAIN.id, name: "main", host: "db-main" }],
  });
  const never = hello.servers.find((s) => s.id === "srv_never")!;
  assert.equal(never.enrolled, false);
  assert.equal(never.reachable, false);
  assert.deepEqual(never.databaseHosts, []);

  const [row] = await db.select().from(deploMoves);
  assert.equal(row.state, "bound");
  assert.equal(row.peerInstance, PEER);
  assert.equal(row.peerUrl, NEW, "stored as an origin");
});

test("a bound code refuses any other Deplo, and this one", async () => {
  const caller = await mint();
  await moveHello(caller);
  await assert.rejects(moveHello({ ...caller, peerInstance: "someone-else" }), {
    status: 403,
    message: /another Deplo/,
  });
  const self = await mint();
  await assert.rejects(
    moveHello({ ...self, peerInstance: instanceFingerprint() }),
    { status: 403 },
  );
});

test("the first dump starts the copy, once, and this Deplo is never paused", async () => {
  await seedWeb();
  const caller = await mint();
  await moveHello(caller);
  await assert.rejects(moveWorkload(caller, WEB), {
    status: 409,
    message: /has not started/,
  });
  assert.deepEqual(await drain(await moveDump(caller)), [
    '{"kind":"begin"}',
    '{"kind":"end"}',
  ]);
  await drain(await moveDump(caller));
  assert.equal((await db.select().from(deploMoves))[0].state, "copying");
  await inEveryTeam(`Copying this Deplo to ${NEW}`);
  assert.equal(await instanceFrozen(), null);
  assert.equal((await asAdmin(() => sourceMoveStatus()))?.state, "copying");
  await assert.rejects(
    asAdmin(() => createMoveCode()),
    /Cancel it first/,
  );
});

test("cancel starts every paused workload again and keeps only a record of the copy", async () => {
  await seedWeb();
  await seedMain();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  await movePause(caller, MAIN);
  assert.deepEqual(await moveCancel(caller), { ok: true });
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  const [record] = await db.select().from(deploMoves);
  assert.equal(record.state, "cancelled");
  assert.equal(record.codeHash, null);
  assert.equal(await asAdmin(() => sourceMoveStatus()), null);
  assert.equal((await pauses()).length, 0);
  await inEveryTeam(`Cancelled copying this Deplo to ${NEW}`);
  await assert.rejects(moveHello(caller), { status: 401 });
});

test("an admin's cancel whose workload will not start keeps it for the sweep", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  agent.failStart = true;
  await asAdmin(() => cancelMoveCode());
  const [row] = await db.select().from(deploMoves);
  assert.equal(row.state, "cancelled");
  assert.equal(await asAdmin(() => sourceMoveStatus()), null);
  await assert.rejects(moveHello(caller), { status: 401 });
  await inEveryTeam(`Cancelled copying this Deplo to ${NEW}`);

  const next = await mint();
  assert.equal((await moveHello(next)).state, "bound");
  agent.failStart = false;
  await resumeLapsedPauses();
  assert.equal(agent.running.get("web"), true);
  assert.deepEqual(
    (await db.select().from(deploMoves)).map((m) => m.state).sort(),
    ["bound", "cancelled"],
    "a copy that started stays on record",
  );
});

test("cancelling an unused code says so", async () => {
  await mint();
  await asAdmin(() => cancelMoveCode());
  assert.equal((await db.select().from(deploMoves)).length, 0);
  await inEveryTeam("Cancelled the code to move this Deplo");
});

test("finish ends the copy: the code stops working and a new one can be made", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  await movePause(caller, WEB);
  assert.deepEqual(await moveFinish(caller), { state: "done" });
  assert.deepEqual(agent.calls, ["stop:web", "start:web"]);
  assert.equal((await pauses()).length, 0);
  assert.deepEqual(await moveFinish(caller), { state: "done" }, "idempotent");
  await inEveryTeam(`Copied this Deplo to ${NEW}`);

  for (const step of [
    () => moveHello(caller),
    () => moveWorkload(caller, WEB),
    () => movePause(caller, WEB),
    () => moveCancel(caller),
  ])
    await assert.rejects(step(), { status: 409, message: /already finished/ });

  await asAdmin(() => cancelMoveCode());
  const status = await asAdmin(() => sourceMoveStatus());
  assert.equal(status?.state, "done");
  assert.equal(status?.peerUrl, NEW);
  assert.ok(status?.finishedAt);

  await mint();
  assert.deepEqual(
    (await db.select().from(deploMoves)).map((m) => m.state).sort(),
    ["armed", "done"],
    "a finished copy stays on record",
  );
});

test("this Deplo cannot make a code while a copy lands in it", async () => {
  await db.insert(deploMoves).values({
    id: "dmv_in",
    side: "target",
    state: "copying",
    peerUrl: "https://older.example",
    startedBy: "Ada",
    createdAt: T0,
    updatedAt: T0,
  });
  invalidateFrozen();
  await assert.rejects(
    asAdmin(() => createMoveCode()),
    /being copied here from https:\/\/older\.example/,
  );
});
