import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import {
  dnsProviderTunnels,
  domainDnsRecords,
} from "../../db/schema/control-plane/dns-providers";
import {
  fakeCloudflare,
  type FakeCloudflare,
} from "../../cloudflare/cloudflare-test-helpers";
import {
  ContractVersion,
  HelloResponse,
  HostInfoResponse,
  TraefikConfigResponse,
} from "../../agent/gen/index.deplo.agent.v1";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  appTunnelService,
  hasTunnelConnector,
} from "../../deploy/panel-tunnel-stack";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import {
  __setDnsResolve4ForTest,
  __resetDnsResolve4ForTest,
} from "../domains/dns-check";
import { addDomain } from "../domains/crud";
import { saveDnsProvider } from "./store";
import {
  followAppAddress,
  followAppServer,
  reconcileTunnelDomains,
} from "./follow";
import { invalidateFrozen } from "../deplo-move/freeze";
import { resumeCutMoves } from "../../deploy/build/deployment-state";

let db: TestDb;
let pg: PGlite;
let cf: FakeCloudflare;
let restoreCf = () => {};
type FakeHost = { proxy: { yaml: string; applied: number; refuse: string } };

// Each server's agent as far as its proxy goes: hostInfo reads the stack, traefikConfig replaces it.
function fakeHosts() {
  const all = new Map<string, FakeHost>();
  __setAgentConnectorForTest(async (id) => {
    const h = all.get(id);
    if (!h) return null;
    return {
      hello: async () =>
        HelloResponse.fromPartial({
          agentVersion: "9.9.9",
          contractVersion: ContractVersion.CONTRACT_VERSION_V1,
          capabilities: ["hostops"],
          dockerAvailable: true,
        }),
      hostInfo: async () =>
        HostInfoResponse.fromPartial({ traefikComposeYaml: h.proxy.yaml }),
      traefikConfig: async (req: { composeYaml?: string }) => {
        if (h.proxy.refuse)
          return TraefikConfigResponse.fromPartial({
            ok: false,
            error: h.proxy.refuse,
          });
        if (req.composeYaml) h.proxy.yaml = req.composeYaml;
        h.proxy.applied++;
        return TraefikConfigResponse.fromPartial({ ok: true });
      },
      close: () => {},
    } as unknown as AgentConnection;
  });
  return {
    host(id: string, over: FakeHost): FakeHost {
      all.set(id, over);
      return over;
    },
    restore: () => __setAgentConnectorForTest(),
  };
}

let fleet: ReturnType<typeof fakeHosts>;
let hosts: Record<string, FakeHost> = {};

const OWNER = "owner1";
const HOST = "deplo.example.com";
const PROXY = "http://deplo-traefik:80";
const STACK = `services:
  traefik:
    image: traefik:v3.7
    container_name: deplo-traefik
networks:
  deplo:
    external: true
`;

const as = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: OWNER, teamId: TEAM_A }, fn);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setDnsResolve4ForTest(async () => []);
});

