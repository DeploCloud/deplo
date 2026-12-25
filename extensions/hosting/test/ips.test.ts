import assert from "node:assert/strict";
import { test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { all, claim } from "../src/shared/store";
import type { Result, ServiceIpRow } from "../src/shared/types";
import type { HistoryRow, IpList } from "../src/staff/ips";
import { aService, anIp, hosting, type HostingHost } from "./host";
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

test("a run that dies at any call is put right by the same click a minute later", async () => {
  for (let n = 1; n <= 14; n++) {
    const host = hosting();
    await twoCustomers(host);
    host.dieAfter(n);
    await assign(host, "svc_1").catch(() => null);
    // The minute that the lease lasts.
    await host.inside(async () => {
      const { update } = await import("../src/shared/store");
      await update(
        "services",
        { id: "svc_1" },
        { lease_until: "1970-01-01T00:00:00.000Z" },
      );
    });
    value(await assign(host, "svc_1"));
    assert.deepEqual(held(host), [[FREE, "team_1", "app_1"]], `call ${n}`);
    assert.deepEqual(
      await ipsOf(host, "svc_1"),
      [[FREE, "dedicated", true]],
      `call ${n}`,
    );
  }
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
  assert.deepEqual(refused(await assign(host, "svc_1", SHARED)), [
    "invalid_value",
  ]);
  assert.deepEqual(
    refused(await assign(host, "svc_1", "198.51.100.11", "srv_2")),
    ["invalid_value"],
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
  assert.deepEqual(refused(await setKind(host, SHARED, "dedicated")), [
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

test("the list names the customer who has each address, and who could get one", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    service_ips: [anIp()],
    services: [
      aService({ id: "svc_3", order_id: "3", server_id: "srv_2" }),
      aService({ id: "svc_4", order_id: "4", state: "closing" }),
    ],
  });
  value(await assign(host, "svc_2"));
  const { servers, serverId, addresses, services } = await list(host);
  assert.equal(serverId, "srv_1");
  assert.deepEqual(servers, [
    { id: "srv_1", name: "server-1", online: true },
    { id: "srv_2", name: "server-2", online: true },
  ]);
  const [shared, dedicated, free] = addresses;
  assert.equal(shared.users, 1);
  assert.equal(shared.owner, null);
  assert.equal(dedicated.owner?.customer?.name, "Anna Verdi");
  assert.equal(dedicated.owner?.customer?.billing_id, "56");
  assert.equal(dedicated.owner?.customer?.billing, "WHMCS");
  assert.equal(dedicated.owner?.service?.order_id, "1043");
  assert.equal(free.owner, null);
  assert.deepEqual(services.map((s) => s.id).sort(), ["svc_1", "svc_2"]);
  assert.deepEqual(
    (await list(host, "srv_2")).services.map((s) => s.id),
    ["svc_3"],
  );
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
    services: [],
  });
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
    "invalid_value",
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
