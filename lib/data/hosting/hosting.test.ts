import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { runWithIdentity } from "../../auth/request-context";
import {
  __setAgentConnectorForTest,
  gateConnection,
} from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
  HOST_AUDIT_CAPABILITY,
  HOST_GUARD_CAPABILITY,
  SMTP_BLOCK_CAPABILITY,
  USERNS_REMAP_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { AGENT_VERSION } from "../../version";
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
import { prepareDeployNetwork } from "../ip-pool/egress";
import { setAppBuildServer } from "../apps/build-settings";
import { createApp } from "../apps/create";
import { resolveTeamServer } from "../databases/server-ports";
import { assertQuotaServer, placeQuotaWorkload } from "../quotas/placement";
import { setTeamQuota } from "../quotas/quota";
import { addServer, reissueBootstrap } from "../servers/enrollment";
import { getServerById } from "../servers/roster";
import { setTeamSmtp } from "./smtp";
import {
  acceptSharedUserIds,
  auditServerHostReach,
  hostingLinkSetup,
  networkLogDays,
  serverHostAudit,
  setNetworkLogDays,
  writeNetworkLogDays,
} from "./server-setup";
import { serversRefusedForSharedUserIds, sharedUserIdsRefused } from "./userns";

const STAFF = "user_staff";
const PROFILE = Symbol.for("deplo.instance-profile");
const ALL = [
  SMTP_BLOCK_CAPABILITY,
  HOST_GUARD_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
  ACCESS_LOG_CAPABILITY,
  HOST_AUDIT_CAPABILITY,
];
const NET_A = `deplo-team-${TEAM_A}`;

let db: TestDb;
let pg: PGlite;
interface Call {
  server: string;
  rpc: string;
  arg: unknown;
}
let calls: Call[] = [];
let connects = 0;
let caps: Record<string, string[]> = {};
let down = new Set<string>();
let failsFor = "";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_PUBLIC_URL = "http://deplo.acme.com";
  __setAgentConnectorForTest(async (server) => {
    connects++;
    if (down.has(server)) throw new Error("offline");
    const log =
      (rpc: string, answer: unknown = {}) =>
      async (arg: unknown) => {
        calls.push({ server, rpc, arg });
        return answer;
      };
    return {
      hello: async () => ({ capabilities: caps[server] ?? ALL }),
      applyHostFirewall: log("applyHostFirewall"),
      applyServerLogs: log("applyServerLogs"),
      applyTeamSmtp: async (req: { teamId: string }) => {
        if (req.teamId === failsFor) throw new Error("nft failed");
        return log("applyTeamSmtp", { missingNetworks: [] })(req);
      },
      auditHostReach: log("auditHostReach", {
        findings: 1,
        probes: [
          {
            target: "host sshd",
            address: "10.0.0.1",
            port: 22,
            reachable: true,
            expected: false,
          },
          {
            target: "proxy",
            address: "10.0.0.1",
            port: 443,
            reachable: true,
            expected: true,
          },
        ],
      }),
      close() {},
    } as unknown as AgentConnection;
  });
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

const setProfile = (profile: "standard" | "hosting") => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = profile;
};

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table team_quotas, server_reach_probes, server_agent_capabilities, instance_settings, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  setProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  // A hosting Deplo asks its staff for a second factor.
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
  calls = [];
  connects = 0;
  caps = {};
  down = new Set();
  failsFor = "";
});

const as = <T>(userId: string, fn: () => Promise<T>, teamId = TEAM_A) =>
  runWithIdentity({ userId, teamId }, fn);
const staff = <T>(fn: () => Promise<T>) => as(STAFF, fn, TEAM_B);
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const link = (capabilities = ALL) =>
  hostingLinkSetup(SERVER_1, { capabilities });
const sent = (): Call[] => calls;
const rpcs = () => calls.map((c) => c.rpc);
const nameOf = async (id: string) => (await getServerById(id))!.name;
const reports = (serverId: string, capability: string) =>
  pg.query(
    `insert into server_agent_capabilities (server_id, capability, agent_version, reported_at) values ($1, $2, '0.6.0', now())`,
    [serverId, capability],
  );
const logDays = (connections: number, access: number) => ({
  connections: { enabled: true, keepDays: connections, maxMb: 10240 },
  access: { enabled: true, keepDays: access, maxMb: 10240 },
});

test("standard profile: link sends no host-guard rpc", async () => {
  setProfile("standard");
  await link();
  assert.equal(connects, 0);
});

test("hostingLinkSetup with an empty capability list sends nothing", async () => {
  await link([]);
  assert.equal(connects, 0);
});

