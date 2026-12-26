import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import type { PoolAddress } from "@deplocloud/sdk/manifest";
import { DeploError } from "@deplocloud/sdk/test";
import { changePlan, findRoom, move } from "../src/engine";
import { one } from "../src/shared/store";
import {
  aNewCustomer,
  anActive,
  anOrder,
  Lab,
  MANAGED,
  time,
} from "./engine-kit";
import { aProduct } from "./host";

after(() => mock.timers.reset());

/** The server each order was given, and a customer of its own. */
const orderOn = (lab: Lab, n: number, server_id: string, more = {}) =>
  lab.order(
    anOrder({
      id: `svc_${n}`,
      order_id: `${n}`,
      customer_id: `cus_${n}`,
      server_id,
      ...more,
    }),
    aNewCustomer({
      id: `cus_${n}`,
      billing_id: `${n}`,
      email: `c${n}@example.com`,
    }),
  );
const far = "2027-01-01T00:00:00.000Z";
/** One minute of the worker; what a dead run throws is the breaker's to count. */
const minute = async (lab: Lab) => {
  lab.tick();
  let died = 0;
  for (const s of ["advance", "reconcile"] as const)
    await lab.host.schedule(s).catch((e: DeploError) => {
      if (e.code !== "TIMEOUT") throw e;
      died++;
    });
  return died;
};

test("a server off for an hour: an order on another one goes on at once", async () => {
  const lab = new Lab();
  const { deplo, host } = lab;
  Object.assign(deplo.servers[0], {
    online: false,
    size: { cpuMillis: 64_000, memoryMb: 262_144, diskGb: 2_000 },
  });
  // Each question to a server that is off takes two seconds of the run.
  for (const [action, answer] of Object.entries(host.answers)) {
    if (typeof answer !== "function") continue;
    host.answers[action] = (input: never) => {
      const { serverId, appId } = input as Record<string, string>;
      const on = serverId ?? deplo.apps.get(appId)?.serverId;
      if (on === "srv_1" && !deplo.servers[0].online) mock.timers.tick(2_000);
      return answer(input);
    };
  }
  for (let n = 1; n <= 30; n++)
    await orderOn(lab, n, "srv_1", { deadline_at: far });
  for (let i = 0; i < 60; i++) assert.equal(await minute(lab), 0);
  assert.equal((await lab.service("svc_1")).state, "provisioning");
  assert.equal((await lab.service("svc_1")).error_code, "server_unreachable");

  await orderOn(lab, 99, "srv_2");
  await minute(lab);
  await minute(lab);
  assert.equal((await lab.service("svc_99")).state, "active");

  deplo.servers[0].online = true;
  for (let i = 0; i < 60; i++) await minute(lab);
  const last = await lab.service("svc_30");
  assert.deepEqual([last.state, last.error_code], ["active", null]);
});

test("a service whose run always dies waits longer each time, and the others go on", async () => {
  const lab = new Lab();
  const deploy = lab.host.answers["apps.deploy"] as (i: object) => unknown;
  let deadly = true;
  lab.host.answers["apps.deploy"] = (input: { appId: string }) => {
    if (deadly && lab.deplo.apps.get(input.appId)?.serverId === "srv_1")
      return lab.host.die();
    return deploy(input);
  };
  await orderOn(lab, 1, "srv_1", { deadline_at: far });
  let died = 0;
  for (let i = 0; i < 10; i++) died += await minute(lab);
  assert.ok(died > 1 && died < 5, `the breaker pauses at five: ${died}`);
  await orderOn(lab, 2, "srv_2");
  for (let i = 0; i < 3; i++) await minute(lab);
  assert.equal((await lab.service("svc_2")).state, "active");
  for (let i = 0; i < 120; i++) await minute(lab);
  deadly = false;
  for (let i = 0; i < 35; i++) await minute(lab);
  const s = await lab.service("svc_1");
  assert.deepEqual([s.state, s.dead_runs], ["active", 0]);
});

