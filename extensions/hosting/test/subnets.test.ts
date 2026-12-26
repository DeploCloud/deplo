import assert from "node:assert/strict";
import { test } from "node:test";
import { addressesOf, canon } from "../src/shared/subnet";
import type { Result } from "../src/shared/types";
import type { IpList } from "../src/staff/ips";
import { anIp, hosting, type HostingHost } from "./host";
import { openPage } from "./page";
import { refused, seed, twoCustomers, value } from "./sold";

const CIDR = "192.0.2.8/29";
const run = (host: HostingHost, fn: string, input: object) =>
  host.call<Result<null>>(fn, { serverId: "srv_1", cidr: CIDR, ...input });
const list = async (host: HostingHost) =>
  value(await host.call<Result<IpList>>("ips.list", { serverId: "srv_1" }));
const one = async (host: HostingHost) => (await list(host)).subnets[0];

test("a small IPv4 subnet is told address by address", () => {
  assert.equal(canon(" 192.0.2.13/29"), CIDR);
  assert.equal(canon("2001:DB8::/64"), "2001:db8::/64");
  assert.deepEqual(addressesOf("192.0.2.4/31"), ["192.0.2.4", "192.0.2.5"]);
  assert.equal(addressesOf("10.0.0.0/23"), null);
  assert.equal(addressesOf("2001:db8::/126"), null);
});

test("a subnet is added once, and one that overlaps is refused under its field", async () => {
  const host = hosting();
  value(await run(host, "ips.set_subnet", { use: "dedicated" }));
  const s = await one(host);
  assert.deepEqual(
    [s.cidr, s.use, s.nextFree],
    [CIDR, "dedicated", "192.0.2.9"],
  );
  const again = await run(host, "ips.set_subnet", {
    cidr: "192.0.2.0/24",
    use: "shared",
  });
  assert.deepEqual(refused(again), ["subnet_refused", "cidr"]);
  for (const cidr of ["198.51.100.300/29", "nonsense", "10.0.0.0/33"])
    assert.deepEqual(
      refused(await run(host, "ips.set_subnet", { cidr, use: "shared" })),
      ["subnet_invalid", "cidr"],
    );
  // Its free addresses are said by the subnet, not one by one.
  assert.ok(
    (await list(host)).addresses.every((a) => a.kind === null || !a.subnet),
  );
});

test("an address of a subnet goes to a service before the server has it", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await run(host, "ips.set_subnet", { use: "dedicated" }));
  value(
    await run(host, "ips.assign", {
      address: "192.0.2.10",
      serviceId: "svc_1",
    }),
  );
  const s = await one(host);
  assert.equal(s.held, 1);
  for (const [fn, more] of [
    ["ips.set_subnet", { use: "shared" }],
    ["ips.remove_subnet", {}],
  ] as const)
    assert.deepEqual(refused(await run(host, fn, more)), ["subnet_in_use"]);
});

test("a whole subnet goes to the team of a service, and is taken back", async () => {
  const host = hosting();
  await twoCustomers(host);
  value(await run(host, "ips.set_subnet", { use: "team" }));
  assert.equal((await one(host)).team, null);
  value(await run(host, "ips.set_subnet", { use: "team", serviceId: "svc_2" }));
  const s = await one(host);
  assert.equal(s.team?.id, "team_2");
  assert.ok(s.owner?.customer);
  value(await run(host, "ips.remove_subnet", {}));
  assert.deepEqual((await list(host)).subnets, []);
});

test("a shared subnet services answer on keeps its use", async () => {
  const host = hosting();
  await twoCustomers(host);
  host.deplo.pool.push({
    serverId: "srv_1",
    address: "192.0.2.10",
    kind: null,
  });
  value(await run(host, "ips.set_subnet", { use: "shared" }));
  await seed(host, {
    service_ips: [anIp({ address: "192.0.2.10", service_id: "svc_1" })],
  });
  for (const [fn, more] of [
    ["ips.set_subnet", { use: "dedicated" }],
    ["ips.remove_subnet", {}],
  ] as const)
    assert.deepEqual(refused(await run(host, fn, more)), ["subnet_in_use"]);
  assert.deepEqual(
    refused(await run(host, "ips.leave_out", { addresses: ["192.0.2.10"] })),
    ["address_in_use", "leftOut"],
  );
});

test("the addresses never given are the ones written, of the subnet only", async () => {
  const host = hosting();
  value(await run(host, "ips.set_subnet", { use: "dedicated" }));
  const out = (addresses: string[]) =>
    run(host, "ips.leave_out", { addresses });
  value(await out(["192.0.2.9"]));
  const s = await one(host);
  assert.deepEqual([s.leftOut, s.nextFree], [["192.0.2.9"], "192.0.2.8"]);
  assert.deepEqual(refused(await out(["192.0.2.99"])), [
    "address_not_found",
    "leftOut",
  ]);
});

test("a subnet is added from the page, and an address of it is given", async (t) => {
  const host = hosting();
  await twoCustomers(host);
  const page = await openPage(t, host, "ips");
  await page.press("Add subnet");
  const cidr = () => page.body.all("dialog")[0].all("input")[0];
  cidr().value = "nonsense";
  // The last button with this name: the dialog's.
  await page.press("Add subnet");
  assert.match(page.text(), /Write it like 203\.0\.113\.0\/29/);
  cidr().value = CIDR;
  await page.press("Add subnet");
  assert.equal(page.body.all("dialog").length, 0);
  assert.match(page.text(), /192\.0\.2\.8\/29.*One address per customer/);
  await page.press("Give an address");
  await page.set("serviceId", "svc_1");
  await page.press("Give an address");
  assert.deepEqual(
    host.deplo.assignments.map((a) => a.address),
    ["192.0.2.9"],
  );
  assert.match(page.text(), /In use: 1/);
});
