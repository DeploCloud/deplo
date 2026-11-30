import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { parse } from "yaml";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { encryptSecret } from "../crypto";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "./identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import { seedServerRow } from "./infra-test-helpers";
import { appBuild, apps as appsTable } from "../db/schema/control-plane/apps";
import {
  clusterDnsZones,
  clusterMembers,
  clusterNameCerts,
  clusters as clustersTable,
  imageArchitectures,
  workloadPlacements,
} from "../db/schema/control-plane/clusters";
import {
  deploymentLogs,
  deployments as deploymentsTable,
} from "../db/schema/control-plane/deployments";
import {
  appTunnelDomains,
  appTunnels,
  dnsProviders,
} from "../db/schema/control-plane/dns-providers";
import { domains } from "../db/schema/control-plane/domains";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { __resetReleaseCacheForTests } from "../agent/release";
import { fakeRegistry } from "../registry/registry-test-helpers";
import type { DeployRequest } from "../agent/gen/agent";
import { __setClusterPinForTest } from "../infra/agent-client/cluster-host";
import {
  fakeClusterHosts,
  type FakeClusterHost,
} from "../infra/agent-client/cluster-test-helpers";
import {
  FILES_SOURCE_CAPABILITY,
  PROBE_CAPABILITY,
  SPREAD_CAPABILITY,
  STACK_CHECKOUT_CAPABILITY,
  STACK_PREBUILT_CAPABILITY,
  STOP_SERVICES_CAPABILITY,
} from "../infra/agent-client/hello-capabilities";
import { copyStackReleaseToMembers } from "./apps/stack-release";
import { agentProbeMount } from "../deploy/port-probe";
import { runDeploymentGuarded } from "../deploy/build/deploy-run";
import { deployOtherMembers } from "../deploy/build/spread-deploy";
import { __resetQueueForTest } from "../deploy/deploy-queue";
import { REPLICAS_MARK } from "../deploy/failover-offer";
import { OVERLAP_CAPABILITY } from "../deploy/overlap";
import { REPLICAS_CAPABILITY } from "../deploy/replicas";
import { rerouteApp } from "../deploy/build/reroute";
import { loadAppGraph } from "./app-graph-load";
import { deleteApp } from "./apps/delete";
import { startApp, stopApp } from "./apps/lifecycle";
import { flushFailoverBundles, type FailoverBundle } from "./clusters/bundles";
import {
  appEntrance,
  balanceClusterEntrances,
  lbOneServerNames,
  openClusterEntrances,
} from "./clusters/load-balancing";
import { createCluster } from "./clusters/manage";
import { removeClusterMember } from "./clusters/dissolve";
import { runEmptyingPass } from "./clusters/empty";
import { addClusterMember } from "./clusters/members";
import { appWaitingNote, recordPlacement } from "./clusters/placement";
import {
  replicaSpreadNote,
  SPREAD_AGENT,
  SPREAD_NO_CLOUDFLARE,
} from "./clusters/spread";
import { applyLeaderEvent } from "./clusters/watch";
import { placementEntries } from "./clusters/leader-sync";
import { invalidateFrozen } from "./deplo-move/freeze";
import { saveNotificationChannel } from "./notifications";
import { activities } from "../db/schema/control-plane/activity";
import { __resetCooldowns } from "../notify/cooldown";
import { __settleAlertsForTest } from "../notify/dispatch";
import { captureFetch } from "../notify/fetch-capture-test-helpers";
import { turnOnExperiments } from "./experiments-test-helpers";

let db: TestDb;
let pg: PGlite;
let fleet: ReturnType<typeof fakeClusterHosts>;
let hosts: Record<string, FakeClusterHost> = {};
let origFetch: typeof fetch;
const origIp = process.env.DEPLO_SERVER_IP;

const SUMS =
  `${"a".repeat(64)}  deplo-cluster-linux-amd64\n` +
  `${"b".repeat(64)}  deplo-cluster-linux-arm64\n`;
const APP = "prj_1";
const MEMBERS = ["srv_2", "srv_3", "srv_4"];
const CONNECTOR = "deplo-connector_web";
const everyone = { allTeams: true, teamIds: [] as string[] };
const enc = new TextEncoder();
const dec = new TextDecoder();
const answer = (v: unknown) => enc.encode(JSON.stringify(v));

