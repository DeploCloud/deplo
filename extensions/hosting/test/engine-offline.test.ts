import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { aNewCustomer, anOrder, Lab } from "./engine-kit";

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
