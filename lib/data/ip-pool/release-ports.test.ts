import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import * as yaml from "js-yaml";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import {
  appPorts,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  IP_BIND_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "../servers/addresses";
import { renderCompose } from "../../deploy/build/compose-render";
import { rerouteApp } from "../../deploy/build/reroute";
import { commitOutcome } from "../../deploy/build/deployment-state";
import { decryptSecret } from "../../crypto";
import { __resetCooldowns } from "../../notify/cooldown";
import { __settleAlertsForTest } from "../../notify/dispatch";
import {
  captureFetch,
  type FetchCapture,
} from "../../notify/fetch-capture-test-helpers";
import type { AlertKey } from "../../types/notification";
import { saveNotificationChannel } from "../notifications";
import { rerouteDatabase } from "../databases/stack";
import { holdKeyedLock } from "../keyed-mutex";
import { canExposePorts } from "../../membership";
import { dedicatedIpHint } from "../quotas/quota";
import { setPoolAddress } from "./pool";
import { assignAddress, releaseAddress } from "./assign";

const STAFF = "user_staff";
const GONE = "203.0.113.40";
const LEFT = "203.0.113.41";
const PROFILE = Symbol.for("deplo.instance-profile");
const COMPOSE = `services:\n  api:\n    image: nginx\n    ports:\n      - "${GONE}:8080:80"\n      - "9000:9000"\n`;

let db: TestDb;
let pg: PGlite;
let deployed: Record<string, string> = {};
let rerouted: Record<string, string> = {};
let unreachable = new Set<string>();
let capture: FetchCapture | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: [IP_BIND_CAPABILITY, NETWORK_EGRESS_CAPABILITY],
        }),
        bindAddress: async () => ({}),
        unbindAddress: async () => ({}),
        setNetworkEgress: async () => ({}),
        readStack: async (slug: string) => {
          if (unreachable.has(slug)) throw new Error("server unreachable");
          return { exists: true, yaml: deployed[slug] ?? "services: {}\n" };
        },
        reroute: async (req: { slug: string; composeYaml: string }) => {
          rerouted[req.slug] = req.composeYaml;
          return { ok: true, error: "" };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  __setAgentAddressesForTest(async () => ["203.0.113.10"]);
});
after(async () => {
  __setAgentConnectorForTest();
  __resetAgentAddressesForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  unreachable = new Set();
  __resetCooldowns();
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table databases, server_ip_addresses, ip_assignments, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedApp(db, {
    id: "prj_web",
    slug: "web",
    source: "docker-image",
    repo: null,
    status: "active",
  });
  await db.insert(appPorts).values({
    appId: "prj_web",
    position: 0,
    portId: "p1",
    published: 15432,
    target: 5432,
    protocol: "tcp",
  });
  await seedApp(db, {
    id: "prj_stack",
    slug: "stack",
    source: "compose",
    status: "active",
    compose: COMPOSE,
  });
  await seedDatabase(db, {
    id: "db_main",
    name: "main",
    serverId: SERVER_1,
    exposedPublicly: true,
    exposedPort: 25432,
  });
  deployed = {
    web: renderCompose({
      network: `deplo-team-${TEAM_A}`,
      name: "deplo-web",
      image: "deplo/web:abc",
      port: 3000,
      appId: "prj_web",
      deployKey: "web",
      routes: [],
      env: {},
      injectPort: false,
      ports: [`${GONE}:15432:5432`],
    }),
  };
});

afterEach(() => {
  capture?.restore();
  capture = null;
});

const staff = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: STAFF, teamId: TEAM_B }, fn);
const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function give(address: string): Promise<string> {
  await staff(() => setPoolAddress(SERVER_1, address, "dedicated"));
  return staff(() =>
    assignAddress({ serverId: SERVER_1, address, teamId: TEAM_A }),
  );
}

async function release(id: string): Promise<void> {
  rerouted = {};
  await staff(() => releaseAddress(id));
}

const portsOf = (stack: string | undefined, service: string) =>
  (
    yaml.load(stack ?? "") as {
      services: Record<string, { ports?: unknown[] }>;
    }
  ).services[service]?.ports ?? [];