after(async () => {
  __resetTestDb();
  __resetDnsResolve4ForTest();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
  await pg.exec(
    "truncate table dns_providers, activities restart identity cascade;",
  );
  await seedIdentity(db, {
    users: [{ id: OWNER, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedServerRow(db, {
    id: "srv_2",
    name: "eu-2",
    ip: "10.0.0.2",
    host: "10.0.0.2",
  });
  await seedApp(db, { id: "prj_web" });
  await seedApp(db, { id: "prj_docs" });
  fleet = fakeHosts();
  hosts = {};
  for (const id of [SERVER_1, "srv_2"])
    hosts[id] = fleet.host(id, {
      proxy: { yaml: STACK, applied: 0, refuse: "" },
    });
  ({ cf, restore: restoreCf } = fakeCloudflare());
  invalidateFrozen();
});

afterEach(() => {
  restoreCf();
  fleet.restore();
  invalidateFrozen();
});

const connect = () =>
  as(() =>
    saveDnsProvider({
      provider: "cloudflare",
      zone: "example.com",
      apiToken: "cf-token-0123456789",
      teamIds: [TEAM_A],
      shared: false,
    }),
  );

const tunnelOn = async (serverId: string) =>
  (
    await db
      .select()
      .from(dnsProviderTunnels)
      .where(eq(dnsProviderTunnels.serverId, serverId))
  )[0]!;

const routed = (tunnelId: string) =>
  ((cf.tunnels.get(tunnelId)?.ingress ?? []) as { hostname?: string }[]).map(
    (r) => r.hostname,
  );

const records = () =>
  [...cf.records.values()]
    .filter((r) => r.name === HOST)
    .map((r) => ({ type: r.type, content: r.content }));

const runsOn = (appId: string, serverId: string) =>
  db.update(appsTable).set({ serverId }).where(eq(appsTable.id, appId));

const activity = async (appId: string) =>
  (await db.select().from(activities).where(eq(activities.appId, appId))).map(
    (a) => a.message,
  );

test("a tunnel domain follows its App to the server it runs on now, the connector started there first", async () => {
  const saved = await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  const first = await tunnelOn(SERVER_1);
  await runsOn("prj_web", "srv_2");

  assert.deepEqual(await followAppServer("prj_web"), {
    moved: [HOST],
    problems: [],
  });
  const second = await tunnelOn("srv_2");
  assert.ok(
    hasTunnelConnector(hosts.srv_2.proxy.yaml, appTunnelService(saved.id)),
  );
  assert.deepEqual(records(), [
    { type: "CNAME", content: `${second.tunnelId}.cfargotunnel.com` },
  ]);
  // The tunnel hands the hostname to that server's proxy by its name, never by an address.
  assert.deepEqual(cf.tunnels.get(second.tunnelId)?.ingress, [
    { hostname: HOST, service: PROXY },
    { service: "http_status:404" },
  ]);
  assert.deepEqual(routed(first.tunnelId), [undefined]);
  const [row] = await db.select().from(domainDnsRecords);
  assert.equal(row.tunnelId, second.id);
  assert.ok(
    (await activity("prj_web")).includes(
      `Moved ${HOST} to the Cloudflare Tunnel on eu-2, where prj_web runs now`,
    ),
  );

  const calls = cf.calls.length;
  assert.deepEqual(await followAppServer("prj_web"), {
    moved: [],
    problems: [],
  });
  assert.equal(cf.calls.length, calls, "nothing to do the second time");
});

test("a path another App serves on the hostname rides on its record and moves with it", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  const made = cf.records.size;
  const docs = await as(() =>
    addDomain("prj_docs", HOST, { pathPrefix: "/docs" }),
  );
  assert.equal(docs.tunnel, true, "served the way the hostname is");
  assert.equal(cf.records.size, made, "no record of its own");
  const first = await tunnelOn(SERVER_1);
  await runsOn("prj_web", "srv_2");
  await runsOn("prj_docs", "srv_2");

  assert.deepEqual(
    await followAppServer("prj_docs"),
    { moved: [], problems: [] },
    "the path follows the App on the whole host",
  );
  assert.deepEqual(await followAppServer("prj_web"), {
    moved: [HOST],
    problems: [],
  });
  const second = await tunnelOn("srv_2");
  const rows = await db.select().from(domainDnsRecords);
  assert.deepEqual(
    rows.map((r) => r.tunnelId),
    [second.id, second.id],
  );
  assert.equal(new Set(rows.map((r) => r.recordId)).size, 1);
  assert.deepEqual(routed(first.tunnelId), [undefined]);
});

test("a hostname waits for the connector on the new server before it moves", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  const first = await tunnelOn(SERVER_1);
  await runsOn("prj_web", "srv_2");

  cf.connectedStatus = "inactive";
  assert.deepEqual(await followAppServer("prj_web"), {
    moved: [],
    problems: [],
  });
  assert.deepEqual(records(), [
    { type: "CNAME", content: `${first.tunnelId}.cfargotunnel.com` },
  ]);
  const second = await tunnelOn("srv_2");
  assert.deepEqual(routed(second.tunnelId), [undefined]);

  cf.connectedStatus = "healthy";
  await reconcileTunnelDomains();
  assert.deepEqual(records(), [
    { type: "CNAME", content: `${second.tunnelId}.cfargotunnel.com` },
  ]);
});

test("a route changed by hand in Cloudflare is put back, naming the proxy and never an address", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  const t = await tunnelOn(SERVER_1);
  const wanted = cf.tunnels.get(t.tunnelId)!.ingress;
  cf.tunnels.get(t.tunnelId)!.ingress = [
    { hostname: HOST, service: "http://203.0.113.7:80" },
    { service: "http_status:404" },
  ];

  await reconcileTunnelDomains();
  assert.deepEqual(cf.tunnels.get(t.tunnelId)!.ingress, wanted);
  const calls = cf.calls.length;
  await reconcileTunnelDomains();
  assert.equal(
    cf.calls.slice(calls).filter((c) => !c.startsWith("GET")).length,
    0,
    "a tunnel that routes right is left alone",
  );
});

test("an address record Deplo made follows its App to another server, once", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST));
  const before = records();
  assert.equal(before.length, 1);
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_web",
    status: "ready",
    serverId: SERVER_1,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await seedDeployment(db, {
    id: "dpl_2",
    appId: "prj_web",
    status: "ready",
    serverId: "srv_2",
    createdAt: "2026-01-02T00:00:00.000Z",
  });
  await runsOn("prj_web", "srv_2");

  assert.deepEqual(await followAppAddress("prj_web"), {
    moved: [HOST],
    problems: [],
  });
  assert.deepEqual(records(), [{ type: "A", content: "10.0.0.2" }]);

  await seedDeployment(db, {
    id: "dpl_3",
    appId: "prj_web",
    status: "ready",
    serverId: "srv_2",
    createdAt: "2026-01-03T00:00:00.000Z",
  });
  const calls = cf.calls.length;
  await followAppAddress("prj_web");
  assert.equal(
    cf.calls.length,
    calls,
    "a deploy that did not move asks nothing",
  );
});