for (const [name, sold, step] of [
  ["a single app", { ip_kind: "dedicated" }, "app_ip"],
  ["a Managed", MANAGED, "team_ips"],
  ["a shared address", {}, "app_ip"],
] as const)
  test(`a server away for a moment does not lose a good order: ${name}`, async () => {
    const lab = new Lab();
    await lab.order(anOrder({ ...sold, step: null }));
    const pool = lab.host.answers["ip.pool.read"] as (i: unknown) => unknown;
    lab.host.answers["ip.pool.read"] = (i: never) => {
      lab.deplo.servers[0].online = false;
      lab.host.answers["ip.pool.read"] = pool;
      return pool(i);
    };
    await minute(lab);
    let s = await lab.service();
    assert.deepEqual(
      [s.state, s.job, s.step, s.error_code],
      ["provisioning", "create", step, "server_unreachable"],
    );
    await minute(lab);
    lab.deplo.servers[0].online = true;
    await lab.settle();
    s = await lab.service();
    assert.deepEqual([s.state, s.error_code], ["active", null]);
    assert.equal((await lab.ips()).length, 1);
    assert.deepEqual(
      (await lab.told()).map((t) => t.type),
      ["service.ready"],
    );
  });

for (const [name, sold] of [
  ["a single app", { ip_kind: "dedicated" }],
  ["a Managed", MANAGED],
] as const)
  test(`a server on whose agent is late with its addresses does not lose a good order: ${name}`, async () => {
    const lab = new Lab();
    await lab.order(anOrder({ ...sold, step: null }));
    const pool = lab.host.answers["ip.pool.read"] as (
      i: unknown,
    ) => PoolAddress[];
    lab.host.answers["ip.pool.read"] = (i: never) => {
      lab.host.answers["ip.pool.read"] = pool;
      // Deplo knows then only the address the server was added at.
      return pool(i).map((p) => ({ ...p, onServer: p.usual, usual: false }));
    };
    await minute(lab);
    assert.equal((await lab.service()).error_code, "server_unreachable");
    await lab.settle();
    const s = await lab.service();
    assert.deepEqual([s.state, s.error_code], ["active", null]);
    assert.equal((await lab.ips()).length, 1);
  });

test("the link drops while an address, or a domain, is given: the order goes on", async () => {
  for (const action of ["ip.assign", "domains.write"]) {
    const lab = new Lab();
    await lab.order(
      anOrder({ ip_kind: "dedicated", domain: "shop.example.com" }),
    );
    lab.host.loseAnswer(action);
    await lab.settle();
    assert.equal((await lab.service()).state, "active", action);
    assert.equal(lab.held().length, 1, action);
  }
});

test("a server whose agent is late with its addresses: whoever asks is told to try again, not that none is free", async () => {
  const lab = await anActive();
  const pool = lab.host.answers["ip.pool.read"] as (
    i: unknown,
  ) => PoolAddress[];
  const late = () => {
    lab.host.answers["ip.pool.read"] = (i: never) =>
      pool(i).map((p) => ({ ...p, onServer: p.usual, usual: false }));
  };
  const own = aProduct({ id: "own", ip_kind: "dedicated" });
  const room = (product = own) =>
    lab.run(() => findRoom("int_1", null, product, null));
  const wants = async (n: number) => {
    const s = await lab.service();
    return [
      await room({ ...own, ip_count: n }),
      await lab.run(() => changePlan(s, { ...own, ip_count: n }, null, time())),
    ].map((r) => !r.ok && [r.error.code, r.error.retryAfter]);
  };
  late();
  const again = ["server_unreachable", 60];
  assert.deepEqual(await wants(1), [again, again]);
  const none = ["no_capacity", undefined];
  assert.deepEqual(await wants(50), [none, none], "the pool has not so many");

  lab.host.answers["ip.pool.read"] = pool;
  assert.ok((await room()).ok);
  let s = await lab.service();
  assert.ok((await lab.run(() => changePlan(s, own, null, time()))).ok);
  await lab.settle();
  late();
  s = await lab.service();
  const moved = await lab.run(() => move(s, "srv_2", time()));
  assert.deepEqual(
    !moved.ok && [moved.error.code, moved.error.retryAfter],
    again,
  );
});

test("a plan with more addresses on a server that is off: it says so", async () => {
  const lab = await anActive();
  lab.deplo.servers[0].online = false;
  const own = aProduct({ id: "own", ip_kind: "dedicated" });
  const r = await lab.run(async () =>
    changePlan((await one("services", { id: "svc_1" }))!, own, null, time()),
  );
  assert.equal(!r.ok && r.error.code, "server_unreachable");
});
