import { test, before, after, beforeEach } from "node:test";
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
let unreachable: string | null = null;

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
          if (slug === unreachable) throw new Error("server unreachable");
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
  unreachable = null;
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table databases, server_ip_addresses, ip_assignments, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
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

test("a workload that cannot be re-applied does not stop the release, and is announced", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  unreachable = "web";
  await release(gone);
  const [row] = await db
    .select()
    .from(ipAssignments)
    .where(eq(ipAssignments.id, gone));
  assert.ok(row!.releasedAt, "the release went through");
  assert.ok(rerouted.stack && rerouted["db-main"], "the others still moved");
  const [said] = await db
    .select()
    .from(activities)
    .where(eq(activities.messageKey, "teams.ipPortsNotMoved"));
  assert.equal(said?.teamId, TEAM_A);
  assert.match(said!.message, new RegExp(`prj_web.*${GONE}`));
});
