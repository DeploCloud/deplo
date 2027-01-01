import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  appPorts,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { activities } from "../../db/schema/control-plane/activity";
import { appPreviews } from "../../db/schema/control-plane/deployments";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { wildcardEmbeddedIp } from "../../deploy/domains";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ADDRESS_USERS_CAPABILITY,
  HOST_ADDRESSES_CAPABILITY,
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
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
  serverWildcardIp,
} from "../servers/addresses";
import {
  ipAssignmentHistory,
  readAddressPool,
  readIpHistory,
  serverAddressPool,
  setPoolAddress,
  sweepIpAssignments,
  teamNetwork,
  writePoolAddress,
} from "./pool";
import { onHosting } from "../../test/on-hosting";
import { assignAddress } from "./assign";
import { releaseAddress } from "./release";
import { takeAddress } from "./subnets";
import { fakeAddressBook } from "./address-book-test-helpers";
import { prepareDeployNetwork } from "./egress";
import { portBindingFor, teamNetworksOn } from "./binding";
import { hostPortClaimed } from "../servers/host-ports";
import { getServerById, serverIpForApp } from "../servers/roster";
import {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
  appServerAddresses,
  checkDomainDns,
} from "../domains/dns-check";
import { insertDomain } from "../app-graph-load";
import { fakeCloudflare } from "../../cloudflare/cloudflare-test-helpers";
import { saveDnsProvider } from "../dns-providers/store";
import { addDomain } from "../domains/crud";
import { createApp } from "../apps/create";
import { uniqueAutoDomainName } from "../domains/hostname-claim";

const STAFF = "user_staff";
const DEDICATED = "203.0.113.20";
const SECOND = "203.0.113.21";
const V6 = "2001:db8::20";
const TEAM_NET = `deplo-team-${TEAM_A}`;
const PROFILE = Symbol.for("deplo.instance-profile");

const ADDRESSES = async () => ["203.0.113.10", "2001:db8::10"];

let db: TestDb;
let pg: PGlite;
let calls: { rpc: string; arg: unknown }[] = [];
let caps = [
  IP_BIND_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
  ADDRESS_USERS_CAPABILITY,
];
let failing: string | null = null;
const book = fakeAddressBook();
let onBind: (() => Promise<void>) | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(async () => {
    const log =
      <A>(rpc: string, run: (arg: A) => Promise<unknown>) =>
      async (arg: A) => {
        calls.push({ rpc, arg });
        if (rpc === failing) {
          failing = null;
          throw new Error(`${rpc} failed`);
        }
        return run(arg);
      };
    return {
      hello: async () => ({
        capabilities: caps,
        publicAddresses: await ADDRESSES(),
      }),
      readStack: async () => ({ exists: false, yaml: "" }),
      bindAddress: log("bindAddress", async (req: { address: string }) => {
        await onBind?.();
        return book.bindAddress(req);
      }),
      addressUsers: book.addressUsers,
      unbindAddress: log("unbindAddress", book.unbindAddress),
      setNetworkEgress: log("setNetworkEgress", book.setNetworkEgress),
      close() {},
    } as unknown as AgentConnection;
  });
  __setAgentAddressesForTest(ADDRESSES);
});
after(async () => {
  __resetDnsResolve4ForTest();
  __setAgentConnectorForTest();
  __resetAgentAddressesForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  book.reset();
  calls = [];
  caps = [
    IP_BIND_CAPABILITY,
    NETWORK_EGRESS_CAPABILITY,
    ADDRESS_USERS_CAPABILITY,
  ];
  failing = null;
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  __setDnsResolve4ForTest(async () => []);
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table server_ip_addresses, ip_assignments, activities, instance_settings restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
    ],
  });
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
});

const as = <T>(userId: string, fn: () => Promise<T>, teamId = TEAM_A) =>
  runWithIdentity({ userId, teamId }, fn);
const staff = <T>(fn: () => Promise<T>) => as(STAFF, fn, TEAM_B);
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;