// The leader: where it puts the replicas it is asked about, what it was asked, and the bundles sealed to it.
let leader: {
  identity: string;
  publicKey: string;
  held: Map<string, Uint8Array>;
  places: (string | null)[];
  asked: {
    replicas?: number;
    current?: string[];
    workload?: { archs?: string[] };
  }[];
};
let clusterId: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table clusters, failover_bundle_pushes, dns_providers, activities, registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await turnOnExperiments(db, "clusters");
  await seedServer(db, undefined, { deploHost: true });
  process.env.DEPLO_SERVER_IP = "10.0.0.1";
  for (const [i, id] of MEMBERS.entries()) {
    await seedServerRow(db, {
      id,
      ip: `10.0.0.${i + 2}`,
      host: `10.0.0.${i + 2}`,
    });
    await db
      .update(serversTable)
      .set({ agentCertFingerprint: String(i + 2).repeat(64), name: id })
      .where(eq(serversTable.id, id));
  }
  await db
    .update(serversTable)
    .set({ agentCertFingerprint: "1".repeat(64) })
    .where(eq(serversTable.id, SERVER_1));

  const age = await import("age-encryption");
  const identity = await age.generateX25519Identity();
  leader = {
    identity,
    publicKey: await age.identityToRecipient(identity),
    held: new Map(),
    places: ["srv_2", "srv_3", "srv_4"],
    asked: [],
  };
  fleet = fakeClusterHosts();
  hosts = {};
  hosts[SERVER_1] = fleet.host(SERVER_1, {
    status: {
      installed: true,
      running: true,
      version: "0.2.0",
      relay: true,
      member: false,
      relayLinks: 0,
    },
    leader: (method, payload) => {
      const body = payload.length ? JSON.parse(dec.decode(payload)) : {};
      if (method === "placement.place") {
        leader.asked.push(body);
        return answer(
          body.replicas ? { members: leader.places } : { member: "srv_2" },
        );
      }
      if (method === "leader.key")
        return answer({ publicKey: leader.publicKey });
      if (method === "leader.bundle.put") {
        leader.held.set(body.id, Buffer.from(body.sealed, "base64"));
        return answer({});
      }
      if (method === "leader.bundle.list") return answer({ bundles: [] });
      return payload;
    },
  });
  for (const id of MEMBERS) {
    hosts[id] = fleet.host(id);
    hosts[id].capabilities.push(
      "deploy.network",
      "deploy.image",
      "deploy.railpack",
      "deploy.ready-check",
      OVERLAP_CAPABILITY,
      REPLICAS_CAPABILITY,
      SPREAD_CAPABILITY,
    );
    hosts[id].extra = { listInstances: async () => [] };
  }
  __setClusterPinForTest({ version: "0.2.0", min: "0.2.0" });
  __resetReleaseCacheForTests();
  origFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(SUMS)) as typeof fetch;
  invalidateFrozen();

  // An App with three replicas on srv_2, which then joins the cluster with two more servers.
  await seedApp(db, { id: APP, slug: "web", repo: null, serverId: "srv_2" });
  await db
    .update(appsTable)
    .set({ source: "docker-image", dockerImage: "nginx:1.27", replicas: 3 })
    .where(eq(appsTable.id, APP));
  await db.insert(domains).values({
    id: "dom_1",
    appId: APP,
    name: "web.example.com",
    status: "valid",
    isPrimary: true,
    ssl: false,
    certProvider: "none",
    port: 3000,
    createdAt: "2026-11-08T00:00:00.000Z",
  });
  const cluster = await asAdmin(() => createCluster("eu", everyone));
  clusterId = cluster.id;
  await db
    .update(clustersTable)
    .set({ replicationEnabled: false, loadBalancingEnabled: false })
    .where(eq(clustersTable.id, clusterId));
  for (const id of MEMBERS)
    await asAdmin(() => addClusterMember(cluster.id, id));
  await seedDeployment(db, { id: "dpl_1", appId: APP, status: "queued" });
});

afterEach(async () => {
  __resetQueueForTest();
  await flushFailoverBundles();
  fleet.restore();
  __setClusterPinForTest(null);
  __resetReleaseCacheForTests();
  globalThis.fetch = origFetch;
  if (origIp === undefined) delete process.env.DEPLO_SERVER_IP;
  else process.env.DEPLO_SERVER_IP = origIp;
  invalidateFrozen();
});

const asAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

// The App's Cloudflare domain: its own tunnel serves it, so every server it runs on is reached.
async function withCloudflareDomain() {
  const now = "2026-11-08T00:00:00.000Z";
  await db.insert(dnsProviders).values({
    id: "dns_1",
    userId: USER_1,
    provider: "cloudflare",
    zoneName: "example.com",
    zoneId: "zone1",
    accountId: "acct1",
    apiTokenEnc: encryptSecret("cf-token"),
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(appTunnels).values({
    appId: APP,
    providerId: "dns_1",
    tunnelId: "tun_1",
    tokenEnc: encryptSecret("tunnel-token"),
    createdAt: now,
  });
  await db.insert(appTunnelDomains).values({
    domainId: "dom_1",
    appId: APP,
    providerId: "dns_1",
    active: true,
    createdAt: now,
  });
}

const placement = async () =>
  (
    await db
      .select()
      .from(workloadPlacements)
      .where(eq(workloadPlacements.workloadId, APP))
      .orderBy(asc(workloadPlacements.replica))
  ).map((r) => r.memberServerId);

const deployStatus = async (id = "dpl_1") =>
  (
    await db
      .select({ status: deploymentsTable.status })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, id))
  )[0]?.status;

const logs = async () =>
  (await db.select().from(deploymentLogs)).map((l) => l.text).join("\n");

type Stack = {
  services: Record<
    string,
    { container_name?: string; deploy?: { replicas?: number | string } }
  >;
};
const stackOf = (req: DeployRequest) => parse(req.composeYaml) as Stack;
const app = async () => (await loadAppGraph(APP))!;

async function openBundle(): Promise<FailoverBundle> {
  await flushFailoverBundles();
  const age = await import("age-encryption");
  const d = new age.Decrypter();
  d.addIdentity(leader.identity);
  return JSON.parse(await d.decrypt(leader.held.get(APP)!, "text"));
}

test("a server that joins with an App records one placement row per replica", async () => {
  assert.deepEqual(await placement(), ["srv_2", "srv_2", "srv_2"]);
});