async function storedUnchanged(): Promise<void> {
  assert.equal((await db.select().from(appPorts)).length, 1);
  const [stack] = await db
    .select({ compose: appsTable.compose })
    .from(appsTable)
    .where(eq(appsTable.id, "prj_stack"));
  assert.equal(stack!.compose, COMPOSE);
  const [main] = await db
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.id, "db_main"));
  assert.equal(main!.exposedPublicly, true);
  assert.equal(main!.exposedPort, 25432);
}

test("releasing an address moves the ports onto the team's other address there, now", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  await release(gone);
  assert.deepEqual(portsOf(rerouted.web, "deplo-web"), [`${LEFT}:15432:5432`]);
  assert.deepEqual(portsOf(rerouted.stack, "api"), [
    `${LEFT}:8080:80`,
    `${LEFT}:9000:9000`,
  ]);
  assert.match(rerouted["db-main"] ?? "", new RegExp(`"${LEFT}:25432:5432"`));
  assert.ok(!Object.values(rerouted).some((y) => y.includes(GONE)));
  await storedUnchanged();
});

test("hosting: releasing the last address stops publishing the ports, keeps them saved, and says why", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await release(await give(GONE));
  assert.deepEqual(portsOf(rerouted.web, "deplo-web"), []);
  assert.deepEqual(portsOf(rerouted.stack, "api"), []);
  assert.ok(rerouted["db-main"], "the database was re-applied");
  assert.ok(!rerouted["db-main"]!.includes("25432"));
  await storedUnchanged();
  for (const id of ["prj_web", "db_main"])
    assert.equal(
      await asOwner(() => canExposePorts({ serverId: SERVER_1, id })),
      false,
    );
  assert.deepEqual(await dedicatedIpHint(TEAM_A, false), { upgradeUrl: null });
});

test("standard profile: releasing the last address puts the ports back on the server's addresses", async () => {
  await release(await give(GONE));
  assert.deepEqual(portsOf(rerouted.web, "deplo-web"), ["15432:5432"]);
  assert.deepEqual(portsOf(rerouted.stack, "api"), ["8080:80", "9000:9000"]);
  assert.match(rerouted["db-main"] ?? "", /"25432:5432"/);
  assert.ok(!Object.values(rerouted).some((y) => y.includes(GONE)));
  await storedUnchanged();
});

async function channels(alerts: AlertKey[]): Promise<void> {
  for (const [userId, teamId, host] of [
    [USER_1, TEAM_A, "customer"],
    [STAFF, TEAM_B, "staff"],
  ])
    await runWithIdentity({ userId, teamId }, () =>
      saveNotificationChannel(null, {
        kind: "webhook",
        name: "",
        enabled: true,
        url: `https://${host}/hook`,
        target: "",
        emailFrom: "",
        emailProvider: "resend",
        smtpHost: "",
        smtpPort: 587,
        smtpUser: "",
        alerts,
      }),
    );
  capture = captureFetch();
}

async function failedRelease(...slugs: string[]): Promise<string> {
  const gone = await give(GONE);
  await give(LEFT);
  unreachable = new Set(slugs);
  await release(gone);
  unreachable = new Set();
  return gone;
}

const giveToB = () =>
  staff(() =>
    assignAddress({ serverId: SERVER_1, address: GONE, teamId: TEAM_B }),
  );
const blockedBy = (name: RegExp) => (e: unknown) =>
  (e as { key?: string }).key === "servers.ipPool.portsLeftOn" &&
  name.test(String((e as { params?: { names?: string } }).params?.names));

test("hosting: a workload that cannot be re-applied does not stop the release; the staff hear of it, the team sees it", async () => {
  await channels(["ip_ports_not_moved"]);
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  const gone = await failedRelease("web");
  const [row] = await db
    .select()
    .from(ipAssignments)
    .where(eq(ipAssignments.id, gone));
  assert.ok(row!.releasedAt, "the release went through");
  assert.deepEqual(row!.portsLeftOn, { apps: ["prj_web"], databases: [] });
  assert.ok(rerouted.stack && rerouted["db-main"], "the others still moved");
  const [said] = await db
    .select()
    .from(activities)
    .where(eq(activities.messageKey, "teams.ipPortsNotMoved"));
  assert.equal(said?.teamId, TEAM_A);
  assert.match(said!.message, new RegExp(`prj_web.*${GONE}`));
  await __settleAlertsForTest();
  assert.deepEqual(
    capture!.calls.map((c) => new URL(c.url).hostname),
    ["staff"],
    "an instance alert: only the staff's team in hosting",
  );
  const sent = JSON.stringify(capture!.calls[0]!.body);
  assert.match(sent, new RegExp(GONE.replace(/\./g, "\\.")));
  assert.doesNotMatch(sent, /prj_web|prj_stack/, "no workload is named");
});

