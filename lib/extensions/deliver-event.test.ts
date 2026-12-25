import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { serverTeams } from "../db/schema/control-plane/servers";
import { TEAM_A, TEAM_B } from "../data/identity-test-helpers";
import {
  __settleAlertsForTest,
  dispatchAlertNow,
  dispatchInstanceAlert,
  dispatchServerAlertNow,
  dispatchToTeams,
} from "../notify/dispatch";
import { __resetCooldowns } from "../notify/cooldown";
import { packDepx } from "./depx-test-helpers";
import { APP_A, install, seedInstance } from "./host/host-test-helpers";
import { stopHost } from "./host/process";

// Keeps what it is handed, so the test reads the payload back from its storage.
const depx = packDepx(
  {
    slug: "listener",
    permissions: [
      "storage.write",
      "events.subscribe: deployment.failed",
      "events.subscribe: server.offline",
      "events.subscribe: login.failed",
      "events.subscribe: team.usage_high",
      "events.subscribe: server.ip_ports_not_moved",
    ],
  },
  `const keep = (p) => { console.log("got " + JSON.stringify(p)); };
export const events = {
  "deployment.failed": keep, "server.offline": keep, "login.failed": keep,
  "team.usage_high": keep, "server.ip_ports_not_moved": keep,
};`,
);
const copy = { title: "Title for people", body: "Body for people", text: {} };

let db: TestDb;
let pg: PGlite;
let installationId: string;
let got: string[];
const log = console.log;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  console.log = log;
  stopHost();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db);
  __resetCooldowns();
  installationId = await install(depx);
  got = [];
  console.log = (...a: unknown[]) => void got.push(a.join(" "));
});

const payloads = async () => {
  await __settleAlertsForTest();
  return got
    .filter((l) => l.includes("got "))
    .map((l) => JSON.parse(l.slice(l.indexOf("got ") + 4)));
};

test("a subscribed event arrives once with ids only, though no channel is set up", async () => {
  await dispatchAlertNow({
    ...copy,
    teamId: TEAM_A,
    key: "deployment_failed",
    appId: APP_A,
  } as never);
  // Not subscribed.
  await dispatchAlertNow({
    ...copy,
    teamId: TEAM_A,
    key: "backup_failed",
  } as never);
  const [p, ...rest] = await payloads();
  assert.equal(rest.length, 0);
  assert.ok(Date.parse(p.at));
  assert.deepEqual(p, {
    event: "deployment.failed",
    at: p.at,
    teamId: TEAM_A,
    appId: APP_A,
    serverId: null,
  });
  const [run] = await db
    .select()
    .from(extensionRuns)
    .where(eq(extensionRuns.trigger, "event"));
  assert.deepEqual(
    [run.mainAction, run.teamId, run.failure],
    ["deployment.failed", TEAM_A, null],
  );
  const [first] = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id))
    .orderBy(asc(extensionDecisions.seq));
  assert.deepEqual(
    [first.action, first.decision],
    ["events.subscribe: deployment.failed", "allow"],
  );
});

test("an alert for many teams is one event, and a repeated one is none", async () => {
  await db.insert(serverTeams).values([
    { serverId: "srv_1", teamId: TEAM_A },
    { serverId: "srv_1", teamId: TEAM_B },
  ] as never);
  const offline = {
    ...copy,
    key: "server_offline",
    dedupe: { id: "srv_1", state: "offline" },
  } as never;
  await dispatchServerAlertNow("srv_1", offline);
  await dispatchServerAlertNow("srv_1", offline);
  await dispatchToTeams([TEAM_A, TEAM_B], {
    ...copy,
    key: "failed_logins",
  } as never);
  assert.deepEqual(
    (await payloads()).map((p) => [p.event, p.teamId, p.serverId]).sort(),
    [
      ["login.failed", null, null],
      ["server.offline", null, "srv_1"],
    ],
  );
});

test("a removed extension hears nothing", async () => {
  await db
    .update(extensionInstallations)
    .set({ status: "removed", removedAt: new Date().toISOString() })
    .where(eq(extensionInstallations.id, installationId));
  await dispatchAlertNow({
    ...copy,
    teamId: TEAM_A,
    key: "deployment_failed",
  } as never);
  assert.deepEqual(await payloads(), []);
});

test("team_usage_high reaches a subscribed extension with its team", async () => {
  await dispatchAlertNow({
    ...copy,
    teamId: TEAM_B,
    key: "team_usage_high",
  } as never);
  const [p, ...rest] = await payloads();
  assert.equal(rest.length, 0);
  assert.deepEqual(
    [p.event, p.teamId, p.serverId],
    ["team.usage_high", TEAM_B, null],
  );
});

test("ip_ports_not_moved reaches a subscribed extension with its server", async () => {
  dispatchInstanceAlert({
    ...copy,
    key: "ip_ports_not_moved",
    serverId: "srv_1",
  } as never);
  const [p, ...rest] = await payloads();
  assert.equal(rest.length, 0);
  assert.deepEqual(
    [p.event, p.teamId, p.serverId],
    ["server.ip_ports_not_moved", null, "srv_1"],
  );
});
