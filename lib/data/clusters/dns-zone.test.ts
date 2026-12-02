import { test, beforeEach, afterEach } from "node:test";
import { __cancelAnswerRechecksForTest } from "./answer-dns";
import assert from "node:assert/strict";

import { and, eq, inArray } from "drizzle-orm";

import { encryptSecret } from "../../crypto";
import { fakeCloudflare } from "../../cloudflare/cloudflare-test-helpers";
import { nowIso } from "../../ids";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import {
  clusterMembers,
  clusterNameServers,
  clusterZoneStates,
} from "../../db/schema/control-plane/clusters";
import {
  dnsProviders,
  domainDnsRecords,
} from "../../db/schema/control-plane/dns-providers";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { CLUSTER_ZONE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { seedApp } from "../app-graph-test-helpers";
import {
  MEMBERS,
  FP,
  asAdmin,
  asMember,
  clusterOf,
  db,
  dissolveHarness,
  hosts,
} from "../cluster-dissolve-test-helpers";
import { activities } from "../../db/schema/control-plane/activity";
import {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
  __setDnsResolve6ForTest,
} from "../domains/dns-check";
import { nativeStatus, syncClusterAnswerDns } from "./answer-dns";
import {
  clusterDnsView,
  nameServerGone,
  reconcileClusterZones,
  syncClusterZone,
  sharedClusterAddresses,
} from "./dns-zone";
import type { AgentClient, HelloResponse } from "../../agent/gen/agent";
import {
  admitLink,
  doorClosed,
  doorOpened,
  linkEnded,
  linkGeneration,
  nextLinkId,
} from "../../infra/agent-link/registry";
import { setClusterDnsTimes } from "./zone-settings";
import { dropClusterZone, seedClusterZone } from "./zone-test-helpers";
import {
  __setApexCheckForTest,
  domainZoneTargets,
  setDomainDnsZone,
} from "./zone-domains";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "../servers/addresses";
import { USER_1 } from "../identity-test-helpers";
import { recordPlacement } from "./placement";

// ADR-0049 phase 1: a cluster answers for its own DNS zone; Deplo hands every member the zone and picks name servers.
dissolveHarness();

const PUBLIC: Record<string, string> = {
  srv_2: "203.0.113.2",
  srv_3: "203.0.113.3",
  srv_4: "203.0.113.4",
};

beforeEach(() => {
  __setAgentAddressesForTest(async (id) => (PUBLIC[id] ? [PUBLIC[id]] : null));
  __setApexCheckForTest(async (name) => name === "example.org");
  for (const id of MEMBERS)
    hosts[id].capabilities.push(CLUSTER_ZONE_CAPABILITY);
});
afterEach(() => {
  __cancelAnswerRechecksForTest();
  __resetAgentAddressesForTest();
  __resetDnsResolve4ForTest();
  __setApexCheckForTest(null);
});

const lastTable = (id: string) => hosts[id].zoneTables.at(-1);

async function nameServers(clusterId: string) {
  const rows = await db()
    .select()
    .from(clusterNameServers)
    .where(eq(clusterNameServers.clusterId, clusterId))
    .orderBy(clusterNameServers.position);
  return rows.map((r) => r.serverId);
}

async function answeringDomain(clusterId: string, id: string, name: string) {
  if (
    !(await db().select().from(appsTable).where(eq(appsTable.id, "prj_web")))
      .length
  ) {
    await seedApp(db(), { id: "prj_web", slug: "web", serverId: MEMBERS[0] });
    await db()
      .update(appsTable)
      .set({ clusterId })
      .where(eq(appsTable.id, "prj_web"));
  }
  await db().insert(domainsTable).values({
    id,
    appId: "prj_web",
    name,
    status: "pending",
    isPrimary: false,
    ssl: true,
    source: "custom",
    answersEverywhere: true,
    createdAt: nowIso(),
  });
}

test("a cluster keeps one DNS zone: the oldest stays, the others' domains move into it", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  const first = await seedClusterZone(eu.id, "go.example.com");
  const second = await seedClusterZone(eu.id, "two.example.com");
  await answeringDomain(eu.id, "dom_shop", "shop.example.com");
  await db()
    .update(domainsTable)
    .set({ dnsZoneId: second })
    .where(eq(domainsTable.id, "dom_shop"));
  await reconcileClusterZones();
  const view = await asAdmin(() => clusterDnsView(eu.id));
  assert.deepEqual(
    view.zones.map((z) => [z.id, z.name]),
    [[first, "go.example.com"]],
  );
  const [shop] = await db()
    .select({ zoneId: domainsTable.dnsZoneId })
    .from(domainsTable)
    .where(eq(domainsTable.id, "dom_shop"));
  assert.equal(shop.zoneId, first);
  assert.deepEqual(view.zones[0].names, ["shop-example-com.go.example.com"]);
});