test("a deploy spreads the replicas of an App with a Cloudflare domain: each server gets only its own, with a connector", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");

  // The leader placed them, told where each one runs now; the mirror holds one row per replica.
  assert.deepEqual(
    leader.asked.map((a) => [a.replicas, a.current]),
    [[3, ["srv_2", "srv_2", "srv_2"]]],
  );
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
  assert.equal((await app()).serverId, "srv_2");
  assert.equal(await deployStatus(), "ready");

  for (const id of MEMBERS) {
    assert.equal(hosts[id].deploys.length, 1, id);
    const req = hosts[id].deploys[0]!;
    const services = stackOf(req).services;
    assert.deepEqual(Object.keys(services).sort(), [CONNECTOR, "deplo-web"]);
    assert.equal(services["deplo-web"]!.deploy?.replicas, 1);
    // No fixed name: the leader can start a lost replica beside this one without replacing it.
    assert.equal(services["deplo-web"]!.container_name, undefined);
    assert.deepEqual(req.startAfterReady, [CONNECTOR]);
    // Every new replica is ready on this server before an old one stops.
    assert.match(req.standInComposeYaml, /deplo-web_next:/);
    assert.match(req.standInComposeYaml, /replicas: 1\n/);
  }
  // srv_2 went first: nothing starts elsewhere before the first server runs the release.
  assert.match(
    await logs(),
    /Starting 1 replica on srv_3(?!…)[\s\S]*Starting 1 replica on srv_4(?!…)/,
  );
});

test("replicas of a pulled image are only offered the servers its image runs on", async () => {
  await withCloudflareDomain();
  await db
    .update(serversTable)
    .set({ hostArch: "arm64" })
    .where(eq(serversTable.id, "srv_4"));
  await runDeploymentGuarded("dpl_1");
  // No registry described it: the kind of server it runs on, never any.
  assert.deepEqual(leader.asked[0]!.workload?.archs, ["amd64"]);

  await db.delete(imageArchitectures);
  fakeRegistry({ "library/nginx:1.27": ["amd64", "arm64"] });
  await db.update(appsTable).set({ replicas: 2 }).where(eq(appsTable.id, APP));
  await seedDeployment(db, { id: "dpl_2", appId: APP, status: "queued" });
  await runDeploymentGuarded("dpl_2");
  assert.deepEqual(leader.asked[1]!.workload?.archs, ["amd64", "arm64"]);
});

test("a server that takes two of three replicas renders two, the other one", async () => {
  await withCloudflareDomain();
  leader.places = ["srv_2", "srv_3", "srv_2"];
  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_2"]);
  const count = (id: string) =>
    stackOf(hosts[id].deploys[0]!).services["deplo-web"]!.deploy?.replicas;
  assert.equal(count("srv_2"), 2);
  assert.equal(count("srv_3"), 1);
  assert.equal(hosts.srv_4.deploys.length, 0);
});

test("the failover bundle of a spread App leaves the replica count to the leader", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");

  const bundle = await openBundle();
  assert.equal(bundle.deploymentId, "dpl_1");
  assert.equal(bundle.stack.scale, REPLICAS_MARK);
  const services = (parse(bundle.stack.composeYaml) as Stack).services;
  assert.equal(services["deplo-web"]!.deploy?.replicas, REPLICAS_MARK);
  assert.ok(services[CONNECTOR], "the connector starts with a moved replica");
  assert.deepEqual(bundle.stack.startAfterReady, [CONNECTOR]);
  // Putting a number where the mark is gives the stack a member is deployed.
  assert.equal(
    bundle.stack.composeYaml.replace(REPLICAS_MARK, "1"),
    hosts.srv_4.deploys[0]!.composeYaml,
  );
});

test("without a Cloudflare domain the replicas stay on one server, and the setting says why", async () => {
  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(leader.asked, []);
  assert.deepEqual(await placement(), ["srv_2", "srv_2", "srv_2"]);
  assert.equal(hosts.srv_2.deploys.length, 1);
  assert.equal(hosts.srv_3.deploys.length + hosts.srv_4.deploys.length, 0);
  const services = stackOf(hosts.srv_2.deploys[0]!).services;
  assert.deepEqual(Object.keys(services), ["deplo-web"]);
  assert.equal(services["deplo-web"]!.deploy?.replicas, 3);
  assert.equal(await replicaSpreadNote(await app()), SPREAD_NO_CLOUDFLARE);
  assert.equal(
    SPREAD_NO_CLOUDFLARE,
    "Its replicas stay on one server: without a Cloudflare domain, visitors reach only that one.",
  );
  assert.equal((await openBundle()).stack.scale, undefined);
});

test("the setting says how many servers the replicas are spread across", async () => {
  await withCloudflareDomain();
  assert.equal(
    await replicaSpreadNote(await app()),
    "Spread across 3 servers: if one stops, the others keep answering",
  );
  leader.places = ["srv_2", "srv_3", "srv_2"];
  await runDeploymentGuarded("dpl_1");
  assert.equal(
    await replicaSpreadNote(await app()),
    "Spread across 2 servers: if one stops, the others keep answering",
  );
  // One replica has nothing to spread.
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  assert.equal(await replicaSpreadNote(await app()), null);
});

test("before the first placement the setting counts only servers the leader could pick", async () => {
  await withCloudflareDomain();
  // One of the three is on its way out.
  await db
    .update(clusterMembers)
    .set({ emptyingSince: "2026-11-01T00:00:00.000Z" })
    .where(eq(clusterMembers.serverId, "srv_4"));
  assert.equal(
    await replicaSpreadNote(await app()),
    "Spread across 2 servers: if one stops, the others keep answering",
  );
  // And one is another kind of processor than the only one its image is known to run on.
  await db.delete(imageArchitectures);
  await db
    .update(serversTable)
    .set({ hostArch: "arm64" })
    .where(eq(serversTable.id, "srv_3"));
  assert.equal(await replicaSpreadNote(await app()), null);
});