test("standard profile: every team hears of it, and no team reads another's workload names", async () => {
  await channels(["ip_ports_not_moved"]);
  await failedRelease("web");
  await __settleAlertsForTest();
  assert.deepEqual(capture!.calls.map((c) => new URL(c.url).hostname).sort(), [
    "customer",
    "staff",
  ]);
  for (const call of capture!.calls)
    assert.doesNotMatch(JSON.stringify(call.body), /prj_web|prj_stack/);
});

test("an App whose re-apply is deferred keeps the address held until it deploys", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  await db
    .update(appsTable)
    .set({ status: "queued" })
    .where(eq(appsTable.id, "prj_web"));
  await release(gone);
  assert.equal(rerouted.web, undefined, "a queued App is not re-applied now");
  const [row] = await db
    .select()
    .from(ipAssignments)
    .where(eq(ipAssignments.id, gone));
  assert.deepEqual(row!.portsLeftOn, { apps: ["prj_web"], databases: [] });
  await assert.rejects(giveToB(), blockedBy(/prj_web/));
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_web",
    status: "building",
  });
  await commitOutcome(
    "dpl_1",
    { kind: "app", appId: "prj_web", teamId: TEAM_A, name: "web", slug: "web" },
    { status: "ready" },
    {},
  );
  await giveToB();
});

test("a database is re-applied under its own lock, as Start and Redeploy are", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  const unlock = await holdKeyedLock("db_main");
  const done = release(gone).then(() => "done");
  let waited: unknown;
  let dbWhileHeld: string | undefined;
  try {
    waited = await Promise.race([
      done,
      new Promise((r) => setTimeout(() => r("waiting"), 1000)),
    ]);
    dbWhileHeld = rerouted["db-main"];
  } finally {
    unlock();
  }
  assert.equal(waited, "waiting");
  assert.ok(rerouted.web, "the Apps moved meanwhile");
  assert.equal(dbWhileHeld, undefined, "the database waits its turn");
  assert.equal(await done, "done");
  assert.match(rerouted["db-main"] ?? "", new RegExp(`"${LEFT}:25432:5432"`));
});

test("the address is given to nobody, with the reason, until each workload renders its ports again", async () => {
  await failedRelease("web", "db-main");
  await assert.rejects(giveToB(), blockedBy(/prj_web.*main|main.*prj_web/));
  assert.equal(await rerouteApp("prj_web"), "rerouted");
  await assert.rejects(giveToB(), blockedBy(/^main$/));
  assert.equal(await rerouteDatabase("db_main"), "rerouted");
  await giveToB();
});

test("a successful deploy of that App frees the address too", async () => {
  await failedRelease("web");
  await assert.rejects(giveToB(), blockedBy(/prj_web/));
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_web",
    status: "building",
  });
  await commitOutcome(
    "dpl_1",
    { kind: "app", appId: "prj_web", teamId: TEAM_A, name: "web", slug: "web" },
    { status: "ready" },
    {},
  );
  await giveToB();
});

test("a deleted workload no longer holds the address", async () => {
  await failedRelease("web");
  await assert.rejects(giveToB(), blockedBy(/prj_web/));
  await db.delete(appsTable).where(eq(appsTable.id, "prj_web"));
  await giveToB();
});

test("a public database's connection string follows the address on assign and release", async () => {
  const host = async () => {
    const [main] = await db
      .select({ conn: databasesTable.connectionStringEnc })
      .from(databasesTable)
      .where(eq(databasesTable.id, "db_main"));
    return /@([^:/]+):(\d+)\//.exec(decryptSecret(main!.conn))!.slice(1);
  };
  const [server] = (
    await pg.query(`select host from servers where id = '${SERVER_1}'`)
  ).rows as { host: string }[];
  const gone = await give(GONE);
  assert.deepEqual(await host(), [GONE, "25432"]);
  const left = await give(LEFT);
  assert.deepEqual(await host(), [GONE, "25432"], "the first address keeps it");
  await release(gone);
  assert.deepEqual(await host(), [LEFT, "25432"]);
  await release(left);
  assert.deepEqual(await host(), [server!.host, "25432"]);
});