test("every member is handed the zone under its own certificate; the name servers are those that answer", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await answeringDomain(eu.id, "dom_in", "shop.go.example.com");
  await answeringDomain(eu.id, "dom_out", "shop.example.com");
  await seedClusterZone(eu.id, "go.example.com");
  const [zone] = (await asAdmin(() => clusterDnsView(eu.id))).zones;
  await asAdmin(() => setDomainDnsZone("dom_out", zone.id));
  await syncClusterZone(eu.id);
  for (const id of MEMBERS) {
    const t = lastTable(id)!;
    assert.equal(t.selfFingerprint, FP[id]);
    assert.deepEqual(t.zones, [
      {
        name: "go.example.com",
        names: ["shop-example-com.go.example.com", "shop.go.example.com"],
        // Its App runs on one server: its names are answered with it first.
        homes: [
          {
            name: "shop-example-com.go.example.com",
            fingerprint: FP[MEMBERS[0]],
          },
          { name: "shop.go.example.com", fingerprint: FP[MEMBERS[0]] },
        ],
      },
    ]);
    assert.deepEqual(
      t.servers.map((s) => [s.fingerprint, s.addresses]),
      MEMBERS.map((m, i) => [FP[m], [`10.0.0.${i + 2}`, PUBLIC[m]]]),
    );
    // Three servers: one name server, one for every two.
    assert.deepEqual(t.nameServers, [FP[MEMBERS[0]]]);
    assert.equal(t.answerTtlSeconds, 30);
    assert.equal(t.dropAfterSeconds, 10);
  }
  assert.deepEqual(await nameServers(eu.id), [MEMBERS[0]]);
  const view = await asAdmin(() => clusterDnsView(eu.id));
  assert.deepEqual(
    view.zones[0].records.map((r) => `${r.name} ${r.type} ${r.value}`),
    [
      "go.example.com NS ns1.go.example.com",
      "ns1.go.example.com A 10.0.0.2",
      "ns1.go.example.com A 203.0.113.2",
    ],
  );
  assert.deepEqual(
    view.servers.map((s) => [s.serverId, s.serving, s.state]),
    MEMBERS.map((m) => [m, true, "answer"]),
  );
  // What the domains page shows: nothing to add for a name in the zone, one CNAME for the other.
  __setDnsResolve4ForTest(async () => []);
  __setDnsResolve6ForTest(async () => []);
  const targets = await asAdmin(() => domainZoneTargets("prj_web"));
  assert.deepEqual(targets.get("dom_in"), {
    zone: "go.example.com",
    target: null,
    cloudflare: false,
    cert: { mode: "http", check: null },
  });
  assert.deepEqual(targets.get("dom_out"), {
    zone: "go.example.com",
    target: "shop-example-com.go.example.com",
    cloudflare: false,
    cert: {
      mode: "http",
      check: {
        name: "_acme-challenge.shop.example.com",
        target: "_acme-challenge.shop-example-com.go.example.com",
        seen: false,
      },
    },
  });
  // No server takes checks over DNS here: nothing is set through the zone.
  for (const id of MEMBERS) {
    assert.deepEqual(lastTable(id)!.challenges, []);
    assert.deepEqual(lastTable(id)!.certificates, []);
  }
});

test("two members behind one public address: the cluster names it once, for the one that joined first", async () => {
  const shared = "203.0.113.50";
  __setAgentAddressesForTest(async () => []);
  const eu = await clusterOf("eu", MEMBERS);
  // Two virtual machines behind one router, each given the router's address under Advanced.
  await db()
    .update(serversTable)
    .set({ ip: shared, host: shared })
    .where(inArray(serversTable.id, [MEMBERS[0], MEMBERS[1]]));
  await seedClusterZone(eu.id, "go.example.com");
  await syncClusterZone(eu.id);
  const t = lastTable(MEMBERS[0])!;
  const named = t.servers.flatMap((s) => s.addresses);
  assert.equal(named.filter((a) => a === shared).length, 1, named.join(" "));
  assert.deepEqual(t.servers[1].addresses, []);
  const view = await asAdmin(() => clusterDnsView(eu.id));
  const glue = view.zones[0].records.filter((r) => r.value === shared);
  assert.equal(glue.length, 1, "one name server's glue, never two");
  assert.deepEqual(
    [...(await sharedClusterAddresses(eu.id))],
    [[shared, [MEMBERS[0], MEMBERS[1]]]],
  );
});