test("a storage server is left alone at its link", async () => {
  await db.update(serversTable).set({ storageOnly: true });
  await link();
  assert.equal(connects, 0);
});

test("hosting: link applies firewall and server logs with 30 and 90 days", async () => {
  await link();
  assert.deepEqual(rpcs(), [
    "applyHostFirewall",
    "applyTeamSmtp",
    "applyServerLogs",
    "auditHostReach",
  ]);
  assert.deepEqual(calls[0]!.arg, { blockSmtp: true, guardHost: true });
  assert.deepEqual(calls[2]!.arg, logDays(30, 90));
});

test("a port 25 closed while the server was off closes at its next link", async () => {
  await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await seedServer(db, "srv_far", { provisioned: true });
  await staff(() => setTeamSmtp(TEAM_A, true));
  await staff(() => setTeamSmtp(TEAM_B, true));
  down.add(SERVER_1);
  assert.deepEqual(await staff(() => setTeamSmtp(TEAM_A, false)), {
    open: false,
    notApplied: [await nameOf(SERVER_1)],
  });
  down.clear();
  calls = [];
  await link();
  const smtp = () =>
    sent()
      .filter((c) => c.rpc === "applyTeamSmtp")
      .map((c) => c.arg as { teamId: string; open: boolean })
      .sort((a, b) => a.teamId.localeCompare(b.teamId));
  const both = [
    { teamId: TEAM_A, open: false, networks: [NET_A] },
    { teamId: TEAM_B, open: true, networks: [`deplo-team-${TEAM_B}`] },
  ].sort((a, b) => a.teamId.localeCompare(b.teamId));
  assert.deepEqual(smtp(), both);

  // Nothing of theirs runs there.
  calls = [];
  await hostingLinkSetup("srv_far", { capabilities: ALL });
  assert.deepEqual(smtp(), []);

  // One team that fails holds back neither the others nor the logs.
  calls = [];
  failsFor = both[0]!.teamId;
  await link();
  assert.deepEqual(smtp(), [both[1]]);
  assert.ok(rpcs().includes("applyServerLogs"));

  calls = [];
  await link([HOST_GUARD_CAPABILITY]);
  assert.deepEqual(rpcs(), ["applyHostFirewall"]);
});

test("the host check runs once by itself, then only when staff ask", async () => {
  await link();
  const first = await staff(() => serverHostAudit(SERVER_1));
  assert.equal(first.findings, 1);
  assert.equal(first.probes.length, 2);
  assert.ok(first.checkedAt);
  calls = [];
  await link();
  assert.ok(!rpcs().includes("auditHostReach"));

  calls = [];
  await assert.rejects(as(USER_1, () => auditServerHostReach(SERVER_1)));
  await assert.rejects(as(USER_1, () => serverHostAudit(SERVER_1)));
  assert.deepEqual(calls, []);
  const again = await staff(() => auditServerHostReach(SERVER_1));
  assert.deepEqual(rpcs(), ["auditHostReach"]);
  assert.equal(again.probes.length, 2);
  caps[SERVER_1] = [];
  await assert.rejects(
    staff(() => auditServerHostReach(SERVER_1)),
    refusal("servers.hosting.auditTooOld"),
  );
});

test("each link call follows its own capability", async () => {
  await link([HOST_GUARD_CAPABILITY, EGRESS_LOG_CAPABILITY]);
  assert.deepEqual(rpcs(), ["applyHostFirewall", "applyServerLogs"]);
  assert.deepEqual(calls[0]!.arg, { blockSmtp: false, guardHost: true });
  assert.deepEqual(calls[1]!.arg, {
    connections: { enabled: true, keepDays: 30, maxMb: 10240 },
    access: { enabled: false, keepDays: 90, maxMb: 10240 },
  });
});