test("a server agent too old to hold one replica keeps them together and says so", async () => {
  await withCloudflareDomain();
  hosts.srv_4.capabilities = hosts.srv_4.capabilities.filter(
    (c) => c !== SPREAD_CAPABILITY,
  );
  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(leader.asked, []);
  assert.deepEqual(await placement(), ["srv_2", "srv_2", "srv_2"]);
  assert.equal(hosts.srv_3.deploys.length, 0);
  assert.equal(await replicaSpreadNote(await app()), SPREAD_AGENT);
});

test("a server whose deploy fails keeps its release, the App goes on answering and the rest is not touched", async () => {
  await withCloudflareDomain();
  hosts.srv_3.extra = {
    deploy: async function* (req: DeployRequest) {
      hosts.srv_3.deploys.push(req);
      yield {
        seq: 1,
        result: {
          ready: false,
          error:
            "The new version did not start, so the old one is still online",
          commitSha: "",
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
        },
      };
    } as never,
  };
  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "error");
  assert.equal(hosts.srv_2.deploys.length, 1);
  assert.equal(hosts.srv_4.deploys.length, 0);
  assert.match(
    await logs(),
    /srv_3 kept the previous release, so prj_1 is still answering: srv_2 runs this one\. Deploy again to finish\./,
  );
  // The placement stands: the next deploy goes to the same three servers.
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
});

test("a deploy that fails before the release runs anywhere puts the placement back", async () => {
  await withCloudflareDomain();
  hosts.srv_2.extra = {
    deploy: async function* (req: DeployRequest) {
      hosts.srv_2.deploys.push(req);
      yield {
        seq: 1,
        result: {
          ready: false,
          error: "The image could not be pulled",
          commitSha: "",
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
        },
      };
    } as never,
  };
  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "error");
  assert.equal(hosts.srv_3.deploys.length, 0);
  // Nothing of this release runs on srv_3 or srv_4, so the mirror must not say it does.
  assert.deepEqual(await placement(), ["srv_2", "srv_2", "srv_2"]);
});

test("a deploy waits for the image only on the servers that run a replica; the rest get it afterwards", async () => {
  const sent = await deployOtherMembers({
    depId: "dpl_1",
    teamId: TEAM_A,
    project: { id: APP, name: "web", deployKey: "web", composeUpArgs: null },
    // Two replicas on two of the three servers: srv_4 runs none.
    plan: {
      members: [
        { serverId: "srv_2", replicas: 1 },
        { serverId: "srv_3", replicas: 1 },
      ],
      dropped: [],
      spread: true,
    },
    imageRef: "deplo/web:dpl_1",
    render: async () => ({
      composeYaml: "services: {}\n",
      env: {},
      network: "deplo-team-team_a",
    }),
  });
  assert.equal(sent, true);
  assert.deepEqual(
    hosts.srv_2.imageCopies.map((c) => c.targetFingerprint),
    ["3".repeat(64)],
  );
  assert.equal(hosts.srv_3.deploys.length, 1);
});

test("a server left with none of the replicas loses its copy of the stack", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  await db.update(appsTable).set({ replicas: 2 }).where(eq(appsTable.id, APP));
  leader.places = ["srv_2", "srv_3"];
  await seedDeployment(db, { id: "dpl_2", appId: APP, status: "queued" });
  await runDeploymentGuarded("dpl_2");

  assert.deepEqual(await placement(), ["srv_2", "srv_3"]);
  assert.equal(await deployStatus("dpl_2"), "ready");
  assert.equal(hosts.srv_4.deploys.length, 1);
  assert.ok(hosts.srv_4.stack.includes("destroy:web"));
  assert.ok(!hosts.srv_2.stack.includes("destroy:web"));
});

test("a settled spread is deployed without asking the leader again", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  await seedDeployment(db, { id: "dpl_2", appId: APP, status: "queued" });
  // A leader that cannot be reached must not hold up a deploy that moves nothing.
  hosts[SERVER_1].leader = () => {
    throw new Error("the leader is away");
  };
  await runDeploymentGuarded("dpl_2");

  assert.equal(await deployStatus("dpl_2"), "ready");
  assert.equal(leader.asked.length, 1);
  for (const id of MEMBERS) assert.equal(hosts[id].deploys.length, 2, id);
});

test("the replica count line shows the replicas still waiting for room", async () => {
  const record = (members: (string | null)[]) =>
    recordPlacement({
      clusterId,
      kind: "app",
      workloadId: APP,
      members,
      epoch: 1,
    });
  const note = async () => asAdmin(async () => appWaitingNote(await app()));

  assert.equal(await note(), null);
  await record(["srv_2", "srv_3", null]);
  assert.equal(await note(), "2 of 3 replicas running · waiting for room");
  await record([null, null, null]);
  assert.equal(await note(), "Waiting for room in eu");
});

const event = (seq: number, type: string, data: Record<string, unknown>) =>
  applyLeaderEvent(clusterId, {
    seq,
    type,
    cluster: clusterId,
    data,
  });

const activity = async () =>
  (await db.select().from(activities).where(eq(activities.appId, APP))).map(
    (a) => a.message,
  );

