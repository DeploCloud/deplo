import assert from "node:assert/strict";
import { test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { all, claim, one, update } from "../src/shared/store";
import type { Result, ServiceIpRow } from "../src/shared/types";
import { changePlan, lifecycle, move } from "../src/engine";
import { lossOf, offers } from "../src/pages/ips";
import type { HistoryRow, IpList, Takers } from "../src/staff/ips";
import { anActive, anOrder, type Lab, time } from "./engine-kit";
import {
  aCustomer,
  aProduct,
  aService,
  anIp,
  hosting,
  type HostingHost,
} from "./host";
import { refused, seed, staffActions, twoCustomers, value } from "./sold";

const FREE = "203.0.113.11";
const FREE_2 = "203.0.113.12";
const SHARED = "203.0.113.10";

const list = async (host: HostingHost, serverId?: string) =>
  value(await host.call<Result<IpList>>("ips.list", { serverId }));
const assign = (
  host: HostingHost,
  serviceId: string,
  address = FREE,
  serverId = "srv_1",
) => host.call<Result<null>>("ips.assign", { serverId, address, serviceId });
const release = (host: HostingHost, serviceId: string, address = FREE) =>
  host.call<Result<null>>("ips.release", { serviceId, address });
const setKind = (host: HostingHost, address: string, kind: string | null) =>
  host.call<Result<null>>("ips.set_kind", {
    serverId: "srv_1",
    address,
    kind,
  });
const ipsOf = (host: HostingHost, service_id: string) =>
  host.inside(async () =>
    ((await all("service_ips", { service_id })) as ServiceIpRow[])
      .map((r) => [r.address, r.kind, r.main])
      .sort(),
  );
const held = (host: HostingHost) =>
  host.deplo.assignments
    .filter((a) => !a.releasedAt)
    .map((a) => [a.address, a.teamId, a.appId]);

test("the main IP of a service is not released, a free one is assigned once", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await assign(host, "svc_2"));
  assert.deepEqual(held(host), [[FREE, "team_2", null]]);
  assert.deepEqual(await ipsOf(host, "svc_2"), [[FREE, "dedicated", true]]);
  assert.equal(host.deplo.assignments[0].billingClientRef, "56");

  value(await assign(host, "svc_2"));
  assert.equal(host.deplo.assignments.length, 1, "twice is once");
  assert.deepEqual(refused(await assign(host, "svc_1")), ["address_in_use"]);
  assert.deepEqual(await ipsOf(host, "svc_1"), []);

  assert.deepEqual(refused(await release(host, "svc_2")), ["address_is_main"]);
  assert.equal(held(host).length, 1);
});

test("an address given or taken by staff: the billing hears once, with the new ones", async () => {
  const host = hosting();
  await twoCustomers(host);
  await host.inside(() =>
    update(
      "integrations",
      { id: "int_1" },
      { callback_url: "https://bill.example.com/cb" },
    ),
  );
  const told = () =>
    host.inside(async () =>
      (await all("callbacks", {}, { orderBy: [{ column: "created_at" }] })).map(
        (c) => {
          const { service } = JSON.parse(c.body);
          return [
            c.type,
            service.order_id,
            service.url,
            service.ips.map((i: { address: string }) => i.address),
          ];
        },
      ),
    );
  value(await assign(host, "svc_1"));
  host.deplo.apps.get("app_1")!.url = "https://app_1.new.example.com";
  value(await assign(host, "svc_1"));
  const changed = "service.address_changed";
  assert.deepEqual(await told(), [
    [changed, "1042", "https://app_1.apps.example.com", [FREE]],
  ]);
  await new Promise((r) => setTimeout(r, 2));
  value(await release(host, "svc_1"));
  assert.deepEqual((await told()).slice(1), [
    [changed, "1042", "https://app_1.new.example.com", [SHARED]],
  ]);
  assert.deepEqual(refused(await assign(host, "svc_2", SHARED)), [
    "address_is_usual",
  ]);
  assert.equal((await told()).length, 2, "a refusal changes nothing");
});

