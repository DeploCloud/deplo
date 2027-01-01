import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import {
  suspensionRunning,
  teams,
} from "../../db/schema/control-plane/identity";
import { MANAGED_CEILING, SINGLE_APP_CEILING } from "../../capabilities";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { withKeyedLock } from "../keyed-mutex";
import { readTeamCeiling } from "../team-lifecycle/ceiling";
import { lifecycleLock, teamState } from "../team-lifecycle/suspension";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { seedProfile } from "./instance-test-helpers";
import { teamActions } from "./teams";

const STAFF = "user_staff";
const ANNA = { id: STAFF, name: "Anna" };
const run = runner(teamActions);

let db: TestDb;
let pg: PGlite;
let calls: string[] = [];
let agent: "answers" | "waits" | "fails" = "answers";
let release = () => {};
let held = Promise.resolve();

async function stack(call: string) {
  calls.push(call);
  if (agent === "waits") await held;
  if (agent === "fails") throw new Error("the server is offline");
  return { ok: true, error: "" };
}

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        stopStack: (key: string) => stack(`stop ${key}`),
        startStack: (key: string) => stack(`start ${key}`),
        readStack: async () => ({ exists: false, yaml: "" }),
        listInstances: async () => [],
        reroute: () => stack("reroute"),
        hello: async () => ({ capabilities: [] }),
        close() {},
      }) as unknown as AgentConnection,
  );
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  calls = [];
  agent = "answers";
  held = new Promise((done) => (release = done));
  await truncateAll(pg);
  await seedProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await seedServer(db, "srv_1", { provisioned: true });
  await seedApp(db, { id: "prj_live", slug: "live", status: "active" });
  await seedDatabase(db, { id: "db_live", name: "pg", status: "running" });
});

// What an answered action still does ends when it gives the team's lock back.
const settled = () => withKeyedLock(lifecycleLock(TEAM_A), async () => {});
const sorted = (caps: readonly string[]) => [...caps].sort();
const ceilingOf = async (teamId: string) =>
  sorted((await readTeamCeiling(teamId))!);
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const log = async (teamId: string) =>
  (await db.select().from(activities).where(eq(activities.teamId, teamId))).map(
    (a) => [a.messageKey, a.actor, a.actorUserId, a.actorExtension],
  );

test("every team action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(teamActions, { admin: STAFF, teamId: TEAM_B }));

test("teams.provision makes the customer the owner and leaves the caller's team alone", async () => {
  const before = await db.select().from(memberships);
  const made = await run(
    "teams.provision",
    {
      name: "Acme",
      ownerUserId: USER_1,
      preset: "one_app",
      deleteWhenEmpty: true,
      serverId: "srv_1",
    },
    ANNA,
  );
  assert.equal(made.slug, "acme");
  const [team] = await db.select().from(teams).where(eq(teams.id, made.teamId));
  assert.equal(team!.founderUserId, USER_1);
  assert.equal(team!.deleteWhenEmpty, true);
  assert.equal(team!.plannedServerId, "srv_1");
  assert.deepEqual(await ceilingOf(made.teamId), sorted(SINGLE_APP_CEILING));
  const added = (await db.select().from(memberships)).filter(
    (m) => !before.some((b) => b.id === m.id),
  );
  assert.deepEqual(
    added.map((m) => [m.userId, m.teamId, m.role]),
    [[USER_1, made.teamId, "owner"]],
  );
  assert.deepEqual(await log(made.teamId), [
    ["teams.created", "Anna", STAFF, "hosting"],
  ]);
});

test("teams.provision that fails halfway leaves no team", async () => {
  const count = await db.$count(teams);
  const provision = (ownerUserId: string) =>
    run("teams.provision", {
      name: "Acme",
      ownerUserId,
      preset: "managed",
      deleteWhenEmpty: false,
    });
  await pg.exec(
    "alter table team_ceilings add constraint no_ceiling check (false) not valid",
  );
  try {
    await assert.rejects(provision(USER_1));
  } finally {
    await pg.exec("alter table team_ceilings drop constraint no_ceiling");
  }
  await assert.rejects(
    provision("user_nobody"),
    refusal("account.userNotFound"),
  );
  assert.equal(await db.$count(teams), count);
  const { teamId } = await provision(USER_1);
  assert.deepEqual(await ceilingOf(teamId), sorted(MANAGED_CEILING));
});

test("teams.suspend answers before anything has stopped, then stops it all", async () => {
  agent = "waits";
  assert.deepEqual(
    await run("teams.suspend", { teamId: TEAM_A, reason: "unpaid" }, ANNA),
    { accepted: true },
  );
  assert.ok((await teamState(TEAM_A)).suspendedAt);
  const status = async () =>
    (await db.select().from(apps).where(eq(apps.id, "prj_live")))[0]!.status;
  assert.equal(await status(), "active");
  release();
  await settled();
  assert.deepEqual(calls.sort(), ["stop db-pg", "stop live"]);
  assert.equal(await status(), "idle");
  assert.deepEqual(await log(TEAM_A), [
    ["teams.suspended", "Anna", STAFF, "hosting"],
  ]);
});

test("what did not stop after the answer is in pendingStops", async () => {
  agent = "fails";
  assert.deepEqual(await run("teams.suspend", { teamId: TEAM_A }), {
    accepted: true,
  });
  await settled();
  const [team] = await run("instance.teams.read", { teamId: TEAM_A });
  assert.deepEqual(team!.pendingStops.sort(), ["pg", "prj_live"]);
  assert.deepEqual(team!.apps![0]!.pendingStops, ["prj_live"]);
});

test("a failure after the answer is logged, never thrown", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  await pg.exec(
    "alter table suspension_running rename column stop_error to gone",
  );
  try {
    await db
      .update(teams)
      .set({ suspendedAt: "2026-12-01T00:00:00.000Z" })
      .where(eq(teams.id, TEAM_A));
    assert.deepEqual(await run("teams.reactivate", { teamId: TEAM_A }), {
      accepted: true,
    });
    await settled();
    await new Promise(setImmediate);
  } finally {
    await pg.exec(
      "alter table suspension_running rename column gone to stop_error",
    );
  }
  assert.match(
    String(error.mock.calls[0]?.arguments[0]),
    /teams\.reactivate of team_a/,
  );
});