test("a replica the leader started elsewhere is told as a replica, not as a move of the App", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  await event(1, "placement", {
    kind: "app",
    workloadId: APP,
    members: ["srv_2", "srv_3", "srv_2"],
    epoch: 1,
  });
  await event(2, "failed_over", {
    kind: "app",
    workloadId: APP,
    from: "srv_4",
    to: "srv_2",
    reason: "stopped_answering",
  });

  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_2"]);
  assert.ok(
    (await activity()).includes(
      "Started a replica of prj_1 on srv_2: srv_4 stopped answering",
    ),
  );
});

test("a replica that found no room is told with the count, and the alert does not read as an App that is down", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  await asAdmin(() =>
    saveNotificationChannel(null, {
      kind: "webhook",
      name: "",
      enabled: true,
      url: "https://ops/hook",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["cluster_failover_waiting"],
    }),
  );
  __resetCooldowns();
  const capture = captureFetch();
  try {
    await event(1, "placement", {
      kind: "app",
      workloadId: APP,
      members: ["srv_2", "srv_3", ""],
      epoch: 1,
    });
    await event(2, "failover", {
      member: "srv_4",
      reason: "stopped_answering",
      moved: [],
      waiting: [
        { kind: "app", workloadId: APP, reason: "no_room", neededMb: 256 },
      ],
    });
    await __settleAlertsForTest();
  } finally {
    capture.restore();
  }

  assert.ok(
    (await activity()).includes(
      "prj_1: 2 of 3 replicas running · waiting for room. srv_4 stopped answering and no other server has room for the rest yet",
    ),
  );
  assert.equal(capture.calls.length, 1);
  assert.equal(
    (capture.calls[0]!.body as { title?: string }).title,
    "prj_1: 2 of 3 replicas running · waiting for room",
  );
});

// What a server runs after a deploy is the stack it was handed.
function running() {
  for (const id of MEMBERS)
    if (hosts[id].deploys[0])
      hosts[id].stacks.web = hosts[id].deploys.at(-1)!.composeYaml;
}

test("stopping and starting a spread App reaches every server that runs a replica", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");

  await asAdmin(() => stopApp(APP));
  for (const id of MEMBERS) assert.ok(hosts[id].stack.includes("stop:web"), id);
  await asAdmin(() => startApp(APP));
  for (const id of MEMBERS)
    assert.ok(hosts[id].stack.includes("start:web"), id);
});

test("a domain change is applied on every server, each keeping its own number of replicas", async () => {
  await withCloudflareDomain();
  leader.places = ["srv_2", "srv_3", "srv_2"];
  await runDeploymentGuarded("dpl_1");
  running();
  await db.insert(domains).values({
    id: "dom_2",
    appId: APP,
    name: "www.example.com",
    status: "valid",
    isPrimary: false,
    ssl: false,
    certProvider: "none",
    port: 3000,
    createdAt: "2026-11-08T00:00:00.000Z",
  });

  assert.equal(await rerouteApp(APP), "rerouted");
  const sent = (id: string) => {
    assert.equal(hosts[id].reroutes.length, 1, id);
    const yaml = hosts[id].reroutes[0]!.composeYaml;
    assert.match(yaml, /www\.example\.com/);
    const svc = (parse(yaml) as Stack).services["deplo-web"]!;
    assert.equal(svc.container_name, undefined);
    return svc.deploy?.replicas;
  };
  assert.equal(sent("srv_2"), 2);
  assert.equal(sent("srv_3"), 1);
  assert.equal(hosts.srv_4.reroutes.length, 0);
});

test("deleting a spread App removes it from every server", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");

  await asAdmin(() => deleteApp(APP));
  for (const id of MEMBERS)
    assert.ok(hosts[id].stack.includes("destroy:web"), id);
  assert.deepEqual(await placement(), []);
});

async function until(done: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await done()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`timed out waiting until ${what}`);
}

test("emptying a server moves only the replicas it runs, with a deploy that leaves the others running", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  leader.places = ["srv_2", "srv_3", "srv_2"];

  // srv_4 is not the server the App "runs on now", and still has to give its replica up.
  await asAdmin(() => removeClusterMember(clusterId, "srv_4"));
  await runEmptyingPass();
  await until(
    async () => !(await placement()).includes("srv_4"),
    "the replica left srv_4",
  );
  const moved = async () =>
    (await db.select().from(activities)).some(
      (a) =>
        a.message ===
        "Removed server srv_4 from cluster eu: everything it ran moved to the other servers",
    );
  await until(async () => {
    await runEmptyingPass();
    return moved();
  }, "srv_4 was emptied");

  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_2"]);
  assert.ok(hosts.srv_4.stack.includes("destroy:web"));
  // The leader was told which server is being removed from cluster eu, and asked where its replica goes.
  assert.deepEqual(leader.asked.at(-1)?.current, ["srv_2", "srv_3", "srv_4"]);
  assert.equal((await app()).serverId, "srv_2");
});

/** The cluster replicates and balances its visitors, in the mode given. */
const balancing = (mode: "nearest" | "most_available" = "nearest") =>
  db
    .update(clustersTable)
    .set({
      replicationEnabled: true,
      loadBalancingEnabled: true,
      loadBalancingMode: mode,
    })
    .where(eq(clustersTable.id, clusterId));