test("two clicks at once on the last free address: one gets it", async () => {
  const host = hosting();
  await twoCustomers(host);
  const both = await Promise.all([
    assign(host, "svc_1"),
    assign(host, "svc_2"),
  ]);
  assert.equal(both.filter((r) => r.ok).length, 1);
  assert.equal(held(host).length, 1);
});

test("with another address in its place the main one can go, and that one becomes the main", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await assign(host, "svc_2"));
  value(await assign(host, "svc_2", FREE_2));
  assert.deepEqual(await ipsOf(host, "svc_2"), [
    [FREE, "dedicated", true],
    [FREE_2, "dedicated", false],
  ]);
  value(await release(host, "svc_2"));
  assert.deepEqual(await ipsOf(host, "svc_2"), [[FREE_2, "dedicated", true]]);
  assert.deepEqual(held(host), [[FREE_2, "team_2", null]]);
});

test("a single app on the shared address gets one of its own, and goes back when it is released", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, { service_ips: [anIp()] });
  value(await assign(host, "svc_1"));
  assert.deepEqual(held(host), [[FREE, "team_1", "app_1"]], "only its App");
  assert.deepEqual(await ipsOf(host, "svc_1"), [[FREE, "dedicated", true]]);
  value(await release(host, "svc_1"));
  assert.deepEqual(held(host), []);
  assert.deepEqual(await ipsOf(host, "svc_1"), [[SHARED, "shared", true]]);
});

test("a lost answer is read back: the address is assigned, and released, once", async () => {
  const host = hosting();
  await twoCustomers(host);
  host.loseAnswer("ip.assign");
  value(await assign(host, "svc_1"));
  assert.equal(host.deplo.assignments.length, 1);
  assert.deepEqual(await ipsOf(host, "svc_1"), [[FREE, "dedicated", true]]);
  host.loseAnswer("ip.release");
  value(await release(host, "svc_1"));
  assert.deepEqual(held(host), []);
});

/** The minute that the lease of a dead run lasts. */
const aMinuteLater = (host: HostingHost, id = "svc_1") =>
  host.inside(() =>
    update("services", { id }, { lease_until: "1970-01-01T00:00:00.000Z" }),
  );
/** The only change of an address the page offers after a reload, done. */
async function pressed(host: HostingHost, address: string, want: string) {
  const a = (await list(host)).addresses.find((x) => x.address === address)!;
  const [offer] = offers(a);
  if (offer === "finish")
    value(
      a.unfinished!.action === "assign"
        ? await assign(host, a.unfinished!.serviceId, address)
        : await release(host, a.unfinished!.serviceId, address),
    );
  else if (offer === want && want === "assign")
    value(await assign(host, "svc_1", address));
  else if (offer === want)
    value(await release(host, a.owner!.service!.id, address));
  return offer;
}

test("a gift that dies at any call is ended by what the page offers", async () => {
  const seen = new Set<string | undefined>();
  for (let n = 1; n <= 20; n++) {
    const host = hosting();
    await twoCustomers(host);
    await seed(host, { service_ips: [anIp()] });
    host.dieAfter(n);
    await assign(host, "svc_1").catch(() => null);
    await aMinuteLater(host);
    seen.add(await pressed(host, FREE, "assign"));
    assert.deepEqual(held(host), [[FREE, "team_1", "app_1"]], `call ${n}`);
    assert.deepEqual(
      await ipsOf(host, "svc_1"),
      [[FREE, "dedicated", true]],
      `call ${n}`,
    );
    assert.deepEqual(
      offers((await list(host)).addresses[1]),
      ["release"],
      `call ${n}`,
    );
  }
  assert.ok(seen.has("finish"));
});