test("teams.reactivate answers before the Apps are up, then starts what ran", async () => {
  await run("teams.suspend", { teamId: TEAM_A });
  await settled();
  calls = [];
  agent = "waits";
  assert.deepEqual(await run("teams.reactivate", { teamId: TEAM_A }), {
    accepted: true,
  });
  assert.equal((await teamState(TEAM_A)).suspendedAt, null);
  assert.equal(await db.$count(suspensionRunning), 2);
  release();
  await settled();
  assert.deepEqual(calls, ["reroute", "start live"]);
  assert.equal(await db.$count(suspensionRunning), 0);
});

test("teams.close answers with its date before anything has stopped, and keeps it", async () => {
  agent = "waits";
  const closing = await run("teams.close", { teamId: TEAM_A, graceDays: 3 });
  assert.equal(closing.accepted, true);
  const days = (Date.parse(closing.closesAt) - Date.now()) / 86_400_000;
  assert.ok(days > 2.99 && days <= 3, String(days));
  const state = await teamState(TEAM_A);
  assert.equal(state.terminateAfter, closing.closesAt);
  assert.ok(state.suspendedAt);
  release();
  await settled();
  assert.deepEqual(calls.sort(), ["stop db-pg", "stop live"]);
  assert.deepEqual(
    await run("teams.close", { teamId: TEAM_A, graceDays: 30 }),
    closing,
  );
  assert.deepEqual(await run("teams.cancel_close", { teamId: TEAM_A }), {
    accepted: true,
  });
  const after = await teamState(TEAM_A);
  assert.equal(after.terminateAfter, null);
  assert.ok(after.suspendedAt, "a cancelled closure stays suspended");
});

test("teams.close never takes an instance admin's last team, whoever asks", async () => {
  const close = (teamId: string, clicker?: typeof ANNA) =>
    run("teams.close", { teamId, graceDays: 0 }, clicker);
  const other = { id: USER_1, name: "Someone else" };
  for (const clicker of [undefined, ANNA, other]) {
    await assert.rejects(
      close(TEAM_B, clicker),
      refusal("teams.closing.adminOnlyTeam"),
    );
    const state = await teamState(TEAM_B);
    assert.deepEqual([state.suspendedAt, state.terminateAfter], [null, null]);
  }
  const { teamId } = await run("teams.provision", {
    name: "Bought by staff",
    ownerUserId: STAFF,
    preset: "managed",
    deleteWhenEmpty: false,
  });
  assert.ok((await close(teamId)).accepted, "staff may buy and leave too");
  await assert.rejects(
    close(TEAM_B),
    refusal("teams.closing.adminOnlyTeam"),
    "a team on its way out does not count",
  );
});

test("a refusal comes back at once, and nothing has changed", async () => {
  for (const action of [
    "teams.suspend",
    "teams.reactivate",
    "teams.close",
    "teams.cancel_close",
  ] as const)
    await assert.rejects(
      run(action, { teamId: "team_nobody" }),
      refusal("teams.notFound"),
      action,
    );
  await run("teams.close", { teamId: TEAM_A });
  await settled();
  calls = [];
  await assert.rejects(
    run("teams.reactivate", { teamId: TEAM_A }),
    refusal("teams.closing.cancelFirst"),
  );
  assert.ok((await teamState(TEAM_A)).suspendedAt);
  assert.deepEqual(calls, []);
});