test("load balancing runs an App of one replica on every server, each beside its connector", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await withCloudflareDomain();
  await balancing();
  assert.equal(
    await replicaSpreadNote(await app()),
    "Load balancing runs it on 3 servers: visitors are shared between them",
  );

  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(
    leader.asked.map((a) => a.replicas),
    [3],
  );
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
  for (const id of MEMBERS) {
    const services = stackOf(hosts[id].deploys[0]!).services;
    assert.deepEqual(Object.keys(services).sort(), [CONNECTOR, "deplo-web"]);
    assert.equal(services["deplo-web"]!.deploy?.replicas, 1);
  }
});

/** The App becomes a pasted compose stack of one web service on its domain's port. */
const asStack = (volumes = "") =>
  db
    .update(appsTable)
    .set({
      source: "compose",
      dockerImage: null,
      replicas: 1,
      compose: `services:\n  web:\n    image: nginx:1.27\n    expose: ["3000"]\n${volumes}`,
    })
    .where(eq(appsTable.id, APP));

test("load balancing runs a compose stack that keeps no data on every server, each beside its connector", async () => {
  await asStack();
  for (const id of MEMBERS) hosts[id].capabilities.push("deploy.compose.multi");
  await withCloudflareDomain();
  await balancing();

  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "ready", await logs());
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
  for (const id of MEMBERS) {
    assert.equal(hosts[id].deploys.length, 1, id);
    const services = Object.keys(stackOf(hosts[id].deploys[0]!).services);
    assert.ok(services.includes(CONNECTOR), id);
  }
});

test("a compose stack with a folder of its server stays on that server", async () => {
  await asStack("    volumes:\n      - /srv/data:/data\n");
  for (const id of MEMBERS) hosts[id].capabilities.push("deploy.compose.multi");
  await withCloudflareDomain();
  await balancing();

  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(leader.asked, []);
  assert.equal(hosts.srv_3.deploys.length + hosts.srv_4.deploys.length, 0);
});

/** The App deploys the compose file of its repository; each server's read of it answers with `content`. */
async function asRepoStack(content: string) {
  await db
    .update(appsTable)
    .set({
      source: "github",
      repoProvider: "github",
      repoUrl: "https://github.com/acme/web",
      repoRepo: "acme/web",
      repoBranch: "main",
      dockerImage: null,
      replicas: 1,
      compose: content,
    })
    .where(eq(appsTable.id, APP));
  await db
    .update(appBuild)
    .set({ buildMethod: "compose", buildMethodAuto: false })
    .where(eq(appBuild.appId, APP));
  for (const id of MEMBERS) {
    hosts[id].capabilities.push(
      "deploy.compose.multi",
      "deploy.compose.source",
      "git.commit",
      STACK_PREBUILT_CAPABILITY,
      STACK_CHECKOUT_CAPABILITY,
      FILES_SOURCE_CAPABILITY,
    );
    hosts[id].extra.exportFiles = async function* () {};
    hosts[id].extra.importFiles = async (slug, _wipe, _chunks, source) => {
      hosts[id].stack.push(`${source ? "checkout" : "files"}:${slug}`);
      return { ok: true, error: "" };
    };
    hosts[id].extra.deploy = async function* (req: DeployRequest) {
      hosts[id].deploys.push(req);
      // The read leg carries no stack yet; every other one starts it, a checkout only fetches.
      const stack = req.composeYaml.trim() !== "" || req.checkoutOnly;
      yield {
        seq: 1,
        result: {
          ready: stack,
          error: "",
          commitSha: "c".repeat(40),
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          ...(stack
            ? {}
            : { sourceCompose: { path: "docker-compose.yml", content } }),
        },
      };
    };
  }
}

const REPO_STACK = `services:\n  web:\n    build: .\n    expose: ["3000"]\n`;

test("an explicit Compose app on a Cloudflare domain reads its file with no connector, then starts with one", async () => {
  await asRepoStack(REPO_STACK);
  await withCloudflareDomain();

  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "ready", await logs());
  const [read, stack] = hosts.srv_2.deploys;
  assert.equal(read!.composeYaml, "");
  assert.ok(Object.keys(stackOf(stack!).services).includes(CONNECTOR));
});

test("load balancing runs a repository's stack on every server from the images the first one built", async () => {
  await asRepoStack(REPO_STACK);
  await withCloudflareDomain();
  await balancing();

  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "ready", await logs());
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
  for (const id of MEMBERS) {
    const stacks = hosts[id].deploys.filter((r) => r.composeYaml.trim());
    assert.equal(stacks.length, 1, id);
    assert.equal(stacks[0]!.git?.commit, "c".repeat(40), id);
    assert.ok(
      Object.keys(stackOf(stacks[0]!).services).includes(CONNECTOR),
      id,
    );
  }
  // The others start the images srv_2 built: each was told to expect them before its deploy.
  const built = hosts.srv_2.imageCopies.map((c) => c.imageRef);
  assert.ok(
    built.length >= 2 && built.every((r) => /^deplo\/web-web:/.test(r)),
    String(built),
  );
  for (const id of ["srv_3", "srv_4"])
    assert.deepEqual(
      hosts[id].imageExpects.map((e) => e.imageRef),
      [built[0]],
      id,
    );
});