test("a taking back that dies at any call is ended by what the page offers", async () => {
  const seen = new Set<string | undefined>();
  for (let n = 1; n <= 20; n++) {
    const host = hosting();
    await twoCustomers(host);
    value(await assign(host, "svc_1"));
    host.dieAfter(n);
    await release(host, "svc_1").catch(() => null);
    await aMinuteLater(host);
    const offer = await pressed(host, FREE, "release");
    seen.add(offer);
    assert.deepEqual(held(host), [], `call ${n}, ${offer}`);
    assert.deepEqual(
      await ipsOf(host, "svc_1"),
      [[SHARED, "shared", true]],
      `call ${n}`,
    );
  }
  assert.ok(seen.has("finish"));
});

const settled = async (lab: Lab, id: string) => {
  await aMinuteLater(lab.host, id);
  await lab.settle();
};

test("an address left half way is given back when its service moves away", async () => {
  const lab = await anActive();
  lab.host.loseAnswer("ip.assign");
  // The row, the answer that is lost, and the run ends before it reads the pool again.
  for (let n = 1; ; n++) {
    lab.host.dieAfter(n);
    await assign(lab.host, "svc_1").catch(() => null);
    if (lab.held().length) break;
    await aMinuteLater(lab.host);
  }
  await aMinuteLater(lab.host);
  assert.equal(
    (await lab.ips()).find((i) => i.address === FREE)?.assignment_id,
    null,
  );
  await lab.run(async () =>
    move((await one("services", { id: "svc_1" }))!, "srv_2", time()),
  );
  await settled(lab, "svc_1");
  assert.deepEqual(lab.held(), []);
});

test("an address staff gave stays through every change of plan, until the service closes", async () => {
  const lab = await anActive();
  value(await assign(lab.host, "svc_1"));
  const ips = async () =>
    (await lab.ips()).map((i) => [i.address, i.main, i.given_by !== null]);
  const plan = async (id: string, change: object) => {
    const product = aProduct({ id, ...change });
    const r = await lab.run(async () =>
      changePlan(
        (await one("services", { id: "svc_1" }))!,
        product,
        null,
        time(),
      ),
    );
    assert.ok(r.ok, JSON.stringify(r));
    await lab.settle();
  };
  await plan("bigger", { memory_mb: 4096 });
  assert.deepEqual(await ips(), [[FREE, true, true]]);
  // One sold beside it is one more, and the main stays where the domains point.
  await plan("with-ip", { ip_kind: "dedicated" });
  assert.deepEqual(await ips(), [
    [FREE, true, true],
    [FREE_2, false, false],
  ]);
  await plan("plain", {});
  assert.deepEqual(await ips(), [[FREE, true, true]]);
  assert.deepEqual(
    lab.held().map((a) => a.address),
    [FREE],
  );
  await lab.run(async () =>
    lifecycle((await one("services", { id: "svc_1" }))!, "close", {
      by: "billing",
    }),
  );
  lab.tick(8 * 24 * 3600_000);
  await lab.settle();
  assert.deepEqual(lab.held(), []);
  assert.deepEqual(await ips(), []);
});

test("the one staff gave becomes the main when the one that was sold goes", async () => {
  const lab = await anActive({ ip_kind: "dedicated" });
  value(await assign(lab.host, "svc_1", FREE_2));
  await lab.run(async () =>
    changePlan(
      (await one("services", { id: "svc_1" }))!,
      aProduct({ id: "other" }),
      null,
      time(),
    ),
  );
  await lab.settle();
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.address, i.main]),
    [[FREE_2, true]],
  );
});