test("teams.suspend again replaces, keeps or removes the link to pay, and stops nothing", async () => {
  const link = async () => (await teamState(TEAM_A)).suspendedPayUrl;
  const suspend = (payUrl?: string | null) =>
    run("teams.suspend", { teamId: TEAM_A, payUrl });
  await suspend("https://pay.example.com/a");
  await settled();
  calls = [];
  for (const [given, stored] of [
    [undefined, "https://pay.example.com/a"],
    ["https://pay.example.com/b", "https://pay.example.com/b"],
    [null, null],
  ] as const) {
    assert.deepEqual(await suspend(given), { accepted: true });
    assert.equal(await link(), stored);
  }
  assert.deepEqual(calls, []);
});

test("teams.quota over the server's room is refused with its reason", async () => {
  await assert.rejects(
    run("teams.quota", { teamId: TEAM_A, quota: { memoryMb: 1_000_000 } }),
    (e: { key?: string; message: string }) =>
      e.key!.startsWith("teams.quota.") && e.message.length > 0,
  );
  const quota = await run("teams.quota", {
    teamId: TEAM_A,
    quota: { memoryMb: 1024, maxApps: 2 },
  });
  assert.deepEqual(
    [quota!.memoryMb, quota!.maxApps, quota!.diskGb],
    [1024, 2, null],
  );
  assert.equal(await run("teams.quota", { teamId: TEAM_A, quota: null }), null);
});

test("teams.rename, teams.ceiling and teams.smtp write what they were given", async () => {
  assert.equal(
    await run("teams.rename", { teamId: TEAM_A, name: "Acme" }),
    null,
  );
  await run("teams.ceiling", { teamId: TEAM_A, preset: "one_app" });
  assert.deepEqual(await ceilingOf(TEAM_A), sorted(SINGLE_APP_CEILING));
  assert.deepEqual(await run("teams.smtp", { teamId: TEAM_A, open: true }), {
    notApplied: [],
  });
  const [team] = await run("instance.teams.read", { teamId: TEAM_A });
  assert.deepEqual([team!.name, team!.smtpOpen], ["Acme", true]);
  await run("teams.ceiling", { teamId: TEAM_A, preset: null });
  assert.equal(await readTeamCeiling(TEAM_A), null);
});

/** Runs `fn` and counts the rows the database handed back. */
async function rowsRead<T>(fn: () => Promise<T>) {
  const query = pg.query;
  let rows = 0;
  pg.query = (async (...args: Parameters<typeof query>) => {
    const answer = await query.apply(pg, args);
    rows += answer.rows.length;
    return answer;
  }) as typeof query;
  try {
    return { result: await fn(), rows };
  } finally {
    pg.query = query;
  }
}

test("instance.teams.read pages and names state, owner, quota and ceiling", async () => {
  await run("teams.quota", { teamId: TEAM_A, quota: { maxApps: 1 } });
  await db.update(teams).set({ name: "Same", founderUserId: null });
  await db
    .update(teams)
    .set({ founderUserId: USER_1 })
    .where(eq(teams.id, TEAM_A));
  const page = (offset: number) =>
    run("instance.teams.read", { limit: 1, offset });
  await run("teams.ceiling", { teamId: TEAM_B, preset: "one_app" });
  const { result, rows } = await rowsRead(() => page(0));
  assert.equal(result.length, 1);
  assert.ok(rows < SINGLE_APP_CEILING.length, "not the other team's ceiling");
  const alone = await rowsRead(() =>
    run("instance.teams.read", { teamId: TEAM_A }),
  );
  assert.ok(alone.rows < SINGLE_APP_CEILING.length, String(alone.rows));
  const [first, second, third] = await Promise.all([page(0), page(1), page(2)]);
  assert.deepEqual(sorted(second![0]!.ceiling!), sorted(SINGLE_APP_CEILING));
  assert.deepEqual([first![0]!.id, second![0]!.id], [TEAM_A, TEAM_B]);
  assert.deepEqual(third, []);
  assert.deepEqual(Object.keys(first![0]!).sort(), [
    "appCount",
    "ceiling",
    "closesAt",
    "databaseCount",
    "deleteWhenEmpty",
    "id",
    "memberCount",
    "name",
    "ownerUserId",
    "pendingStops",
    "quota",
    "slug",
    "smtpOpen",
    "suspendedAt",
    "suspendedPayUrl",
    "suspendedReason",
  ]);
  assert.equal(first![0]!.ownerUserId, USER_1);
  assert.equal(second![0]!.ownerUserId, null);
  assert.equal(first![0]!.quota!.maxApps, 1);

  const [one, ...rest] = await run("instance.teams.read", { teamId: TEAM_A });
  assert.deepEqual(rest, []);
  assert.deepEqual(one!.apps, [
    {
      id: "prj_live",
      name: "prj_live",
      slug: "live",
      url: one!.apps![0]!.url,
      serverId: "srv_1",
      status: "running",
      suspendedAt: null,
      suspendedReason: null,
      suspendedPayUrl: null,
      closesAt: null,
      pendingStops: [],
    },
  ]);
  await assert.rejects(
    run("instance.teams.read", { teamId: "team_nobody" }),
    refusal("teams.notFound"),
  );
});