test("after a deploy every other member holds a repository stack's images and checks its commit out itself", async () => {
  await asRepoStack(REPO_STACK);

  await runDeploymentGuarded("dpl_1");
  assert.equal(await deployStatus(), "ready", await logs());

  const checkouts = (id: string) =>
    hosts[id].deploys.filter((r) => r.checkoutOnly);
  const ready = () =>
    ["srv_3", "srv_4"].every(
      (id) => hosts[id].imageExpects.length > 0 && checkouts(id).length > 0,
    );
  for (let i = 0; i < 100 && !ready(); i++)
    await new Promise((r) => setTimeout(r, 20));
  for (const id of ["srv_3", "srv_4"]) {
    assert.match(hosts[id].imageExpects[0]!.imageRef, /^deplo\/web-web:/, id);
    // From GitHub, at the release's commit: no agent hands a repository's checkout on.
    assert.equal(checkouts(id).length, 1, id);
    assert.equal(checkouts(id)[0]!.git?.commit, "c".repeat(40), id);
    assert.ok(!hosts[id].stack.includes("checkout:web"), id);
    assert.equal(hosts[id].deploys.length, 1, `${id} only checks it out`);
  }
});

test("an uploaded stack's checkout goes agent to agent, and only when it changes", async () => {
  await asRepoStack(REPO_STACK);
  await runDeploymentGuarded("dpl_1");
  const stored = (await app()).compose;
  await db
    .update(appsTable)
    .set({
      source: "upload",
      repoProvider: null,
      repoUrl: null,
      repoRepo: null,
      repoBranch: null,
      compose: stored,
    })
    .where(eq(appsTable.id, APP));
  const sync = async (uploadId: string) => {
    const a = await app();
    a.upload = {
      id: uploadId,
      filename: "web.zip",
      path: "/x",
      size: 1,
      uploadedAt: "2026-11-30T00:00:00.000Z",
    };
    await copyStackReleaseToMembers({
      app: a,
      serverId: "srv_2",
      deployKey: "web",
      commitSha: "",
    });
  };
  for (const id of MEMBERS) hosts[id].stack = [];
  await sync("upl_1");
  await sync("upl_1");
  for (const id of ["srv_3", "srv_4"])
    assert.deepEqual(
      hosts[id].stack.filter((s) => s.startsWith("checkout:")),
      ["checkout:web"],
      `${id}: copied once`,
    );
  await sync("upl_2");
  for (const id of ["srv_3", "srv_4"])
    assert.equal(
      hosts[id].stack.filter((s) => s.startsWith("checkout:")).length,
      2,
      `${id}: a new upload is copied again`,
    );
});

test("a repository's stack that writes to a folder of its checkout stays on one server", async () => {
  await asRepoStack(`${REPO_STACK}    volumes: ["./data:/data"]\n`);
  await withCloudflareDomain();
  await balancing();

  await runDeploymentGuarded("dpl_1");

  assert.equal(await deployStatus(), "ready", await logs());
  // The others only keep its checkout for a failover: none starts it.
  for (const id of ["srv_3", "srv_4"])
    assert.ok(
      hosts[id].deploys.every((r) => r.checkoutOnly || !r.composeYaml.trim()),
      id,
    );
});

test("load balancing leaves an App without a Cloudflare domain where its address points", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await runDeploymentGuarded("dpl_1");
  assert.deepEqual(leader.asked, []);
  assert.equal(hosts.srv_3.deploys.length + hosts.srv_4.deploys.length, 0);
});

test("the most available server alone keeps its connector, and back to the nearest every server takes visitors again", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await withCloudflareDomain();
  await balancing("most_available");
  await runDeploymentGuarded("dpl_1");
  for (const id of MEMBERS) {
    hosts[id].capabilities.push(STOP_SERVICES_CAPABILITY);
    hosts[id].stack = [];
  }
  // srv_3 has the most memory free; no live metrics, so what is placed decides.
  for (const id of MEMBERS)
    await db
      .update(serversTable)
      .set({ memoryMb: id === "srv_3" ? 8192 : 2048 })
      .where(eq(serversTable.id, id));

  await balanceClusterEntrances(clusterId);

  assert.deepEqual(hosts.srv_3.stack, ["start:web"]);
  assert.deepEqual(hosts.srv_2.stack, ["stop:web"]);
  assert.deepEqual(hosts.srv_4.stack, ["stop:web"]);
  assert.equal(await appEntrance(APP), "srv_3");

  for (const id of MEMBERS) hosts[id].stack = [];
  await openClusterEntrances(clusterId);
  for (const id of MEMBERS) assert.deepEqual(hosts[id].stack, ["start:web"]);
  assert.equal(await appEntrance(APP), null);
});

// ADR-0048 step 5 (#228): a domain every server answers, whose certificate every server holds, needs no Cloudflare.
async function answeredThroughZone() {
  await db.insert(clusterDnsZones).values({
    id: "zone_1",
    clusterId,
    name: "go.example.com",
    createdAt: "2026-11-08T00:00:00.000Z",
  });
  await db
    .update(domains)
    .set({
      ssl: true,
      certProvider: "letsencrypt",
      answersEverywhere: true,
      certChallenge: "shared",
      dnsZoneId: "zone_1",
    })
    .where(eq(domains.id, "dom_1"));
  await db.insert(clusterNameCerts).values({
    zoneId: "zone_1",
    name: "web.example.com",
    renewerServerId: "srv_2",
    sha256: "a".repeat(64),
    notAfter: new Date(Date.now() + 60 * 86_400_000).toISOString(),
  });
}

test("load balancing runs an App on every server with no Cloudflare once every server holds each name's certificate", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  assert.equal(
    await replicaSpreadNote(await app()),
    "Load balancing runs it on 3 servers: visitors are shared between them",
  );

  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(
    leader.asked.map((a) => a.replicas),
    [3],
  );
  assert.deepEqual(await placement(), ["srv_2", "srv_3", "srv_4"]);
  for (const id of MEMBERS) {
    const services = stackOf(hosts[id].deploys[0]!).services;
    assert.deepEqual(Object.keys(services), ["deplo-web"], "no connector");
  }
});