test("a new order that gets an address takes it off whoever was left with its row", async () => {
  const lab = await anActive();
  value(await assign(lab.host, "svc_1"));
  // The address is free in Deplo, and the row of the first customer stays.
  for (let n = 1; lab.held().length; n++) {
    await aMinuteLater(lab.host);
    lab.host.dieAfter(n);
    await release(lab.host, "svc_1").catch(() => null);
  }
  await aMinuteLater(lab.host);
  await lab.seed({
    customers: [
      aCustomer({
        id: "cus_2",
        billing_id: "56",
        email: "anna@example.com",
        team_id: null,
        team_name: null,
      }),
    ],
    services: [
      anOrder({
        id: "svc_2",
        order_id: "1043",
        customer_id: "cus_2",
        ip_kind: "dedicated",
      }),
    ],
  });
  await lab.settle();
  assert.deepEqual(
    (await lab.ips("svc_2")).map((i) => i.address),
    [FREE],
  );
  assert.ok(!(await lab.ips("svc_1")).some((i) => i.address === FREE));
});

test("the team's address stays with the App it was sold to, whatever row was left", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    services: [aService({ id: "svc_9", order_id: "9", app_id: "app_9" })],
  });
  host.deplo.assignments.push({
    id: "ipa_team",
    serverId: "srv_1",
    address: FREE,
    teamId: "team_1",
    appId: null,
    billingClientRef: "55",
    assignedAt: "2026-12-25T10:00:00.000Z",
    releasedAt: null,
  });
  await seed(host, {
    service_ips: [
      anIp({ address: FREE, kind: "dedicated", assignment_id: "ipa_team" }),
      anIp({ service_id: "svc_9", address: FREE, kind: "dedicated" }),
    ],
  });
  assert.deepEqual(refused(await assign(host, "svc_9")), ["address_in_use"]);
  const [, a] = (await list(host)).addresses;
  assert.equal(a.owner?.service?.id, "svc_1");
  assert.deepEqual(
    [a.unfinished?.action, a.unfinished?.serviceId],
    ["release", "svc_9"],
  );
  value(await release(host, "svc_9"));
  assert.equal(held(host).length, 1, "only the row that was left goes");
  assert.deepEqual(await ipsOf(host, "svc_1"), [[FREE, "dedicated", true]]);
});

test("a server that does not answer leaves nothing written", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, { service_ips: [anIp()] });
  host.deplo.servers[0].online = false;
  assert.deepEqual(refused(await assign(host, "svc_1")), [
    "server_unreachable",
  ]);
  assert.deepEqual(await ipsOf(host, "svc_1"), [[SHARED, "shared", true]]);
  host.deplo.servers[0].online = true;
  // The lease was given back.
  value(await assign(host, "svc_1"));
  host.deplo.servers[0].online = false;
  assert.deepEqual(refused(await release(host, "svc_1")), [
    "server_unreachable",
  ]);
  assert.deepEqual(await ipsOf(host, "svc_1"), [[FREE, "dedicated", true]]);
});

test("an address goes only to a service that runs on its server", async () => {
  const host = hosting();
  await twoCustomers(host);
  assert.deepEqual(refused(await assign(host, "gone")), ["service_not_found"]);
  assert.deepEqual(refused(await assign(host, "svc_1", "192.0.2.1")), [
    "address_not_found",
  ]);
  host.deplo.pool[2].kind = null;
  assert.deepEqual(refused(await assign(host, "svc_1", FREE_2)), [
    "address_not_dedicated",
  ]);
  assert.deepEqual(
    refused(await assign(host, "svc_1", "198.51.100.11", "srv_2")),
    ["not_in_this_state"],
  );
  for (const [id, change, code] of [
    ["a", { state: "closing" }, "not_in_this_state"],
    ["b", { state: "provisioning", job: "create" }, "service_not_ready"],
    ["c", { job: "move" }, "service_moving"],
    ["d", { state: "deleted" }, "service_closed"],
    ["e", { state: "failed" }, "service_failed"],
  ] as const) {
    await seed(host, {
      services: [
        aService({ id, order_id: id, app_id: `app_${id}`, ...change }),
      ],
    });
    assert.deepEqual(refused(await assign(host, id)), [code]);
  }
  assert.deepEqual(held(host), []);
});

