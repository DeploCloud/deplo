import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { appPorts } from "../../db/schema/control-plane/apps";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import type { PublishedPort } from "../../types/container";
import {
  ADDRESS_USERS_CAPABILITY,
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
import { setPoolAddress } from "../ip-pool/pool";
import { assignAddress } from "../ip-pool/assign";
import { portBindingFor } from "../ip-pool/binding";
import { bindServicePorts } from "../../deploy/compose-stack/port-binding";
import { createApp } from "./create";
import { setAppPorts } from "./ports";
import { updateAppSource } from "./source";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { canExposePorts } from "../../membership";

const PROFILE = Symbol.for("deplo.instance-profile");
const STAFF = "user_staff";
const DEDICATED = "203.0.113.20";
const PORT: PublishedPort = {
  id: "prt_1",
  published: 15432,
  target: 5432,
  protocol: "tcp",
};

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: [
            IP_BIND_CAPABILITY,
            NETWORK_EGRESS_CAPABILITY,
            ADDRESS_USERS_CAPABILITY,
          ],
        }),
        bindAddress: async () => ({}),
        addressUsers: async () => ({
          containers: [],
          deploys: [],
          networks: [],
        }),
        setNetworkEgress: async () => ({}),
        close() {},
      }) as unknown as AgentConnection,
  );
});
after(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table server_ip_addresses, ip_assignments, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
    ],
  });
  // A Deplo with Origin asks its staff for a second factor.
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
});

const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};
const publish = () =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    setAppPorts("prj_web", [PORT]),
  );
const published = async () =>
  (
    await db
      .select({ published: appPorts.published })
      .from(appPorts)
      .where(eq(appPorts.appId, "prj_web"))
  ).map((p) => p.published);

test("standard profile: a published port needs no address", async () => {
  await publish();
  assert.deepEqual(await published(), [PORT.published]);
});

test("Origin: a published port on a shared IP is refused with the upgrade reason", async () => {
  withOrigin();
  await assert.rejects(
    publish(),
    (e: unknown) =>
      (e as { key?: string }).key === "apps.ports.needsDedicatedIp",
  );
  assert.deepEqual(await published(), []);

  await runWithIdentity({ userId: STAFF, teamId: TEAM_B }, async () => {
    await setPoolAddress(SERVER_1, DEDICATED, "dedicated");
    await assignAddress({
      serverId: SERVER_1,
      address: DEDICATED,
      teamId: TEAM_A,
    });
  });
  await publish();
  assert.deepEqual(await published(), [PORT.published]);
});

test("Origin: an address on another server does not open the ports form", async () => {
  withOrigin();
  await seedServer(db, "srv_2", { provisioned: true });
  await db.insert(ipAssignments).values({
    id: "ipa_other",
    serverId: "srv_2",
    address: DEDICATED,
    teamId: TEAM_A,
    teamName: "Team A",
    assignedBy: "staff",
    assignedAt: "2026-12-25T00:00:00.000Z",
  });
  const may = () =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      canExposePorts({ serverId: SERVER_1, id: "prj_web" }),
    );
  assert.equal(await may(), false);
  await assert.rejects(
    publish(),
    (e: unknown) =>
      (e as { key?: string }).key === "apps.ports.needsDedicatedIp",
  );
  await db.update(ipAssignments).set({ serverId: SERVER_1 });
  assert.equal(await may(), true);
});

const COMPOSE = (address = "") =>
  `services:\n  api:\n    image: nginx\n    ports:\n      - "${address && `${address}:`}8080:80"\n`;
const needsAddress = (e: unknown) =>
  (e as { key?: string }).key === "apps.ports.needsDedicatedIp";
const hold = (serverId: string, address: string, appId?: string) =>
  db.insert(ipAssignments).values({
    id: `ipa_${address}`,
    serverId,
    address,
    teamId: TEAM_A,
    teamName: "Team A",
    appId,
    assignedBy: "staff",
    assignedAt: "2026-12-25T00:00:00.000Z",
  });
const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const saveCompose = (compose: string) =>
  asOwner(() =>
    updateAppSource("prj_web", {
      source: "compose",
      repo: null,
      dockerImage: null,
      compose,
    }),
  );

test("Origin: a compose file's ports need an address on the App's own server", async () => {
  withOrigin();
  await seedServer(db, "srv_2", { provisioned: true });
  await hold("srv_2", DEDICATED);
  await assert.rejects(saveCompose(COMPOSE()), needsAddress);
  await assert.rejects(
    saveCompose(COMPOSE(DEDICATED)),
    needsAddress,
    "nor may it name the one on the other server",
  );
  await hold(SERVER_1, "203.0.113.21");
  await saveCompose(COMPOSE());
  await assert.rejects(
    saveCompose(COMPOSE(DEDICATED)),
    (e: unknown) =>
      (e as { key?: string }).key === "apps.compose.portAddressNotYours",
  );
});

test("a port written on 127.0.0.1 stays for a team with an address, but not with Origin", async () => {
  await hold(SERVER_1, DEDICATED);
  const local = COMPOSE("127.0.0.1");
  await saveCompose(local);
  const ports = async () =>
    bindServicePorts(
      "api",
      ["127.0.0.1:8080:80", "8081:81"],
      (await portBindingFor({
        id: "prj_web",
        teamId: TEAM_A,
        serverId: SERVER_1,
      }))!,
    );
  assert.deepEqual(await ports(), [
    "127.0.0.1:8080:80",
    `${DEDICATED}:8081:81`,
  ]);
  const refused = (e: unknown) =>
    (e as { key?: string }).key === "apps.compose.portAddressNotYours";
  await assert.rejects(saveCompose(COMPOSE("0.0.0.0")), refused);
  withOrigin();
  await assert.rejects(saveCompose(local), refused);
  await assert.rejects(ports(), refused);
});

test("a compose file never names the address of another App of the team", async () => {
  await seedApp(db, { id: "prj_other", slug: "other" });
  await hold(SERVER_1, DEDICATED, "prj_other");
  await hold(SERVER_1, "203.0.113.21");
  await assert.rejects(
    saveCompose(COMPOSE(DEDICATED)),
    (e: unknown) =>
      (e as { key?: string }).key === "apps.compose.portAddressNotYours",
  );
});

test("Origin: a new App's compose ports are read on the server it is born on", async () => {
  withOrigin();
  await seedServer(db, "srv_2", { provisioned: true });
  await hold("srv_2", DEDICATED);
  const create = (serverId?: string) =>
    asOwner(() =>
      createApp({
        name: "shop",
        source: "compose",
        repo: null,
        compose: COMPOSE(),
        deploy: false,
        serverId,
      }),
    );
  await assert.rejects(create(SERVER_1), needsAddress);
  assert.equal((await create("srv_2")).name, "shop");
});