// deplo#281: the copy each server starts beside its live one is checked by that server's agent, not by a shell.
test("a load-balanced App's copies run the agent's probe on every server, image or no shell", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  for (const id of MEMBERS) hosts[id].capabilities.push(PROBE_CAPABILITY);

  await runDeploymentGuarded("dpl_1");

  for (const id of MEMBERS) {
    const req = hosts[id].deploys[0]!;
    for (const yaml of [req.composeYaml, req.standInComposeYaml]) {
      const svc = Object.values(
        (parse(yaml) as { services: Record<string, Record<string, unknown>> })
          .services,
      )[0]!;
      assert.deepEqual((svc.healthcheck as { test: string[] }).test, [
        "CMD",
        "/.deplo-probe/deplo-agent",
        "probe",
        "3000",
      ]);
      assert.ok((svc.volumes as string[]).includes(agentProbeMount()));
      assert.doesNotMatch(yaml, /CMD-SHELL/);
    }
  }
});

// A server back from a failover gets its copy again from the leader, which needs to know the App is load-balanced.
test("the leader is told which Apps the cluster load-balances, and a copy handed back is said in Activity", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  await runDeploymentGuarded("dpl_1");
  const entries = (await placementEntries(clusterId)).filter(
    (e) => e.id === APP,
  );
  assert.equal(entries.length, 3);
  assert.ok(entries.every((e) => e.balanced === true && !e.singleWriter));

  await event(1, "placement", {
    kind: "app",
    workloadId: APP,
    members: ["srv_2", "srv_3", "srv_4"],
    epoch: 1,
  });
  await event(2, "failed_over", {
    kind: "app",
    workloadId: APP,
    from: "srv_2",
    to: "srv_4",
    reason: "copy_back",
  });
  const said = await activity();
  assert.ok(
    said.includes(
      "srv_4 runs its own copy of prj_1 again: it has been back for 2 minutes",
    ),
    said.join("\n"),
  );
  assert.ok(!said.some((m) => m.startsWith("Started a replica")));
});

// Found on the lab: renaming the address restarted every copy, each holding the name in its routes.
test("a load-balanced App's generated address waits for its server, so a failover restarts no other copy", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  await runDeploymentGuarded("dpl_1");
  await db.insert(domains).values({
    id: "dom_auto",
    appId: APP,
    name: "web-word-0a000002.deplo.site",
    status: "valid",
    isPrimary: false,
    ssl: false,
    source: "auto",
    certProvider: "none",
    createdAt: "2026-11-21T00:00:00.000Z",
  });
  // Each server runs its copy, so a reroute would reach all three.
  for (const id of MEMBERS)
    hosts[id].stacks.web = hosts[id].deploys[0]!.composeYaml;
  const rerouted = () =>
    MEMBERS.reduce((n, id) => n + hosts[id].reroutes.length, 0);
  const before = rerouted();

  await event(1, "placement", {
    kind: "app",
    workloadId: APP,
    members: ["srv_3", "srv_3", "srv_4"],
    epoch: 1,
  });
  await event(2, "failed_over", {
    kind: "app",
    workloadId: APP,
    from: "srv_2",
    to: "srv_3",
    reason: "stopped_answering",
  });

  const [auto] = await db
    .select()
    .from(domains)
    .where(eq(domains.id, "dom_auto"));
  assert.equal(auto.name, "web-word-0a000002.deplo.site");
  assert.equal(rerouted(), before, "no copy is routed again");
  assert.ok(!(await activity()).some((m) => /generated address/.test(m)));
});

test("replicas spread through a tunnel are not load-balanced, and the leader is told so", async () => {
  await withCloudflareDomain();
  await runDeploymentGuarded("dpl_1");
  const entries = (await placementEntries(clusterId)).filter(
    (e) => e.id === APP,
  );
  assert.ok(entries.length > 1);
  assert.ok(entries.every((e) => e.balanced === undefined));
});

test("a name with its certificate on one server keeps the App there, and the setting names the record that lifts it", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  await db.insert(domains).values({
    id: "dom_2",
    appId: APP,
    name: "shop.example.com",
    status: "valid",
    isPrimary: false,
    ssl: true,
    answersEverywhere: true,
    port: 3000,
    createdAt: "2026-11-08T00:00:00.000Z",
  });
  const note = await replicaSpreadNote(await app());
  assert.equal(note, lbOneServerNames(["shop.example.com"]));
  assert.match(
    note!,
    /shop\.example\.com has its certificate on that server only/,
  );
  assert.match(note!, /_acme-challenge record/);

  await runDeploymentGuarded("dpl_1");

  assert.deepEqual(leader.asked, []);
  assert.deepEqual(await placement(), ["srv_2"]);
  assert.equal(hosts.srv_3.deploys.length + hosts.srv_4.deploys.length, 0);
});

test("a name waiting for its first certificate keeps the App on one server too", async () => {
  await db.update(appsTable).set({ replicas: 1 }).where(eq(appsTable.id, APP));
  await balancing();
  await answeredThroughZone();
  await db.update(clusterNameCerts).set({ notAfter: null, sha256: null });
  assert.equal(
    await replicaSpreadNote(await app()),
    lbOneServerNames(["web.example.com"]),
  );
});
