import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { ipToHex } from "../../deploy/domains";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "./addresses";
import { serverWildcardIp } from "./addresses";
import {
  followServerAddress,
  setServerAddressFamily,
  setServerPreferredAddress,
} from "./address-family";
import { getServerById } from "./roster";

const MEMBER = "usr_member";
const V4 = "198.51.100.1";
const V6 = "2001:db8::5";
const AUTO_V4 = `web-calm-fox-${ipToHex(V4)}.deplo.site`;
const AUTO_V6 = "web-calm-fox-v6-2001-db8--5.deplo.site";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_SERVER_IP = "203.0.113.200";
});

after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  __resetAgentAddressesForTest();
  delete process.env.DEPLO_SERVER_IP;
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table activities, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  await seedServer(db, SERVER_1, { provisioned: true });
  await db
    .update(serversTable)
    .set({ ip: V4, host: V4 })
    .where(eq(serversTable.id, SERVER_1));
  __setAgentAddressesForTest(async () => [V4, V6]);
  await seedApp(db, { id: "app_web", slug: "web" });
  const base = {
    appId: "app_web",
    status: "valid",
    ssl: false,
    port: 3000,
    certProvider: "none",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  await db.insert(domainsTable).values([
    { ...base, id: "dom_auto", name: AUTO_V4, isPrimary: true, source: "auto" },
    {
      ...base,
      id: "dom_own",
      name: "web.example.com",
      isPrimary: false,
      source: "custom",
    },
  ]);
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function names(): Promise<string[]> {
  const rows = await db
    .select({ name: domainsTable.name })
    .from(domainsTable)
    .orderBy(domainsTable.id);
  return rows.map((r) => r.name);
}

test("switching to IPv6 renames every generated name on the server, and nothing else", async () => {
  await asOwner(async () => {
    const { server, appsMoved } = await setServerAddressFamily(
      SERVER_1,
      "ipv6",
    );
    assert.equal(server.generatedAddressFamily, "ipv6");
    assert.equal(appsMoved, 1);
  });
  assert.deepEqual(await names(), [AUTO_V6, "web.example.com"]);
  const [app] = await db
    .select({ url: appsTable.productionUrl })
    .from(appsTable)
    .where(eq(appsTable.id, "app_web"));
  assert.equal(app.url, `http://${AUTO_V6}`);
});

test("automatic goes back to the IPv4 name", async () => {
  await asOwner(async () => {
    await setServerAddressFamily(SERVER_1, "ipv6");
    const { server, appsMoved } = await setServerAddressFamily(SERVER_1, null);
    assert.equal(server.generatedAddressFamily, null);
    assert.equal(appsMoved, 1);
  });
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

test("a server with no IPv6 refuses the switch and keeps its names", async () => {
  __setAgentAddressesForTest(async () => [V4]);
  await asOwner(async () => {
    await assert.rejects(
      () => setServerAddressFamily(SERVER_1, "ipv6"),
      /no IPv6 address/,
    );
    assert.equal((await getServerById(SERVER_1))!.generatedAddressFamily, null);
  });
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

test("an unknown kind is refused, not read as automatic", async () => {
  await asOwner(async () => {
    await assert.rejects(
      () => setServerAddressFamily(SERVER_1, "ipv5" as never),
      /Unknown address kind/,
    );
  });
});

test("only an instance admin may switch it", async () => {
  await runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, async () => {
    await assert.rejects(() => setServerAddressFamily(SERVER_1, "ipv6"));
  });
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

const TYPED = "198.51.100.9";
const nameAt = (ip: string) => `web-calm-fox-${ipToHex(ip)}.deplo.site`;

test("a typed address moves every generated name to it; IPv4 brings them back", async () => {
  await asOwner(async () => {
    const { server, appsMoved } = await setServerPreferredAddress(
      SERVER_1,
      ` ${TYPED} `,
    );
    assert.equal(server.preferredAddress, TYPED);
    assert.equal(appsMoved, 1);
  });
  assert.deepEqual(await names(), [nameAt(TYPED), "web.example.com"]);
  await asOwner(async () => {
    const { server } = await setServerAddressFamily(SERVER_1, "ipv4");
    assert.equal(server.preferredAddress, null);
  });
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

test("a typed IPv6 is stored in one spelling and carries the names", async () => {
  await asOwner(() => setServerPreferredAddress(SERVER_1, "[2001:0db8::5]"));
  assert.equal((await getServerById(SERVER_1))!.preferredAddress, V6);
  assert.deepEqual(await names(), [AUTO_V6, "web.example.com"]);
});

test("a host name, a loopback or a private IPv6 is refused and moves nothing", async () => {
  await asOwner(async () => {
    for (const bad of ["web.example.com", "127.0.0.1", "fd00::5", "::1"])
      await assert.rejects(
        () => setServerPreferredAddress(SERVER_1, bad),
        /Enter an IPv4 address/,
        bad,
      );
    assert.equal((await getServerById(SERVER_1))!.preferredAddress, null);
  });
  await runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, async () => {
    await assert.rejects(() => setServerPreferredAddress(SERVER_1, TYPED));
  });
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

test("on the Deplo host automatic keeps the installer's address", async () => {
  await db
    .update(serversTable)
    .set({ deploHost: true, ip: "127.0.0.1", host: "127.0.0.1" })
    .where(eq(serversTable.id, SERVER_1));
  const server = (await getServerById(SERVER_1))!;
  assert.equal(await serverWildcardIp(server), "203.0.113.200");
  assert.equal(
    await serverWildcardIp({ ...server, preferredAddress: TYPED }),
    TYPED,
  );
});

test("a server whose agent has another address now moves there with its generated names", async () => {
  __setAgentConnectorForTest(async () => {
    throw new Error("offline");
  });
  await followServerAddress(SERVER_1, [TYPED, V6]);
  const server = (await getServerById(SERVER_1))!;
  assert.deepEqual([server.ip, server.host], [TYPED, TYPED]);
  assert.deepEqual(await names(), [nameAt(TYPED), "web.example.com"]);
  const logged = await db.select().from(activities);
  assert.deepEqual(
    logged.map((a) => [a.message, a.actor]),
    [[`Changed server ${server.name} address to ${TYPED}`, "Deplo"]],
  );
});

test("a stored address stands unless its agent reports others of its kind and not it", async () => {
  const stands = async (stored: string, reported: string[]) => {
    await db
      .update(serversTable)
      .set({ ip: stored, host: stored })
      .where(eq(serversTable.id, SERVER_1));
    await followServerAddress(SERVER_1, reported);
    assert.equal((await getServerById(SERVER_1))!.ip, stored);
  };
  await stands(V4, [TYPED, V4]);
  await stands(V4, [V6]);
  await stands(V4, ["192.0.0.1"]);
  await stands("10.1.2.3", [TYPED]);
  await stands("box.example.com", [TYPED]);

  // The only other one on the machine is a team's.
  await db.insert(ipAssignments).values({
    id: "ipa_1",
    serverId: SERVER_1,
    address: TYPED,
    teamId: TEAM_A,
    teamName: "Acme",
    assignedBy: "Anna",
    assignedAt: "2026-01-01T00:00:00.000Z",
  });
  try {
    await stands(V4, [TYPED]);
  } finally {
    await db.delete(ipAssignments);
  }
  assert.deepEqual(await names(), [AUTO_V4, "web.example.com"]);
});

test("a typed name on the server's address follows it, unless the new one is taken", async () => {
  const v4 = (word: string) => `${word}-${ipToHex(V4)}.deplo.site`;
  const v6 = (word: string) => `${word}-v6-2001-db8--5.deplo.site`;
  const base = {
    appId: "app_web",
    ssl: false,
    status: "misconfigured",
    isPrimary: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  await db.insert(domainsTable).values([
    { ...base, id: "dom_p", name: v4("shop") },
    { ...base, id: "dom_q", name: v4("busy") },
    { ...base, id: "dom_r", name: v6("busy") },
  ]);
  await asOwner(() => setServerAddressFamily(SERVER_1, "ipv6"));
  assert.deepEqual(await names(), [
    AUTO_V6,
    "web.example.com",
    v6("shop"),
    v4("busy"),
    v6("busy"),
  ]);
  const [shop] = await db
    .select({ status: domainsTable.status })
    .from(domainsTable)
    .where(eq(domainsTable.id, "dom_p"));
  assert.equal(shop?.status, "valid");
});