test("a service another run is working on is left alone", async () => {
  const host = hosting();
  await twoCustomers(host);
  await host.inside(() => claim("services", { id: "svc_1" }));
  assert.deepEqual(refused(await assign(host, "svc_1")), ["unavailable"]);
  assert.deepEqual(held(host), []);
});

test("an address in use does not leave the pool, and a free one does", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, { service_ips: [anIp()] });
  assert.deepEqual(refused(await setKind(host, SHARED, null)), [
    "address_in_use",
  ]);
  value(await assign(host, "svc_2"));
  assert.deepEqual(refused(await setKind(host, FREE, null)), [
    "address_in_use",
  ]);
  assert.deepEqual(refused(await setKind(host, "192.0.2.1", null)), [
    "address_not_found",
  ]);
  value(await setKind(host, FREE_2, null));
  assert.equal(host.deplo.pool.find((p) => p.address === FREE_2)?.kind, null);
});

test("the server's usual address is never one customer's own", async () => {
  const host = hosting();
  await twoCustomers(host);
  assert.deepEqual(refused(await setKind(host, SHARED, "dedicated")), [
    "address_is_usual",
  ]);
  assert.equal(host.deplo.pool[0].kind, "shared");
  // Marked before this rule, or in Deplo itself.
  host.deplo.pool[0].kind = "dedicated";
  assert.deepEqual(offers((await list(host)).addresses[0]), []);
  assert.deepEqual(refused(await assign(host, "svc_1", SHARED)), [
    "address_is_usual",
  ]);
  value(await setKind(host, SHARED, "shared"));

  const lab = await anActive();
  lab.deplo.pool[0].kind = "dedicated";
  await lab.seed({
    services: [anOrder({ id: "svc_2", order_id: "2", ip_kind: "dedicated" })],
  });
  await lab.settle();
  assert.deepEqual(
    lab.held().map((a) => a.address),
    [FREE],
    "an order skips it",
  );
});

test("the list names the customer who has each address, and nothing more of theirs", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    service_ips: [anIp()],
    services: [aService({ id: "svc_3", order_id: "3", server_id: "srv_2" })],
  });
  value(await assign(host, "svc_2"));
  const all = await list(host);
  const { servers, serverId, addresses } = all;
  assert.equal(serverId, "srv_1");
  assert.deepEqual(servers, [
    { id: "srv_1", name: "server-1", online: true },
    { id: "srv_2", name: "server-2", online: true },
  ]);
  const [shared, dedicated, free] = addresses;
  assert.equal(shared.users, 1);
  assert.equal(shared.owner, null);
  assert.deepEqual(dedicated.owner?.customer, { name: "Anna Verdi" });
  assert.doesNotMatch(JSON.stringify(all), /@example\.com|WHMCS|"56"/);
  assert.equal(dedicated.owner?.service?.order_id, "1043");
  assert.equal(free.owner, null);
  assert.deepEqual(refused(await host.call("ips.list", { serverId: "gone" })), [
    "server_not_found",
  ]);
});

test("the list of a Deplo with no server is empty", async () => {
  const host = hosting();
  host.deplo.servers = [];
  assert.deepEqual(await list(host), {
    servers: [],
    serverId: null,
    addresses: [],
    subnets: [],
  });
});

test("who can get an address is searched, 50 at a time", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    services: [
      aService({ id: "elsewhere", order_id: "a", server_id: "srv_2" }),
      aService({ id: "closing", order_id: "b", state: "closing" }),
      aService({ id: "busy", order_id: "c", job: "plan" }),
      ...Array.from({ length: 60 }, (_, i) =>
        aService({ id: `many_${i}`, order_id: `9${100 + i}` }),
      ),
    ],
  });
  const find = async (search: string) =>
    value(
      await host.call<Result<Takers>>("ips.services", {
        serverId: "srv_1",
        search,
      }),
    );
  const every = await find("");
  assert.deepEqual([every.services.length, every.more], [50, true]);
  const anna = await find(" anna ");
  assert.deepEqual(
    [anna.services.map((s) => [s.id, s.customer]), anna.more],
    [[["svc_2", "Anna Verdi"]], false],
  );
  assert.deepEqual(
    (await find("9159")).services.map((s) => s.id),
    ["many_59"],
  );
  assert.deepEqual((await find("elsewhere")).services, []);
});