test("hosting: a server without userns-remap is refused unless accepted", async () => {
  const plain = {
    storageOnly: false,
    importOnly: false,
    acceptSharedUserIds: false,
    deploHost: false,
  };
  assert.equal(sharedUserIdsRefused(plain, []), true);
  assert.equal(sharedUserIdsRefused(plain, [USERNS_REMAP_CAPABILITY]), false);
  assert.equal(sharedUserIdsRefused({ ...plain, deploHost: true }, []), false);
  assert.equal(
    sharedUserIdsRefused({ ...plain, storageOnly: true }, []),
    false,
  );

  let closed = 0;
  const reach = (capabilities: string[]) =>
    gateConnection(
      {
        hello: async () => ({ agentVersion: AGENT_VERSION, capabilities }),
        close: () => void closed++,
      } as unknown as AgentConnection,
      AGENT_VERSION,
      SERVER_1,
    );
  const apart = [HOST_AUDIT_CAPABILITY];
  await assert.rejects(
    staff(() => reach(apart)),
    refusal("servers.hosting.sharedUserIds"),
  );
  assert.equal(closed, 1);
  // Every agent since the audit reports it: without it the agent is only old.
  await assert.rejects(
    staff(() => reach([])),
    refusal("servers.hosting.agentTooOld"),
  );
  await assert.rejects(
    as(USER_1, () => reach(apart)),
    refusal("servers.hosting.unavailable"),
  );
  await assert.rejects(reach(apart), refusal("servers.hosting.unavailable"));
  await reach([USERNS_REMAP_CAPABILITY]);
  await db.update(serversTable).set({ acceptSharedUserIds: true });
  await reach([]);
  await db.update(serversTable).set({ acceptSharedUserIds: false });
  setProfile("standard");
  await reach([]);
});

test("the Servers pages name a refused server only once it said what it can do", async () => {
  const server = (await getServerById(SERVER_1))!;
  const refused = () => serversRefusedForSharedUserIds([server]);
  assert.deepEqual(await refused(), new Map());
  await reports(SERVER_1, "ip.bind");
  assert.deepEqual(await refused(), new Map([[SERVER_1, "agentTooOld"]]));
  await reports(SERVER_1, HOST_AUDIT_CAPABILITY);
  assert.deepEqual(await refused(), new Map([[SERVER_1, "sharedUserIds"]]));
  setProfile("standard");
  assert.deepEqual(await refused(), new Map());
});

test("placement names a refused server's own reason, and never picks it", async () => {
  await reports(SERVER_1, HOST_AUDIT_CAPABILITY);
  const first = (await getServerById(SERVER_1))!;
  for (const [who, why] of [
    [STAFF, "servers.hosting.sharedUserIds"],
    [USER_1, "servers.hosting.unavailable"],
  ] as const) {
    await assert.rejects(
      as(who, () => assertQuotaServer(TEAM_A, first)),
      refusal(why),
    );
    await assert.rejects(
      as(who, () => placeQuotaWorkload(TEAM_A, [first])),
      refusal(why),
    );
  }
  await seedServer(db, "srv_2", { provisioned: true });
  const second = (await getServerById("srv_2"))!;
  await staff(() => setTeamQuota(TEAM_A, { memoryMb: 1024 }));
  assert.equal(
    (await placeQuotaWorkload(TEAM_A, [first, second]))?.id,
    "srv_2",
  );
  await pg.exec(`update servers set memory_mb = 600 where id = 'srv_2'`);
  const noRoom = (mine: string) => (e: unknown) => {
    const { message } = e as Error;
    assert.ok(message.includes(`${first.name} ${mine}`), message);
    assert.ok(message.includes(`${second.name} doesn't have enough memory`));
    return refusal("teams.quota.noRoom")(e);
  };
  const place = () => placeQuotaWorkload(TEAM_A, [first, second]);
  await assert.rejects(staff(place), noRoom("cannot keep customers'"));
  await assert.rejects(as(USER_1, place), noRoom("cannot be used right now"));
});

test("without a plan, a refused server counts as not there, wherever it is in the list", async () => {
  await pg.exec("delete from apps");
  await seedServer(db, "srv_2", { provisioned: true });
  await seedServer(db, "srv_3", { provisioned: true });
  const ids = [SERVER_1, "srv_2", "srv_3"];
  const order = async (id: string, at: number) =>
    pg.query(`update servers set created_at = $1 where id = $2`, [
      `2026-01-0${at + 1}T00:00:00Z`,
      id,
    ]);
  for (const [at, id] of ids.entries()) await order(id, at);
  const database = () => as(USER_1, () => resolveTeamServer(TEAM_A));
  const pick = refusal("databases.server.pick");
  for (const refused of ids) {
    await pg.exec("delete from server_agent_capabilities");
    await reports(refused, HOST_AUDIT_CAPABILITY);
    await assert.rejects(database(), pick, `${refused} refused, two left`);
  }
  for (const left of ids) {
    await pg.exec("delete from server_agent_capabilities");
    for (const id of ids)
      if (id !== left) await reports(id, HOST_AUDIT_CAPABILITY);
    assert.equal((await database()).id, left);
  }
});

