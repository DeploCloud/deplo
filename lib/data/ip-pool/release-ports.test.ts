import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import * as yaml from "js-yaml";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { getDb, __setTestDb, __resetTestDb } from "../../db/client";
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
  REROUTE_SERVICES_CAPABILITY,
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
import {
  stackComesBackAlone,
  stackPublishesOn,
} from "../../deploy/build/stack-yaml";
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
import { restartDatabase } from "../databases/lifecycle";
import { insertDomain } from "../app-graph-load";
import { uniqueAutoDomainName } from "../domains/hostname-claim";
import { rerouteDatabase } from "../databases/stack";
import { holdKeyedLock } from "../keyed-mutex";
import { canExposePorts } from "../../membership";
import { suspendApp } from "../team-lifecycle/app-suspension";
import { reactivateTeam, suspendTeam } from "../team-lifecycle/suspension";
import { retryPendingStops } from "../team-lifecycle/sweep";
import { dedicatedIpHint } from "../quotas/quota";
import { setPoolAddress } from "./pool";
import { assignAddress, releaseAddress } from "./assign";
import { portsMovedOff } from "./binding";

const STAFF = "user_staff";
const SERVER_2 = "srv_2";
const GONE = "203.0.113.40";
const LEFT = "203.0.113.41";
const PROFILE = Symbol.for("deplo.instance-profile");
const COMPOSE = `services:\n  api:\n    image: nginx\n    ports:\n      - "${GONE}:8080:80"\n      - "9000:9000"\n`;