test("a move finished after a restart points the record at the new server", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST));
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_web",
    status: "ready",
    serverId: "srv_2",
  });
  await db
    .update(appsTable)
    .set({
      serverId: "srv_2",
      migrateFromServerId: SERVER_1,
      latestDeploymentId: "dpl_1",
    })
    .where(eq(appsTable.id, "prj_web"));
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({ capabilities: [] }),
        readStack: async () => ({ exists: false, yaml: "" }),
        close: () => {},
      }) as unknown as AgentConnection,
  );

  assert.deepEqual(await resumeCutMoves(), ["prj_web"]);
  assert.deepEqual(records(), [{ type: "A", content: "10.0.0.2" }]);
});

const heldAddress = async () =>
  (await db.select().from(domainDnsRecords))[0]?.address;
const serverAt = (ip: string, host = ip) =>
  db
    .update(serversTable)
    .set({ ip, host })
    .where(eq(serversTable.id, SERVER_1));

test("an address record follows a server that changed address, and a try that failed is made again", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST));
  assert.equal(await heldAddress(), "10.0.0.1");
  await serverAt("10.0.0.7");

  cf.failNext = { match: /^POST .*dns_records/, status: 500, message: "down" };
  const failed = await followAppAddress("prj_web");
  assert.deepEqual(failed.moved, []);
  assert.equal(failed.problems.length, 1);
  assert.deepEqual(records(), [{ type: "A", content: "10.0.0.1" }]);

  assert.deepEqual(await followAppAddress("prj_web"), {
    moved: [HOST],
    problems: [],
  });
  assert.deepEqual(records(), [{ type: "A", content: "10.0.0.7" }]);
  assert.equal(await heldAddress(), "10.0.0.7");
});

test("a record on another address the server still has stays there, and nothing is asked", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST));
  await serverAt("10.0.0.9", "10.0.0.1");
  const calls = cf.calls.length;
  assert.deepEqual(await followAppAddress("prj_web"), {
    moved: [],
    problems: [],
  });
  assert.equal(cf.calls.length, calls);
});

test("a record from before Deplo kept its address is read once, and one changed by hand is left alone", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST));
  await db.update(domainDnsRecords).set({ address: null });
  const calls = cf.calls.length;
  await followAppAddress("prj_web");
  await followAppAddress("prj_web");
  assert.deepEqual(
    cf.calls.slice(calls).map((c) => c.split(" ")[0]),
    ["GET"],
  );
  assert.equal(await heldAddress(), "10.0.0.1");

  await db.update(domainDnsRecords).set({ address: null });
  await serverAt("10.0.0.7");
  assert.deepEqual((await followAppAddress("prj_web", "10.0.0.1")).moved, [
    HOST,
  ]);
  assert.deepEqual(records(), [{ type: "A", content: "10.0.0.7" }]);

  await db.update(domainDnsRecords).set({ address: null });
  const [id, record] = [...cf.records.entries()][0]!;
  cf.records.set(id, { ...record, content: "198.51.100.77" });
  await followAppAddress("prj_web");
  assert.deepEqual(records(), [{ type: "A", content: "198.51.100.77" }]);
});

test("a tunnel domain whose tunnel went with its server is never turned into an address", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  await db.delete(dnsProviderTunnels);
  const before = records();
  await followAppAddress("prj_web");
  assert.deepEqual(records(), before);
});

test("a second path of the same App on a tunnel hostname goes through the tunnel too", async () => {
  await connect();
  await as(() => addDomain("prj_web", HOST, { tunnel: true }));
  const made = cf.records.size;
  const api = await as(() =>
    addDomain("prj_web", HOST, { pathPrefix: "/api" }),
  );
  assert.equal(api.tunnel, true);
  assert.equal(cf.records.size, made, "no record of its own");
});