test("a new App without a plan lands on the first server not refused", async () => {
  await reports(SERVER_1, HOST_AUDIT_CAPABILITY);
  await seedServer(db, "srv_2", { provisioned: true });
  await pg.exec(
    `update servers set created_at = '2030-01-01' where id = 'srv_2'`,
  );
  const make = (buildServerId?: string) =>
    as(USER_1, () =>
      createApp({
        name: "shop",
        source: "docker-image",
        dockerImage: "nginx:1",
        repo: null,
        buildServerId,
        noAutoDomain: true,
        deploy: false,
      }),
    );
  await assert.rejects(
    make(SERVER_1),
    refusal("servers.hosting.unavailable"),
    "nor may a member pick it to build",
  );
  const made = await make();
  assert.equal(made.serverId, "srv_2");
  await assert.rejects(
    as(USER_1, () => setAppBuildServer(made.id, { buildServerId: SERVER_1 })),
    refusal("servers.hosting.unavailable"),
  );
});

test("setTeamSmtp opens port 25 for that team only", async () => {
  await assert.rejects(as(USER_1, () => setTeamSmtp(TEAM_A, true)));
  assert.deepEqual(calls, []);
  assert.deepEqual(await staff(() => setTeamSmtp(TEAM_A, true)), {
    open: true,
    notApplied: [],
  });
  assert.deepEqual(calls, [
    {
      server: SERVER_1,
      rpc: "applyTeamSmtp",
      arg: { teamId: TEAM_A, open: true, networks: [NET_A] },
    },
  ]);
  const rows = await db
    .select({ id: teamsTable.id, open: teamsTable.smtpOpen })
    .from(teamsTable);
  for (const r of rows) assert.equal(r.open, r.id === TEAM_A, r.id);
  const [entry] = await db.select().from(activities);
  assert.equal(entry!.type, "instance");
  assert.equal(entry!.teamId, TEAM_A);
});

test("a server that missed the change is named, and takes it at the next deploy", async () => {
  await staff(() => setTeamSmtp(TEAM_A, true));
  down.add(SERVER_1);
  assert.deepEqual(await staff(() => setTeamSmtp(TEAM_A, false)), {
    open: false,
    notApplied: [await nameOf(SERVER_1)],
  });
  down.clear();
  calls = [];
  const deploy = (capabilities: string[]) =>
    prepareDeployNetwork(capabilities, {
      serverId: SERVER_1,
      appId: "prj_web",
      network: "deplo-env-new",
    });
  await deploy([]);
  assert.deepEqual(calls, []);
  await deploy(ALL);
  assert.deepEqual(
    sent().map((c) => c.arg),
    [{ teamId: TEAM_A, open: false, networks: [NET_A, "deplo-env-new"] }],
  );
});

test("standard profile: port 25 is refused with a reason, and no deploy sends it", async () => {
  setProfile("standard");
  await assert.rejects(
    as(USER_1, () => setTeamSmtp(TEAM_A, true)),
    refusal("access.instanceAdminOnly"),
  );
  for (const open of [true, false])
    await assert.rejects(
      staff(() => setTeamSmtp(TEAM_A, open)),
      refusal("teams.smtpNotBlocked"),
    );
  assert.deepEqual(await db.select().from(activities), []);
  await prepareDeployNetwork(ALL, {
    serverId: SERVER_1,
    appId: "prj_web",
    network: NET_A,
  });
  assert.equal(connects, 0);
});

test("setNetworkLogDays re-sends applyServerLogs with the new days", async () => {
  await seedServer(db, "srv_old", { provisioned: true });
  await seedServer(db, "srv_off", { provisioned: true });
  await seedServer(db, "srv_new", { provisioned: false });
  caps.srv_old = [];
  down.add("srv_off");
  await assert.rejects(
    as(USER_1, () => setNetworkLogDays({ connections: 10, access: 20 })),
  );
  assert.equal(connects, 0);
  assert.deepEqual(
    await staff(() => setNetworkLogDays({ connections: 10, access: 20 })),
    { connections: 10, access: 20, notApplied: [await nameOf("srv_off")] },
  );
  assert.deepEqual(calls, [
    { server: SERVER_1, rpc: "applyServerLogs", arg: logDays(10, 20) },
  ]);

  calls = [];
  await staff(() => setNetworkLogDays({ access: 7 }));
  assert.deepEqual(sent()[0]!.arg, logDays(10, 7));
  calls = [];
  await link();
  assert.deepEqual(
    sent().find((c) => c.rpc === "applyServerLogs")!.arg,
    logDays(10, 7),
  );
});

test("network logs are kept a whole number of days, at least one", async () => {
  for (const days of [0, -1, 1.5, NaN, Infinity, 2 ** 31])
    await assert.rejects(
      staff(() => setNetworkLogDays({ connections: days, access: 90 })),
      refusal("instance.networkLogDays"),
      String(days),
    );
  assert.deepEqual(await networkLogDays(), { connections: 30, access: 90 });
  assert.deepEqual(await db.select().from(instanceSettings), []);
  assert.equal(connects, 0);
});