let db: TestDb;
let pg: PGlite;
let deployed: Record<string, string> = {};
let rerouted: Record<string, string> = {};
let unreachable = new Set<string>();
let neverDeployed = new Set<string>();
let stopRefused = new Set<string>();
let upFails = new Set<string>();
let agentCapabilities: string[] = [];
let broughtUp: { slug: string; services?: string[] }[] = [];
let calls: string[] = [];
let capture: FetchCapture | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: agentCapabilities,
        }),
        bindAddress: async () => ({}),
        unbindAddress: async () => ({}),
        setNetworkEgress: async () => ({}),
        readStack: async (slug: string) => {
          if (unreachable.has(slug)) throw new Error("server unreachable");
          if (neverDeployed.has(slug)) return { exists: false, yaml: "" };
          return { exists: true, yaml: deployed[slug] ?? "services: {}\n" };
        },
        stopStack: async (slug: string) => {
          calls.push(`stop ${slug}`);
          return stopRefused.has(slug)
            ? { ok: false, error: "the daemon is busy" }
            : { ok: true, error: "" };
        },
        startStack: async (slug: string) => {
          calls.push(`start ${slug}`);
          return { ok: true, error: "" };
        },
        reroute: async (req: {
          slug: string;
          composeYaml: string;
          services?: string[];
        }) => {
          calls.push(`reroute ${req.slug}`);
          broughtUp.push({ slug: req.slug, services: req.services });
          // The agent saves the file first, and keeps it when the stack does not come up.
          deployed[req.slug] = req.composeYaml;
          if (upFails.has(req.slug))
            return { ok: false, error: "no such image" };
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
  neverDeployed = new Set();
  stopRefused = new Set();
  upFails = new Set();
  agentCapabilities = [IP_BIND_CAPABILITY, NETWORK_EGRESS_CAPABILITY];
  broughtUp = [];
  calls = [];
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
    startedAt: new Date().toISOString(),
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
    startedAt: new Date().toISOString(),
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

const markOf = async (id: string) =>
  (
    await db
      .select({ left: ipAssignments.portsLeftOn })
      .from(ipAssignments)
      .where(eq(ipAssignments.id, id))
  )[0]!.left;

const onlyWeb = { apps: ["prj_web"], databases: [] };

const setWeb = (patch: Partial<typeof appsTable.$inferInsert>) =>
  db.update(appsTable).set(patch).where(eq(appsTable.id, "prj_web"));

const runningStack = (restart: string) =>
  [
    "services:",
    "  api:",
    "    image: nginx",
    `    restart: ${restart}`,
    "    ports:",
    `      - "${GONE}:8080:80"`,
    "  worker:",
    "    image: nginx",
    "    restart: unless-stopped",
    "",
  ].join("\n");

for (const profile of ["standard", "hosting"])
  test(`${profile}: a suspended team's stopped Apps do not hold the address, and come back whole without it`, async () => {
    await channels(["ip_ports_not_moved"]);
    if (profile === "hosting")
      (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
    deployed.stack = runningStack("unless-stopped");
    const gone = await give(GONE);
    await give(LEFT);
    assert.deepEqual(await staff(() => suspendTeam(TEAM_A)), { failed: [] });
    await release(gone);
    assert.deepEqual(rerouted, {}, "nothing suspended is brought up");
    assert.equal(await markOf(gone), null);
    await __settleAlertsForTest();
    assert.deepEqual(capture!.calls, []);
    await giveToB();

    calls = [];
    assert.deepEqual(await staff(() => reactivateTeam(TEAM_A)), { failed: [] });
    assert.deepEqual(portsOf(rerouted.web, "deplo-web"), [
      `${LEFT}:15432:5432`,
    ]);
    assert.deepEqual(portsOf(rerouted.stack, "api"), [
      `${LEFT}:8080:80`,
      `${LEFT}:9000:9000`,
    ]);
    assert.ok(!Object.values(rerouted).some((y) => y.includes(GONE)));
    for (const slug of ["web", "stack"])
      assert.deepEqual(
        calls.filter((c) => c.endsWith(` ${slug}`)),
        [`reroute ${slug}`, `start ${slug}`],
        "the services the re-render left alone start too",
      );
  });

for (const restart of ["always", "unless-stopped"])
  test(`a stopped App whose stack says restart: ${restart} ${restart === "always" ? "holds" : "frees"} the address`, async () => {
    deployed.stack = runningStack(restart);
    await db
      .update(appsTable)
      .set({ status: "idle" })
      .where(eq(appsTable.id, "prj_stack"));
    const gone = await give(GONE);
    await release(gone);
    if (restart === "always") {
      assert.deepEqual(await markOf(gone), {
        apps: ["prj_stack"],
        databases: [],
      });
      await assert.rejects(giveToB(), blockedBy(/^prj_stack$/));
    } else {
      assert.equal(await markOf(gone), null);
      await giveToB();
    }
  });

test("a never-deployed App with saved ports holds nothing", async () => {
  neverDeployed.add("web");
  await setWeb({ status: "idle" });
  const gone = await give(GONE);
  await release(gone);
  assert.equal(await markOf(gone), null);
  await giveToB();
});

test("a stopped App whose stack names no image cannot be rendered, so it holds the address", async () => {
  deployed.web = runningStack("unless-stopped");
  await db.delete(appPorts);
  await setWeb({ status: "idle" });
  const gone = await give(GONE);
  await release(gone);
  assert.deepEqual(await markOf(gone), onlyWeb);
});

test("a stopped App whose server does not answer holds the address", async () => {
  await setWeb({ status: "idle" });
  assert.deepEqual(await markOf(await failedRelease("web")), onlyWeb);
});

test("an App its suspension could not stop holds the address, and the release does not bring it up", async () => {
  stopRefused.add("web");
  const gone = await give(GONE);
  await give(LEFT);
  const { failed } = await staff(() => suspendTeam(TEAM_A));
  assert.deepEqual(
    failed.map((f) => f.name),
    ["prj_web"],
  );
  await release(gone);
  assert.equal(rerouted.web, undefined);
  assert.deepEqual(await markOf(gone), onlyWeb);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
});

test("an App moving to another server holds the address until its old stack is gone", async () => {
  await seedServer(db, SERVER_2, { provisioned: true });
  await setWeb({ serverId: SERVER_2, migrateFromServerId: SERVER_1 });
  const gone = await give(GONE);
  await release(gone);
  assert.deepEqual(await markOf(gone), onlyWeb);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  await portsMovedOff("apps", "prj_web");
  assert.deepEqual(
    await markOf(gone),
    onlyWeb,
    "a render on the new server says nothing of the old one",
  );
  await setWeb({ migrateFromServerId: null });
  await portsMovedOff("apps", "prj_web");
  assert.equal(await markOf(gone), null);
});

for (const w of [
  {
    what: "an App",
    slug: "web",
    id: "prj_web",
    again: () => rerouteApp("prj_web"),
  },
  {
    what: "a database",
    slug: "db-main",
    id: "db_main",
    again: () => rerouteDatabase("db_main"),
  },
])
  test(`${w.what} whose re-apply saved the stack and then failed holds the address until one really succeeds`, async () => {
    const gone = await give(GONE);
    await give(LEFT);
    upFails.add(w.slug);
    await release(gone);
    const held = {
      apps: w.slug === "web" ? [w.id] : [],
      databases: w.slug === "web" ? [] : [w.id],
    };
    assert.ok(!deployed[w.slug]!.includes(GONE), "the file is the new one");
    assert.deepEqual(await markOf(gone), held);

    calls = [];
    await assert.rejects(w.again());
    assert.deepEqual(calls, [`reroute ${w.slug}`]);
    assert.deepEqual(await markOf(gone), held);
    await assert.rejects(giveToB(), { key: "servers.ipPool.portsLeftOn" });

    upFails.clear();
    calls = [];
    assert.equal(await w.again(), "rerouted");
    assert.deepEqual(calls, [`reroute ${w.slug}`]);
    await giveToB();
    calls = [];
    assert.equal(await w.again(), "unchanged");
    assert.deepEqual(calls, [], "with no mark, nothing is brought up");
  });

const TWO_SERVICES = `services:\n  api:\n    image: nginx\n    ports:\n      - "8080:80"\n  site:\n    image: nginx\n`;

async function autoDomain(appId: string, slug: string, service?: string) {
  await insertDomain(getDb(), {
    id: `dom_${slug}`,
    appId,
    name: await uniqueAutoDomainName(slug, "10.0.0.1"),
    status: "valid",
    primary: true,
    redirectTo: null,
    ssl: false,
    source: "auto",
    port: 80,
    service,
    certProvider: "none",
    createdAt: "2026-12-10T00:00:00.000Z",
  });
}

test("the rename after a failed re-apply brings the whole stack up, not only the service whose name changed", async () => {
  agentCapabilities.push(REROUTE_SERVICES_CAPABILITY);
  await db
    .update(appsTable)
    .set({ compose: TWO_SERVICES })
    .where(eq(appsTable.id, "prj_stack"));
  await autoDomain("prj_stack", "stack", "site");
  const gone = await give(GONE);
  assert.deepEqual(portsOf(deployed.stack, "api"), [`${GONE}:8080:80`]);
  upFails.add("stack");
  broughtUp = [];
  await release(gone);
  assert.deepEqual(
    broughtUp.filter((b) => b.slug === "stack").map((b) => b.services),
    [["api"], undefined],
  );
  assert.deepEqual(await markOf(gone), { apps: ["prj_stack"], databases: [] });
});

test("a deploy that started before the release does not free the address", async () => {
  await seedDeployment(db, {
    id: "dpl_before",
    appId: "prj_web",
    status: "building",
    startedAt: new Date().toISOString(),
  });
  const ready = (id: string) =>
    commitOutcome(
      id,
      {
        kind: "app",
        appId: "prj_web",
        teamId: TEAM_A,
        name: "web",
        slug: "web",
      },
      { status: "ready" },
      {},
    );
  const gone = await failedRelease("web");
  await ready("dpl_before");
  assert.deepEqual(await markOf(gone), onlyWeb);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  await seedDeployment(db, {
    id: "dpl_after",
    appId: "prj_web",
    status: "building",
    startedAt: new Date().toISOString(),
  });
  await ready("dpl_after");
  await giveToB();
});

const restarting = (policy: string) =>
  deployed.web!.replace(/restart: .*/, `restart: ${policy}`);

for (const c of [
  { when: "can no longer publish", frees: true },
  { when: "comes back by itself", policy: "always", frees: false },
  { when: "was re-applied without coming up", upFailed: true, frees: false },
])
  test(`a stop that succeeds later ${c.frees ? "frees" : "keeps"} the address of an App that ${c.when}`, async () => {
    if (c.policy) deployed.web = restarting(c.policy);
    const gone = await give(GONE);
    await give(LEFT);
    if (c.upFailed) {
      upFails.add("web");
      await release(gone);
    }
    stopRefused.add("web");
    await staff(() => suspendTeam(TEAM_A));
    if (!c.upFailed) await release(gone);
    assert.deepEqual(await markOf(gone), onlyWeb);
    assert.equal(await retryPendingStops(), 0);
    assert.deepEqual(await markOf(gone), onlyWeb, "the stop failed again");

    stopRefused.clear();
    assert.equal(await retryPendingStops(), 1);
    if (c.frees) {
      assert.equal(await markOf(gone), null);
      await giveToB();
    } else {
      assert.deepEqual(await markOf(gone), onlyWeb);
      await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
    }
  });

for (const [who, suspend] of [
  ["its team", () => suspendTeam(TEAM_A)],
  ["the App", () => suspendApp("prj_web")],
] as const)
  test(`with ${who} suspended, an App in error is not brought up by a release and holds the address`, async () => {
    await setWeb({ status: "error" });
    await autoDomain("prj_web", "web");
    const gone = await give(GONE);
    await give(LEFT);
    await staff<unknown>(suspend);
    calls = [];
    await release(gone);
    assert.deepEqual(
      calls.filter((c) => c.endsWith(" web")),
      [],
    );
    assert.deepEqual(await markOf(gone), onlyWeb);
    await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  });

test("restarting a stopped public database renders it first; a running one is stopped and started as it is", async () => {
  await asOwner(() => restartDatabase("db_main"));
  assert.deepEqual(calls, ["stop db-main", "start db-main"]);
  calls = [];
  await db.update(databasesTable).set({ status: "stopped" });
  await asOwner(() => restartDatabase("db_main"));
  assert.deepEqual(calls, ["reroute db-main"]);
  const [main] = await db.select().from(databasesTable);
  assert.equal(main!.status, "running");
});

test("what a stack says is read as Docker reads it, and what cannot be read counts", () => {
  const alone = (lines: string) =>
    stackComesBackAlone(`services:\n  api:\n    image: nginx\n${lines}`);
  for (const stays of [
    "",
    "    restart: 'no'\n",
    "    restart: on-failure:3\n",
    "    restart: always\n    deploy: { restart_policy: { condition: none } }\n",
  ])
    assert.equal(alone(stays), false, stays);
  for (const back of [
    "    restart: ${POLICY}\n",
    "    deploy: { restart_policy: { condition: any } }\n",
    "    deploy: { restart_policy: { delay: 5s } }\n",
  ])
    assert.equal(alone(back), true, back);
  assert.equal(stackComesBackAlone("a: ["), true);

  const on = (port: string, address = GONE) =>
    stackPublishesOn(`services:\n  api:\n    ports: [${port}]\n`, address);
  assert.equal(on(`"${GONE}:80:80"`), true);
  assert.equal(on(`{ target: 80, host_ip: ${GONE} }`), true);
  assert.equal(on(`"[2001:db8::1]:80:80"`, "2001:db8::1"), true);
  assert.equal(on('"${IP}:80:80"'), true);
  for (const other of [`"${LEFT}:80:80"`, '"80:80"', "80"])
    assert.equal(on(other), false, other);
  assert.equal(stackPublishesOn("a: [", GONE), true);
});