test("a server whose port 53 is taken, or whose agent is too old, is no name server; the chosen ones keep their place", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  hosts.srv_2.zoneReport = () => ({
    listening: [],
    problem: "port 53 on 203.0.113.2 is taken by another program",
    state: "answer",
    answering: [],
    heard: 3,
  });
  hosts.srv_4.capabilities = hosts.srv_4.capabilities.filter(
    (c) => c !== CLUSTER_ZONE_CAPABILITY,
  );
  await seedClusterZone(eu.id, "go.example.com");
  await syncClusterZone(eu.id);
  assert.deepEqual(await nameServers(eu.id), ["srv_3"]);
  assert.equal(hosts.srv_4.zoneTables.length, 0);
  const view = await asAdmin(() => clusterDnsView(eu.id));
  const state = Object.fromEntries(
    view.servers.map((s) => [s.serverId, [s.serving, s.state, s.problem]]),
  );
  assert.deepEqual(state.srv_2, [
    false,
    "answer",
    "port 53 on 203.0.113.2 is taken by another program",
  ]);
  assert.equal(state.srv_4[1], "unsupported");
  // srv_2 is fixed: it joined first, but does not push srv_3 out of ns1.
  hosts.srv_2.zoneReport = () => ({
    listening: ["203.0.113.2:53"],
    problem: "",
    state: "answer",
    answering: [],
    heard: 3,
  });
  await syncClusterZone(eu.id);
  assert.deepEqual(await nameServers(eu.id), ["srv_3"]);
  assert.deepEqual(lastTable("srv_3")!.nameServers, [FP.srv_3]);
  // An agent that missed one pass keeps its place: a restart moves no record.
  hosts.srv_3.unreachable = true;
  await syncClusterZone(eu.id);
  assert.deepEqual(await nameServers(eu.id), ["srv_3"]);
});

test("a name server Deplo has not heard for 30 s is replaced at once; a shorter silence keeps it", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await seedClusterZone(eu.id, "go.example.com");
  await syncClusterZone(eu.id);
  assert.deepEqual(await nameServers(eu.id), ["srv_2"]);
  const silent = (serverId: string, ms: number) => {
    const link = {
      id: nextLinkId(),
      serverId,
      pinnedFingerprint: FP[serverId],
      client: {} as AgentClient,
      hello: {} as HelloResponse,
      openedAt: Date.now() - 60_000,
      heardAt: () => Date.now() - ms,
      close: () => {},
    };
    admitLink(link, linkGeneration(serverId));
    linkEnded(link, "silent");
  };
  // Opened a moment ago: the servers with no link yet may still be on their way, so they count as heard.
  doorOpened();
  try {
    silent("srv_2", 10_000);
    assert.equal(await nameServerGone(), false);
    await syncClusterZone(eu.id);
    assert.deepEqual(await nameServers(eu.id), ["srv_2"]);
    silent("srv_2", 40_000);
    assert.equal(await nameServerGone(), true);
    await syncClusterZone(eu.id);
    assert.deepEqual(await nameServers(eu.id), ["srv_3"]);
    assert.equal(await nameServerGone(), false);
  } finally {
    doorClosed();
  }
});

test("a server that leaves the cluster is told to stop; removing the last zone stops every one", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await seedClusterZone(eu.id, "go.example.com");
  await syncClusterZone(eu.id);
  await db().delete(clusterMembers).where(eq(clusterMembers.serverId, "srv_4"));
  await syncClusterZone(eu.id);
  assert.deepEqual(lastTable("srv_4")!.zones, []);
  assert.deepEqual(
    lastTable("srv_2")!.servers.map((s) => s.fingerprint),
    [FP.srv_2, FP.srv_3],
  );
  const gone = await db()
    .select()
    .from(clusterZoneStates)
    .where(
      and(
        eq(clusterZoneStates.clusterId, eu.id),
        eq(clusterZoneStates.serverId, "srv_4"),
      ),
    );
  assert.equal(gone.length, 0);
  const zone = (await asAdmin(() => clusterDnsView(eu.id))).zones[0];
  await dropClusterZone(zone.id);
  await reconcileClusterZones();
  assert.deepEqual(lastTable("srv_2")!.zones, []);
  assert.deepEqual(lastTable("srv_3")!.zones, []);
  assert.equal((await db().select().from(clusterZoneStates)).length, 0);
});