test("standard profile: the log days and the host check are refused, and reach no server", async () => {
  setProfile("standard");
  for (const run of [
    () => setNetworkLogDays({ connections: 5, access: 5 }),
    () => auditServerHostReach(SERVER_1),
  ])
    await assert.rejects(staff<unknown>(run), refusal("teams.hostingOnly"));
  assert.deepEqual(await networkLogDays(), { connections: 30, access: 90 });
  assert.equal(connects, 0);
});

test("enrollment command carries DEPLO_HOSTING=1 in hosting only", async () => {
  const add = (acceptSharedUserIds?: boolean) =>
    staff(() =>
      addServer({ name: "eu-1", acceptUnencrypted: true, acceptSharedUserIds }),
    );
  const again = (id: string) =>
    staff(() => reissueBootstrap(id, { acceptUnencrypted: true }));

  const { server, installCommand } = await add(true);
  assert.match(installCommand, / env DEPLO_HOSTING=1 bash /);
  assert.equal((await getServerById(server.id))!.acceptSharedUserIds, true);
  // Never linked: still a new server, so its installer still wants a clean machine.
  assert.match(
    (await again(server.id)).installCommand,
    / env DEPLO_HOSTING=1 bash /,
  );
  assert.match(
    (await again(SERVER_1)).installCommand,
    / env DEPLO_HOSTING=1 DEPLO_REINSTALL=1 bash /,
  );
  await db
    .update(serversTable)
    .set({ deploHost: true })
    .where(eq(serversTable.id, server.id));
  assert.match(
    (await again(server.id)).installCommand,
    / env DEPLO_HOSTING=1 DEPLO_REINSTALL=1 bash /,
  );

  setProfile("standard");
  const plain = await add();
  assert.doesNotMatch(plain.installCommand, /DEPLO_HOSTING/);
  assert.equal(
    (await getServerById(plain.server.id))!.acceptSharedUserIds,
    undefined,
  );
  assert.match(
    (await again(plain.server.id)).installCommand,
    / env DEPLO_REINSTALL=1 bash /,
  );
});

test("writeNetworkLogDays changes only the days given, as an instance event", async () => {
  const by = { actor: "Anna via hosting" };
  assert.deepEqual(await writeNetworkLogDays({ access: 7 }, by), {
    connections: 30,
    access: 7,
    notApplied: [],
  });
  assert.deepEqual(sent()[0]!.arg, logDays(30, 7));
  await assert.rejects(
    writeNetworkLogDays({ access: 0 }, by),
    refusal("instance.networkLogDays"),
  );
  await staff(() => setNetworkLogDays({ access: 8 }));
  const log = await db.select().from(activities);
  assert.deepEqual(
    log.map((a) => [a.teamId, a.actor]),
    [
      [null, by.actor],
      [TEAM_B, STAFF],
    ],
    "a person's entry stays in the team they were on",
  );
});

test("acceptSharedUserIds lets a refused server in, guarded at once", async () => {
  const by = { actor: "Anna via hosting" };
  await reports(SERVER_1, "ip.bind");
  const refused = async () =>
    (await serversRefusedForSharedUserIds([(await getServerById(SERVER_1))!]))
      .size;
  assert.equal(await refused(), 1);

  await acceptSharedUserIds(SERVER_1, true, by);
  assert.equal(await refused(), 0);
  // Its link was refused, so port 25 and the host guard were never set there.
  assert.deepEqual(rpcs(), [
    "applyHostFirewall",
    "applyTeamSmtp",
    "applyServerLogs",
    "auditHostReach",
  ]);

  await acceptSharedUserIds(SERVER_1, false, by);
  assert.equal(await refused(), 1);
  await acceptSharedUserIds(SERVER_1, false, by);
  assert.deepEqual(
    (await db.select().from(activities)).map((a) => [
      a.teamId,
      a.actor,
      a.messageKey,
    ]),
    [
      [null, by.actor, "instance.sharedUserIdsAccepted"],
      [null, by.actor, "instance.sharedUserIdsRefused"],
    ],
  );
  await assert.rejects(
    acceptSharedUserIds("srv_nobody", true, by),
    refusal("apps.server.notFound"),
  );
});

test("acceptSharedUserIds holds for a server that is offline: its next link sets it up", async () => {
  down.add(SERVER_1);
  await acceptSharedUserIds(SERVER_1, true, { actor: "hosting" });
  assert.equal((await getServerById(SERVER_1))!.acceptSharedUserIds, true);
  assert.deepEqual(rpcs(), []);
});