test("an address that is not on the server is not offered", async () => {
  const host = hosting();
  await twoCustomers(host);
  host.deplo.pool[1].onServer = false;
  const [, gone, free] = (await list(host)).addresses;
  assert.deepEqual([offers(gone), offers(free)], [[], ["assign"]]);
});

test("before an address is taken back, the page says all that goes with it", async () => {
  const host = hosting();
  await twoCustomers(host);
  const loss = async (address: string) => {
    const { addresses } = await list(host);
    return lossOf(
      (key, vars) => [key, vars?.sold, vars?.left].filter(Boolean).join(" "),
      addresses.find((a) => a.address === address)!,
      addresses,
    );
  };
  value(await assign(host, "svc_1"));
  assert.deepEqual(await loss(FREE), ["ui.ips.release_text"]);
  host.deplo.pool[0].kind = null;
  assert.deepEqual(await loss(FREE), [
    "ui.ips.release_text",
    "ui.ips.release_none",
  ]);
  value(await release(host, "svc_1"));
  host.deplo.pool[0].kind = "shared";
  value(await assign(host, "svc_2"));
  value(await assign(host, "svc_2", FREE_2));
  assert.deepEqual(await loss(FREE), ["ui.ips.release_text"], "sold with one");
  await host.inside(() => update("services", { id: "svc_2" }, { ip_count: 2 }));
  assert.deepEqual(await loss(FREE), [
    "ui.ips.release_text",
    "ui.ips.release_sold 2 1",
  ]);
});

test("a history names each holder with its dates, and says when it was cut", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await assign(host, "svc_1"));
  value(await release(host, "svc_1"));
  value(await assign(host, "svc_2"));
  host.deplo.assignments.push({
    ...host.deplo.assignments[0],
    id: "ipa_x",
    teamId: "team_x",
    appId: null,
  });
  const history = value(
    await host.call<Result<{ rows: HistoryRow[]; cut: boolean }>>(
      "ips.history",
      { address: FREE },
    ),
  );
  assert.equal(history.cut, false);
  assert.deepEqual(
    history.rows.map((r) => r.owner?.customer?.name ?? null),
    [null, "Anna Verdi", "Mario Rossi"],
  );
  assert.deepEqual(history.rows[1].owner.customer, { name: "Anna Verdi" });
  assert.equal(history.rows[1].releasedAt, null);
  assert.ok(history.rows[2].releasedAt);

  const one = history.rows[0];
  host.answers["ip.history"] = Array.from({ length: 200 }, () => one);
  assert.equal(
    value(
      await host.call<Result<{ cut: boolean }>>("ips.history", {
        address: FREE,
      }),
    ).cut,
    true,
  );
  host.answers["ip.history"] = () => {
    throw new DeploError("BAD_INPUT", "not an address");
  };
  assert.deepEqual(refused(await host.call("ips.history", { address: "x" })), [
    "address_not_found",
  ]);
});

test("each write and each read of a history leaves one staff action", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await assign(host, "svc_1"));
  value(await release(host, "svc_1"));
  value(await setKind(host, FREE, "shared"));
  value(await host.call("ips.history", { address: FREE }));
  assert.deepEqual(
    (await staffActions(host))
      .map((r) => [r.action, r.target, r.detail, r.user_name])
      .sort(),
    [
      ["ips.assign", FREE, "order 1042", "Test user"],
      ["ips.history", FREE, null, "Test user"],
      ["ips.release", FREE, "order 1042", "Test user"],
      ["ips.set_kind", FREE, "shared", "Test user"],
    ],
  );
});