test("the two times keep their ranges and reach every member", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await seedClusterZone(eu.id, "go.example.com");
  await assert.rejects(
    asAdmin(() => setClusterDnsTimes(eu.id, 5, 10)),
    /10 to 300 seconds/,
  );
  await assert.rejects(
    asAdmin(() => setClusterDnsTimes(eu.id, 30, 90)),
    /5 to 60 seconds/,
  );
  await assert.rejects(asMember(() => setClusterDnsTimes(eu.id, 60, 20)));
  await asAdmin(() => setClusterDnsTimes(eu.id, 60, 20));
  await syncClusterZone(eu.id);
  assert.equal(lastTable("srv_2")!.answerTtlSeconds, 60);
  assert.equal(lastTable("srv_2")!.dropAfterSeconds, 20);
});

test("a domain points at the zone only when it can: on every server, of this cluster, not a bare domain; Deplo rewrites a record it keeps", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  const us = await clusterOf("us", []);
  await seedClusterZone(eu.id, "go.example.com");
  await seedClusterZone(us.id, "us.example.net");
  const [zone] = (await asAdmin(() => clusterDnsView(eu.id))).zones;
  const [usZone] = (await asAdmin(() => clusterDnsView(us.id))).zones;
  await answeringDomain(eu.id, "dom_1", "shop.example.com");
  await assert.rejects(
    asAdmin(() => setDomainDnsZone("dom_1", usZone.id)),
    /not one of this App's cluster/,
  );
  await db()
    .update(domainsTable)
    .set({ answersEverywhere: false })
    .where(eq(domainsTable.id, "dom_1"));
  await assert.rejects(
    asAdmin(() => setDomainDnsZone("dom_1", zone.id)),
    /Answer on every server/,
  );
  await db()
    .update(domainsTable)
    .set({ answersEverywhere: true })
    .where(eq(domainsTable.id, "dom_1"));
  await answeringDomain(eu.id, "dom_apex", "example.org");
  await assert.rejects(
    asAdmin(() => setDomainDnsZone("dom_apex", zone.id)),
    /bare domain.*ALIAS record/,
  );
  await db()
    .insert(dnsProviders)
    .values({
      id: "dnsp_1",
      userId: USER_1,
      provider: "cloudflare",
      zoneName: "example.com",
      zoneId: "z1",
      accountId: "a1",
      apiTokenEnc: encryptSecret("tok"),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    });
  await answeringDomain(eu.id, "dom_cf", "cf.example.com");
  await db().insert(domainDnsRecords).values({
    domainId: "dom_cf",
    providerId: "dnsp_1",
    zoneId: "z1",
    recordId: "r1",
    createdAt: nowIso(),
  });
  // A record Deplo keeps in Cloudflare is pointed at the zone there, DNS only, with its certificate's CNAME.
  const { cf, restore } = fakeCloudflare({
    zones: [{ id: "z1", name: "example.com", accountId: "a1" }],
  });
  try {
    cf.records.set("r1", {
      id: "r1",
      zoneId: "z1",
      type: "A",
      name: "cf.example.com",
      content: "203.0.113.2",
      comment: "Deplo app",
    });
    await asAdmin(() => setDomainDnsZone("dom_cf", zone.id));
    assert.deepEqual(
      [...cf.records.values()].map((r) => [
        r.type,
        r.name,
        r.content,
        r.proxied,
      ]),
      [
        ["CNAME", "cf.example.com", "cf-example-com.go.example.com", false],
        [
          "CNAME",
          "_acme-challenge.cf.example.com",
          "_acme-challenge.cf-example-com.go.example.com",
          false,
        ],
      ],
    );
    await assert.rejects(
      asAdmin(() => setDomainDnsZone("dom_cf", null)),
      /Deplo keeps cf\.example\.com's record in Cloudflare/,
    );
  } finally {
    restore();
  }
  await asAdmin(() => setDomainDnsZone("dom_1", zone.id));
  await asAdmin(() => setDomainDnsZone("dom_1", null));
  const [row] = await db()
    .select()
    .from(domainsTable)
    .where(eq(domainsTable.id, "dom_1"));
  assert.equal(row.dnsZoneId, null);
});