async function giveTeamA(address = DEDICATED, appId?: string): Promise<string> {
  return onHosting(async () => {
    await staff(() => setPoolAddress(SERVER_1, address, "dedicated"));
    return staff(() =>
      assignAddress({ serverId: SERVER_1, address, teamId: TEAM_A, appId }),
    );
  });
}

describe("the IP pool (DEP-282)", () => {
  test("only the instance admin sees and changes it", async () => {
    await assert.rejects(as(USER_1, () => serverAddressPool(SERVER_1)));
    await assert.rejects(
      as(USER_1, () => setPoolAddress(SERVER_1, DEDICATED, "dedicated")),
    );
    await assert.rejects(
      as(USER_1, () =>
        assignAddress({
          serverId: SERVER_1,
          address: DEDICATED,
          teamId: TEAM_A,
        }),
      ),
    );
    await staff(() => setPoolAddress(SERVER_1, DEDICATED, "dedicated"));
    const pool = await staff(() => serverAddressPool(SERVER_1));
    assert.deepEqual(
      pool.map((a) => [a.address, a.kind, a.onServer, a.usual]),
      [
        [DEDICATED, "dedicated", false, false],
        ["10.0.0.1", null, true, false],
        ["203.0.113.10", null, true, true],
        ["2001:db8::10", null, true, true],
      ],
    );
    await assert.rejects(
      staff(() => setPoolAddress(SERVER_1, "not-an-ip", "shared")),
      refusal("servers.ipPool.notAnAddress"),
    );
    await assert.rejects(
      staff(() => setPoolAddress(SERVER_1, "203.0.113.10", "dedicated")),
      refusal("servers.ipPool.usual"),
      "everybody on a shared address goes out from it",
    );
    await staff(() => setPoolAddress(SERVER_1, "203.0.113.10", "shared"));
  });

  test("a standard Deplo gives no address, and takes back the ones it gave", async () => {
    const id = await giveTeamA();
    await staff(() => setPoolAddress(SERVER_1, SECOND, "shared"));
    (globalThis as Record<symbol, unknown>)[PROFILE] = "standard";
    const own = { serverId: SERVER_1, address: SECOND };
    for (const run of [
      () => staff(() => setPoolAddress(SERVER_1, SECOND, "dedicated")),
      () => staff(() => assignAddress({ ...own, teamId: TEAM_A })),
      () => as(USER_1, () => takeAddress({ ...own, appId: null })),
    ])
      await assert.rejects(run, refusal("teams.hostingOnly"));
    await staff(() => releaseAddress(id));
    for (const address of [DEDICATED, SECOND])
      await staff(() => setPoolAddress(SERVER_1, address, null));
    assert.ok(
      (await staff(() => serverAddressPool(SERVER_1))).every((a) => !a.kind),
    );
  });

  test("a private address somebody has is not called missing, a public one is", async () => {
    await giveTeamA();
    await giveTeamA("10.9.0.4");
    const pool = await staff(() => serverAddressPool(SERVER_1));
    const seen = (address: string) =>
      pool.find((a) => a.address === address)?.onServer;
    assert.equal(seen("10.9.0.4"), true);
    assert.equal(seen(DEDICATED), false);
  });

  test("assigning binds first, then moves the team's networks; releasing moves them back, then unbinds", async () => {
    const id = await giveTeamA();
    assert.deepEqual(calls, [
      { rpc: "bindAddress", arg: { address: DEDICATED, interface: "" } },
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: DEDICATED, ipv6: "" },
      },
    ]);
    const [web] = await db
      .select({ pending: appsTable.pendingChangesAt })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_web"));
    assert.ok(web.pending, "ports move at the next deploy");
    assert.deepEqual(
      (await as(USER_1, () => teamNetwork())).addresses.map((a) => a.address),
      [DEDICATED],
    );
    const logged = await db.select().from(activities);
    assert.deepEqual(
      logged.map((a) => [a.type, a.teamId]),
      [["instance", TEAM_A]],
    );

    calls = [];
    await staff(() => releaseAddress(id));
    assert.deepEqual(calls, [
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: "", ipv6: "" },
      },
      { rpc: "unbindAddress", arg: { address: DEDICATED } },
    ]);
    const [row] = await staff(() =>
      ipAssignmentHistory({ serverId: SERVER_1 }),
    );
    assert.equal(row.teamName.length > 0, true);
    assert.ok(row.releasedAt);
    assert.equal((await db.select().from(activities)).length, 2);
  });

  test("one team per address, only dedicated ones, and a held one stays dedicated", async () => {
    await giveTeamA();
    await assert.rejects(
      staff(() =>
        assignAddress({
          serverId: SERVER_1,
          address: DEDICATED,
          teamId: TEAM_B,
        }),
      ),
      refusal("servers.ipPool.taken"),
    );
    await assert.rejects(
      staff(() => setPoolAddress(SERVER_1, DEDICATED, "shared")),
      refusal("servers.ipPool.held"),
    );
    await staff(() => setPoolAddress(SERVER_1, SECOND, "shared"));
    await assert.rejects(
      staff(() =>
        assignAddress({
          serverId: SERVER_1,
          address: SECOND,
          teamId: TEAM_B,
        }),
      ),
      refusal("servers.ipPool.notDedicated"),
    );
  });

  test("an address marked dedicated while its server was off is still nobody's own once it answers", async () => {
    const usual = "203.0.113.10";
    __setAgentAddressesForTest(async () => null);
    try {
      await staff(() => setPoolAddress(SERVER_1, usual, "dedicated"));
    } finally {
      __setAgentAddressesForTest(ADDRESSES);
    }
    caps = [...caps, HOST_ADDRESSES_CAPABILITY];
    await assert.rejects(
      staff(() =>
        assignAddress({ serverId: SERVER_1, address: usual, teamId: TEAM_A }),
      ),
      refusal("servers.ipPool.usual"),
    );
    assert.deepEqual(calls, [], "nothing was bound");
    assert.equal(await db.$count(ipAssignments), 0);
  });

  test("assign refuses a server without ip.bind", async () => {
    caps = [NETWORK_EGRESS_CAPABILITY, ADDRESS_USERS_CAPABILITY];
    await staff(() => setPoolAddress(SERVER_1, DEDICATED, "dedicated"));
    await assert.rejects(
      staff(() =>
        assignAddress({
          serverId: SERVER_1,
          address: DEDICATED,
          teamId: TEAM_A,
        }),
      ),
      refusal("servers.ipPool.agentTooOld"),
    );
    assert.deepEqual(await db.select().from(ipAssignments), []);
    assert.deepEqual(calls, [], "nothing is asked of the server");
  });

  test("a server agent without egress support leaves the address unassigned and unbound", async () => {
    caps = [IP_BIND_CAPABILITY, ADDRESS_USERS_CAPABILITY];
    await staff(() => setPoolAddress(SERVER_1, DEDICATED, "dedicated"));
    for (const teamId of [TEAM_A, TEAM_B])
      await assert.rejects(
        staff(() =>
          assignAddress({ serverId: SERVER_1, address: DEDICATED, teamId }),
        ),
        refusal("servers.ipPool.dockerTooOld"),
        "even a team with nothing on the server yet, whose first deploy would need it",
      );
    assert.deepEqual(calls, [], "nothing is asked of the server");
    assert.deepEqual(await staff(() => ipAssignmentHistory({})), []);
  });

  test("two releases of one assignment: the second finds it released", async () => {
    const id = await giveTeamA();
    calls = [];
    const [one, two] = await Promise.allSettled([
      staff(() => releaseAddress(id)),
      staff(() => releaseAddress(id)),
    ]);
    assert.equal(one.status, "fulfilled");
    assert.ok(
      two.status === "rejected" &&
        refusal("servers.ipPool.notAssigned")(two.reason),
    );
    assert.equal(
      calls.filter((c) => c.rpc === "unbindAddress").length,
      1,
      "unbound once",
    );
  });

  test("an address goes back once the team's Apps are gone, even with a container of its network left", async () => {
    const id = await giveTeamA();
    await db.delete(appsTable).where(eq(appsTable.id, "prj_web"));
    await staff(() => releaseAddress(id));
    assert.ok((await db.select().from(ipAssignments))[0]!.releasedAt);
    assert.equal(book.bound.size, 0);
  });

  test("two panels giving one address at once: the database lets one through, and it keeps the address", async () => {
    await staff(() => setPoolAddress(SERVER_1, DEDICATED, "dedicated"));
    const row = (id: string, releasedAt: string | null = null) => ({
      id,
      serverId: SERVER_1,
      address: DEDICATED,
      teamId: TEAM_B,
      teamName: "B",
      assignedBy: "staff",
      assignedAt: "2026-12-10T00:00:00.000Z",
      releasedAt,
    });
    onBind = async () => {
      onBind = null;
      await db.insert(ipAssignments).values(row("ipa_other_panel"));
    };
    calls = [];
    await assert.rejects(giveTeamA(), refusal("servers.ipPool.taken"));
    assert.equal(calls.filter((c) => c.rpc === "unbindAddress").length, 0);
    assert.deepEqual(
      (await db.select().from(ipAssignments)).map((r) => r.id),
      ["ipa_other_panel"],
    );
    await assert.rejects(db.insert(ipAssignments).values(row("ipa_twice")));
    await db
      .insert(ipAssignments)
      .values(row("ipa_past", "2026-12-11T00:00:00.000Z"));
  });

  test("an address shared while it is being given stays off the team", async () => {
    onBind = async () => {
      onBind = null;
      await staff(() => setPoolAddress(SERVER_1, DEDICATED, "shared"));
    };
    await assert.rejects(giveTeamA(), refusal("servers.ipPool.notDedicated"));
    assert.equal((await db.select().from(ipAssignments)).length, 0);
    assert.equal(calls.at(-1)?.rpc, "unbindAddress");
  });

  test("an assign that fails after the bind takes back the egress and the bind", async () => {
    failing = "setNetworkEgress";
    await assert.rejects(giveTeamA());
    assert.deepEqual(calls, [
      { rpc: "bindAddress", arg: { address: DEDICATED, interface: "" } },
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: DEDICATED, ipv6: "" },
      },
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: "", ipv6: "" },
      },
      { rpc: "unbindAddress", arg: { address: DEDICATED } },
    ]);
    assert.deepEqual(await db.select().from(ipAssignments), []);
  });

  test("releasing the last dedicated IP resets the team's egress", async () => {
    const first = await giveTeamA();
    const second = await giveTeamA(SECOND);

    calls = [];
    await staff(() => releaseAddress(first));
    assert.deepEqual(
      calls.filter((c) => c.rpc === "setNetworkEgress"),
      [
        {
          rpc: "setNetworkEgress",
          arg: { network: TEAM_NET, ipv4: SECOND, ipv6: "" },
        },
      ],
      "the team still leaves from the address it keeps",
    );

    calls = [];
    await staff(() => releaseAddress(second));
    assert.deepEqual(
      calls.filter((c) => c.rpc === "setNetworkEgress"),
      [
        {
          rpc: "setNetworkEgress",
          arg: { network: TEAM_NET, ipv4: "", ipv6: "" },
        },
      ],
      "back on the server's own address",
    );
    assert.deepEqual((await as(USER_1, () => teamNetwork())).addresses, []);
  });

  test("a team's networks on a server are those of what runs there: a preview on its own server, an App still leaving", async () => {
    await seedServer(db, "srv_2", { provisioned: true });
    await seedServer(db, "srv_3", { provisioned: true });
    await db.insert(appPreviews).values({
      id: "prv_1",
      appId: "prj_web",
      prNumber: 1,
      headBranch: "fix",
      deployKey: "web-pr-1",
      lastActivityAt: "2026-12-25T00:00:00.000Z",
      host: "web-pr-1.acme.com",
      serverId: "srv_2",
      createdAt: "2026-12-25T00:00:00.000Z",
      updatedAt: "2026-12-25T00:00:00.000Z",
    });
    await db
      .update(appsTable)
      .set({ migrateFromServerId: "srv_3" })
      .where(eq(appsTable.id, "prj_web"));
    assert.deepEqual(await teamNetworksOn(TEAM_A, SERVER_1), [TEAM_NET]);
    assert.deepEqual(await teamNetworksOn(TEAM_A, "srv_2"), [
      "deplo-preview-web-pr-1",
    ]);
    assert.deepEqual(await teamNetworksOn(TEAM_A, "srv_3"), [TEAM_NET]);
  });

  test("the ungated twins read and write the pool with nobody signed in", async () => {
    const by = { actor: "Anna via hosting" };
    await writePoolAddress(SERVER_1, DEDICATED, "dedicated", by);
    await writePoolAddress(SERVER_1, DEDICATED, "dedicated", by);
    assert.deepEqual(
      await readAddressPool(SERVER_1),
      await staff(() => serverAddressPool(SERVER_1)),
    );
    await giveTeamA();
    await assert.rejects(
      writePoolAddress(SERVER_1, DEDICATED, null, by),
      refusal("servers.ipPool.held"),
    );
    const filter = { serverId: SERVER_1, address: DEDICATED };
    const history = await readIpHistory(filter);
    assert.deepEqual(
      history.map((h) => [h.address, h.teamId]),
      [[DEDICATED, TEAM_A]],
    );
    assert.deepEqual(history, await staff(() => ipAssignmentHistory(filter)));
    await writePoolAddress(SERVER_1, SECOND, "shared", by);
    await writePoolAddress(SERVER_1, SECOND, null, by);
    await writePoolAddress(SERVER_1, SECOND, null, by);
    const log = (await db.select().from(activities)).filter((a) =>
      a.messageKey?.startsWith("instance.ipPool"),
    );
    assert.deepEqual(
      log.map((a) => [a.messageKey, a.teamId, a.actor]),
      [
        ["instance.ipPoolSet", null, by.actor],
        ["instance.ipPoolSet", null, by.actor],
        ["instance.ipPoolRemoved", null, by.actor],
      ],
      "one entry per change, none for a repeat",
    );
  });

  test("a person's change to the pool writes no Activity, as before", async () => {
    await staff(() => setPoolAddress(SERVER_1, SECOND, "shared"));
    assert.deepEqual(await db.select().from(activities), []);
  });

  test("assignment history keeps 24 months", async () => {
    const released = await giveTeamA();
    await giveTeamA(SECOND);
    await staff(() => releaseAddress(released));
    const month = 31 * 86_400_000;
    assert.equal(
      await sweepIpAssignments(new Date(Date.now() + 23 * month)),
      0,
    );
    assert.equal(
      await sweepIpAssignments(new Date(Date.now() + 25 * month)),
      1,
    );
    assert.deepEqual(
      (await db.select().from(ipAssignments)).map((r) => r.address),
      [SECOND],
      "an address still held is never forgotten",
    );
  });

  test("ports follow the team's address, and an App's own address wins", async () => {
    (globalThis as Record<symbol, unknown>)[PROFILE] = "standard";
    const web = { id: "prj_web", teamId: TEAM_A, serverId: SERVER_1 };
    assert.equal(await portBindingFor(web), undefined, "no address, no change");
    await giveTeamA(V6);
    assert.deepEqual(await portBindingFor(web), {
      address: V6,
      owned: [V6],
      required: false,
      keepLoopback: true,
      drop: true,
      released: [],
    });
    await giveTeamA(DEDICATED, "prj_web");
    assert.equal((await portBindingFor(web))?.address, DEDICATED);
  });

  test("a port is claimed per address, and per protocol only in hosting", async () => {
    await giveTeamA();
    await db.insert(appPorts).values({
      appId: "prj_web",
      position: 0,
      portId: "p1",
      published: 5432,
      target: 5432,
      protocol: "tcp",
    });
    const claimed = (address: string, protocol: "tcp" | "udp") =>
      hostPortClaimed(SERVER_1, 5432, undefined, undefined, {
        address,
        protocol,
      });
    (globalThis as Record<symbol, unknown>)[PROFILE] = "standard";
    assert.equal(await claimed(DEDICATED, "tcp"), true);
    assert.equal(
      await claimed(DEDICATED, "udp"),
      true,
      "a standard Deplo claims a port whatever its protocol, as before",
    );
    assert.equal(await claimed("203.0.113.99", "tcp"), false);
    assert.equal(await hostPortClaimed(SERVER_1, 5432), true);
    (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
    assert.equal(await claimed(DEDICATED, "udp"), false);
    assert.equal(await claimed(DEDICATED, "tcp"), true);
  });

  test("the deploy leaves from the team's address", async () => {
    await giveTeamA(V6);
    calls = [];
    await prepareDeployNetwork(caps, {
      serverId: SERVER_1,
      appId: "prj_web",
      network: TEAM_NET,
    });
    assert.deepEqual(calls, [
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: "", ipv6: V6 },
      },
    ]);
  });

  test("Apps of one network leave from the first address given to one of them", async () => {
    await seedApp(db, { id: "prj_api", slug: "api", status: "active" });
    // Given in this order, whatever order the Apps are read in.
    for (const [address, appId] of [
      [SECOND, "prj_web"],
      [DEDICATED, "prj_api"],
    ] as const) {
      await staff(() => setPoolAddress(SERVER_1, address, "dedicated"));
      await staff(() =>
        assignAddress({ serverId: SERVER_1, address, teamId: TEAM_A, appId }),
      );
    }
    calls = [];
    await prepareDeployNetwork(caps, {
      serverId: SERVER_1,
      appId: "prj_api",
      network: TEAM_NET,
    });
    assert.deepEqual(calls, [
      {
        rpc: "setNetworkEgress",
        arg: { network: TEAM_NET, ipv4: SECOND, ipv6: "" },
      },
    ]);
  });

  test("a network without its own address deploys as before, from the server's address", async () => {
    await staff(() => setPoolAddress(SERVER_1, SECOND, "shared"));
    await staff(() => setPoolAddress(SERVER_1, DEDICATED, "dedicated"));
    await staff(() =>
      assignAddress({ serverId: SERVER_1, address: DEDICATED, teamId: TEAM_B }),
    );
    calls = [];
    await prepareDeployNetwork([], {
      serverId: SERVER_1,
      appId: "prj_web",
      network: TEAM_NET,
    });
    assert.deepEqual(calls, []);
  });

  test("the pool has no outgoing kind: shared, dedicated or out", async () => {
    await assert.rejects(
      staff(() => setPoolAddress(SERVER_1, DEDICATED, "egress" as "shared")),
      refusal("servers.ipPool.kindInvalid"),
    );
    await assert.rejects(
      pg.exec(
        `insert into server_ip_addresses values ('${SERVER_1}', '${DEDICATED}', 'egress', now())`,
      ),
    );
    await staff(() => setPoolAddress(SERVER_1, SECOND, "shared"));
    assert.deepEqual(calls, [], "putting an address in the pool binds nothing");
  });
  test("the domain hint and the suggested name use the address the check expects", async () => {
    const server = await getServerById(SERVER_1);
    const before = await as(USER_1, () => serverIpForApp("prj_web"));
    assert.equal(before, await serverWildcardIp(server));
    await giveTeamA(V6);
    assert.equal(await as(USER_1, () => serverIpForApp("prj_web")), V6);
    const { v6 } = await appServerAddresses("prj_web");
    assert.deepEqual(v6, [V6]);
  });

  test("a customer's domain must point to the App's address", async () => {
    await giveTeamA(V6);
    const { server, ...dns } = await appServerAddresses("prj_web");
    assert.deepEqual(dns, { v4: [], v6: [V6], v6Known: true });
    assert.ok(server?.v4.length, "the server's own addresses are kept apart");
  });

  describe("generated names follow the team's address (WL-16)", () => {
    const COMPOSE =
      'services:\n  web:\n    image: nginx:1.27\n    expose:\n      - "80"\n';
    const shop = () =>
      as(USER_1, () =>
        createApp({
          name: "shop",
          source: "compose",
          repo: null,
          compose: COMPOSE,
          deploy: false,
        }),
      );
    const namesOf = async (appId: string) =>
      (
        await db
          .select({ name: domainsTable.name })
          .from(domainsTable)
          .where(eq(domainsTable.appId, appId))
      ).map((d) => d.name);

    test("a new App of a team holding an address is named after that address", async () => {
      await giveTeamA(V6);
      const [name] = await namesOf((await shop()).id);
      assert.equal(wildcardEmbeddedIp(name), V6);
    });

    test("assign moves an App's generated name onto the address, release moves it back", async () => {
      const name = await uniqueAutoDomainName("web", "10.0.0.1");
      await insertDomain(getDb(), {
        id: "dom_web",
        appId: "prj_web",
        name,
        status: "misconfigured",
        primary: true,
        redirectTo: null,
        ssl: false,
        source: "auto",
        port: 80,
        certProvider: "none",
        createdAt: "2026-12-10T00:00:00.000Z",
      });

      const id = await giveTeamA(V6);
      const [held] = await namesOf("prj_web");
      assert.equal(wildcardEmbeddedIp(held), V6);
      const [row] = await db
        .select({ status: domainsTable.status })
        .from(domainsTable)
        .where(eq(domainsTable.id, "dom_web"));
      assert.equal(row.status, "valid");
      const lines = (await db.select().from(activities)).map((a) => a.message);
      assert.ok(
        lines.some((m) => /Moved 1 generated address to/.test(m ?? "")),
      );

      await staff(() => releaseAddress(id));
      assert.deepEqual(await namesOf("prj_web"), [name]);
    });

    test("a name in the instance's zone is born with a certificate and judged against the server too (WL-15)", async () => {
      await db.insert(instanceSettings).values({
        id: "default",
        generatedDomainZone: "apps.acme.com",
        updatedAt: "2026-12-10T00:00:00.000Z",
      });
      await giveTeamA();
      const { server } = await appServerAddresses("prj_web");
      // The provider's wildcard record points the zone at the server, not at the team's address.
      __setDnsResolve4ForTest(async () => [server!.v4[0]]);
      const app = await shop();
      const [dom] = await db
        .select()
        .from(domainsTable)
        .where(eq(domainsTable.appId, app.id));
      assert.match(dom.name, /\.apps\.acme\.com$/);
      assert.equal(dom.status, "valid");
      assert.equal(dom.certProvider, "letsencrypt");
      assert.equal(dom.ssl, true);
      // Outside the zone the team's own address is still the only right one.
      assert.equal(
        await checkDomainDns(
          "shop.example.com",
          await appServerAddresses(app.id),
        ),
        "misconfigured",
      );
    });
  });
});

test("the DNS records Deplo made follow an address given to the team, and back", async () => {
  const { cf, restore } = fakeCloudflare();
  const pointed = () => [...cf.records.values()].map((r) => r.content);
  try {
    await as(USER_1, () =>
      saveDnsProvider({
        provider: "cloudflare",
        zone: "example.com",
        apiToken: "cf-token-0123456789",
        teamIds: [TEAM_A],
        shared: false,
      }),
    );
    await as(USER_1, () => addDomain("prj_web", "app.example.com", {}));
    assert.deepEqual(pointed(), ["203.0.113.10"]);
    const id = await giveTeamA();
    assert.deepEqual(pointed(), [DEDICATED]);
    await staff(() => releaseAddress(id));
    assert.deepEqual(pointed(), ["203.0.113.10"]);
  } finally {
    restore();
  }
});