// Cloudflare proxies a new CNAME by default, and then answers in the cluster's place: nearest first never happens.
test("a CNAME that leads to Cloudflare's addresses asks for DNS only, on the domain and in Activity", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await answeringDomain(eu.id, "dom_out", "shop.example.com");
  await seedClusterZone(eu.id, "go.example.com");
  const [zone] = (await asAdmin(() => clusterDnsView(eu.id))).zones;
  await asAdmin(() => setDomainDnsZone("dom_out", zone.id));
  __setDnsResolve4ForTest(async () => ["104.16.132.229", "104.16.133.229"]);
  __setDnsResolve6ForTest(async () => ["2606:4700::6810:84e5"]);
  assert.equal(
    (await asAdmin(() => domainZoneTargets("prj_web"))).get("dom_out")
      ?.cloudflare,
    true,
  );
  await syncClusterAnswerDns(eu.id, async () => {});
  const said = (await db().select().from(activities)).map((a) => a.message);
  assert.ok(
    said.includes(
      "shop.example.com reaches Cloudflare, not the cluster: in Cloudflare, set its record to DNS only (grey cloud)",
    ),
    said.join("\n"),
  );

  // A record that leads somewhere else is the CNAME still missing, as before.
  __setDnsResolve4ForTest(async () => ["198.51.100.7"]);
  __setDnsResolve6ForTest(async () => []);
  assert.equal(
    (await asAdmin(() => domainZoneTargets("prj_web"))).get("dom_out")
      ?.cloudflare,
    false,
  );
});

test("a domain answered by the zone is valid when it resolves to the cluster's servers only", () => {
  const members = {
    addresses: new Set(["203.0.113.2", "203.0.113.3", "2001:db8::2"]),
    v6Known: true,
  };
  assert.equal(nativeStatus([], members), "pending");
  assert.equal(nativeStatus(["203.0.113.3"], members), "valid");
  assert.equal(
    nativeStatus(["203.0.113.3", "198.51.100.9"], members),
    "misconfigured",
  );
  assert.equal(
    nativeStatus(["203.0.113.3", "2001:db8::9"], members),
    "misconfigured",
  );
  // Found on the ADR-0049 lab: a server just stopped is still answered, and only its agent knows its IPv6.
  const away = { ...members, v6Known: false };
  assert.equal(nativeStatus(["203.0.113.3", "2001:db8::9"], away), "valid");
  assert.equal(
    nativeStatus(["203.0.113.3", "198.51.100.9"], away),
    "misconfigured",
  );
  assert.equal(
    nativeStatus(["2001:db8::9"], away),
    null,
    "nothing left to judge",
  );
});

test("a one-server App's name is answered with its server first, follows a placement change, and not once load-balanced", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await answeringDomain(eu.id, "dom_in", "shop.go.example.com");
  await seedClusterZone(eu.id, "go.example.com");
  await syncClusterZone(eu.id);
  const home = () =>
    lastTable(MEMBERS[1])!
      .zones[0].homes.map((h) => `${h.name} ${h.fingerprint}`)
      .join();
  assert.equal(home(), `shop.go.example.com ${FP[MEMBERS[0]]}`);
  const until = async (want: string) => {
    for (let i = 0; i < 100 && home() !== want; i++)
      await new Promise((r) => setTimeout(r, 20));
    assert.equal(home(), want);
  };
  // A failover moves it: Deplo pushes the new home without being asked.
  await recordPlacement({
    clusterId: eu.id,
    kind: "app",
    workloadId: "prj_web",
    members: [MEMBERS[2]],
    epoch: 2,
  });
  await until(`shop.go.example.com ${FP[MEMBERS[2]]}`);
  // Load balancing runs it on every server: nearest first, no home.
  await recordPlacement({
    clusterId: eu.id,
    kind: "app",
    workloadId: "prj_web",
    members: MEMBERS,
    epoch: 3,
  });
  await until("");
});

// Found on cluster eu: a name added inside the zone was checked before the zone answered it, and said "delegate" until
// a server stopped or came back.
test("a name just added inside the zone is checked again once the zone answers it", async () => {
  const eu = await clusterOf("eu", MEMBERS);
  await answeringDomain(eu.id, "dom_in", "shop.go.example.com");
  await seedClusterZone(eu.id, "go.example.com");
  const [zone] = (await asAdmin(() => clusterDnsView(eu.id))).zones;
  await asAdmin(() => setDomainDnsZone("dom_in", zone.id));
  __setDnsResolve4ForTest(async () => []);
  await syncClusterAnswerDns(eu.id, async () => {});
  const status = async () =>
    (
      await db()
        .select({ s: domainsTable.status })
        .from(domainsTable)
        .where(eq(domainsTable.id, "dom_in"))
    )[0].s;
  assert.equal(await status(), "pending");
  __setDnsResolve4ForTest(async () => Object.values(PUBLIC));
  await syncClusterZone(eu.id);
  assert.equal(await status(), "valid");
});
