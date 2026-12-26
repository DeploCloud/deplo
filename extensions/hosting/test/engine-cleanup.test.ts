import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { advance, retry } from "../src/engine";
import { call } from "../src/shared/host";
import { one } from "../src/shared/store";
import type { ServiceRow } from "../src/shared/types";
import { DeploError } from "@deplocloud/sdk/test";
import {
  aNewCustomer,
  anOrder,
  everyDeath,
  everyFault,
  Lab,
  MANAGED,
  PORTS,
  time,
} from "./engine-kit";

after(() => mock.timers.reset());

const go = (lab: Lab, id = "svc_1") =>
  lab.run(async () => advance((await one("services", { id }))!, time()));

/** Failed, and nothing of it is left in Deplo. */
async function gone(lab: Lab, where: string) {
  // What closes with no days left goes at Deplo's next sweep.
  lab.deplo.sweep();
  const s = await lab.service();
  assert.equal(s.state, "failed", where);
  assert.deepEqual(
    [s.job, s.job_json, s.team_id, s.app_id, s.server_id],
    [null, null, null, null, null],
    where,
  );
  assert.ok(s.error_message, where);
  assert.equal(lab.deplo.apps.size, 0, where);
  assert.equal(lab.deplo.teams.size, 0, where);
  assert.equal(
    lab.deplo.users.size,
    0,
    `${where}: an account goes with its last team`,
  );
  assert.deepEqual(lab.held(), [], where);
  assert.deepEqual(await lab.ips(), [], where);
  const told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    ["service.failed"],
    where,
  );
  const { service } = JSON.parse(told[0].body);
  assert.equal(service.state, "failed", where);
  assert.equal(service.error.message, s.error_message, where);
}

const failing = (change: Partial<ServiceRow>) => async () => {
  const lab = new Lab();
  lab.ends = () => "error";
  await lab.order(anOrder(change));
  return lab;
};
/** A Managed has no App to fail: its second address is not there. */
const poor = async () => {
  const lab = new Lab();
  lab.deplo.pool = lab.deplo.pool.filter((p) => p.address !== "203.0.113.12");
  await lab.order(anOrder({ ...MANAGED, ip_count: 2 }));
  return lab;
};
const CASES = {
  "a single app with an address": failing({ ip_kind: "dedicated" }),
  "a single app that opens ports": failing({ ...PORTS, ip_kind: "dedicated" }),
  "a Managed": poor,
};

test("a failed deploy and an expired wait clean up, and the customer's other App keeps team, IP and quota", async () => {
  for (const [what, end] of [
    ["failed", "error"],
    ["expired", null],
  ] as const) {
    const lab = new Lab();
    await lab.order(anOrder({ ip_kind: "dedicated" }));
    await go(lab);
    await lab.settle();
    const first = await lab.service();
    lab.ends = (id) => (id === first.app_id ? "running" : end);
    await lab.seed({
      services: [
        anOrder({
          id: "svc_2",
          order_id: "1043",
          ip_kind: "dedicated",
          memory_mb: 1024,
        }),
      ],
    });
    await go(lab, "svc_2");
    const team = lab.deplo.teams.get(first.team_id!)!;
    assert.equal(team.quota?.memoryMb, 3072, what);
    assert.equal(lab.held().length, 2, what);
    await lab.settle();
    lab.deplo.sweep();
    const second = await lab.service("svc_2");
    assert.equal(second.state, "failed", what);
    assert.equal(second.error_owner, "provider", what);
    assert.match(
      second.error_message!,
      end ? /did not start\./ : /in time/,
      what,
    );
    assert.deepEqual([...lab.deplo.apps.keys()], [first.app_id], what);
    assert.equal(team.quota?.memoryMb, 2048, what);
    assert.equal(team.closesAt, null, what);
    assert.deepEqual(
      lab.held().map((h) => h.appId),
      [first.app_id],
      what,
    );
    assert.equal((await lab.service()).state, "active", what);
    assert.equal((await lab.customer()).team_id, team.id, what);
    const told = await lab.told();
    assert.deepEqual(
      told.map((t) => t.type),
      ["service.ready", "service.failed"],
      what,
    );
  }
});

test("the wait has the time of the settings, and no more", async () => {
  const lab = await failing({})();
  lab.ends = () => null;
  await go(lab);
  for (let i = 0; i < 9; i++) {
    lab.tick(60_000);
    await lab.host.schedule("advance");
  }
  assert.equal((await lab.service()).job, "create", "nine minutes");
  await lab.settle();
  await gone(lab, "over ten");
});

for (const [name, setup] of Object.entries(CASES)) {
  test(`cleanup that dies half way ends at the next minute: ${name}`, async () => {
    const seen = await everyDeath(setup, go, gone);
    assert.ok(seen.length > 30, `${seen.length}`);
  });
  test(`cleanup whose action fails, or whose answer is lost, ends: ${name}`, async () => {
    const seen = await everyFault(setup, go, gone);
    assert.ok(
      seen.includes(name === "a Managed" ? "teams.close" : "apps.close"),
    );
  });
}

test("a refusal of Deplo ends the creation, and says what Deplo said", async () => {
  for (const [action, code] of [
    ["teams.quota", "no_capacity"],
    ["apps.provision_template", "unavailable"],
    ["domains.write", "invalid_value"],
  ] as const) {
    const lab = await failing({ domain: "shop.example.com" })();
    const real = lab.host.answers[action] as (i: unknown) => unknown;
    lab.host.answers[action] = () => {
      throw new DeploError("BAD_INPUT", "Deplo's own words.");
    };
    await go(lab);
    lab.host.answers[action] = real;
    await lab.settle();
    await gone(lab, action);
    const s = await lab.service();
    assert.equal(s.error_code, code, action);
    assert.match(
      s.error_message!,
      /^(?!Deplo refused).*Deplo's own words\./,
      action,
    );
    assert.equal(
      s.error_owner,
      action === "domains.write" ? "billing" : "provider",
    );
  }
});

test("a server that never answers ends the creation at its deadline, and the cleanup waits for it", async () => {
  const lab = await failing({ ip_kind: "dedicated" })();
  lab.deplo.servers[0].online = false;
  await go(lab);
  assert.equal((await lab.service()).error_code, "server_unreachable");
  for (let i = 0; i < 14; i++) {
    lab.tick();
    await lab.host.schedule("advance");
  }
  const s = await lab.service();
  assert.match(s.error_message!, /in time.*does not answer/);
  lab.deplo.servers[0].online = true;
  await lab.settle();
  await gone(lab, "offline");
});

test("a cleanup that Deplo cannot do now is tried until it can", async () => {
  const lab = await failing({})();
  await go(lab);
  const close = lab.host.answers["apps.close"] as (i: unknown) => unknown;
  lab.host.answers["apps.close"] = () => {
    throw new DeploError("UNAVAILABLE", "Not now.");
  };
  for (let i = 0; i < 40; i++) {
    lab.tick();
    await lab.host.schedule("advance");
  }
  const s = await lab.service();
  assert.deepEqual([s.state, s.job], ["provisioning", "cleanup"]);
  assert.match(s.error_message!, /did not start/, "it keeps the first reason");
  assert.deepEqual(await lab.told(), []);
  lab.host.answers["apps.close"] = close;
  await lab.settle();
  await gone(lab, "at last");
});

test("retry creates a failed service again, with a callback of its own", async () => {
  const lab = await failing({ ip_kind: "dedicated" })();
  await go(lab);
  await lab.settle();
  await gone(lab, "first");
  lab.ends = () => "running";
  const [a, b] = await lab.run(async () => {
    const row = (await one("services", { id: "svc_1" }))!;
    return Promise.all([retry(row), retry(row)]);
  });
  assert.ok(a.ok && b.ok);
  assert.equal(a.value.state, "provisioning");
  assert.equal(a.value.error_code, null);
  assert.equal(a.value.server_id, "srv_1");
  await lab.settle();
  const s = await lab.service();
  assert.equal(s.state, "active");
  assert.equal(lab.deplo.apps.size, 1);
  assert.equal(lab.held().length, 1);
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.failed", "service.ready"],
  );

  const no = await lab.run(() => retry(s));
  assert.equal(!no.ok && no.error.code, "not_in_this_state");
});

test("retry with no room leaves the service failed", async () => {
  const lab = await failing({})();
  await go(lab);
  await lab.settle();
  lab.deplo.servers = [];
  const no = await lab.run(async () =>
    retry((await one("services", { id: "svc_1" }))!),
  );
  assert.equal(!no.ok && no.error.code, "no_capacity");
  await gone(lab, "still");
});

test("two failures of a retried service are two callbacks", async () => {
  const lab = await failing({})();
  for (let i = 0; i < 2; i++) {
    await go(lab);
    await lab.settle();
    if (!i)
      await lab.run(async () =>
        retry((await one("services", { id: "svc_1" }))!),
      );
  }
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.failed", "service.failed"],
  );
});

test("a cleanup never closes the team another order of the customer is waiting for", async () => {
  const lab = new Lab();
  await lab.order(
    anOrder({ template_slug: "gone", variant_slug: null }),
    aNewCustomer(),
  );
  await lab.seed({
    services: [
      anOrder({
        id: "svc_2",
        order_id: "1043",
        next_run_at: "2026-12-25T12:06:00.000Z",
      }),
    ],
  });
  await lab.settle();
  assert.equal((await lab.service()).state, "failed");
  assert.equal((await lab.service("svc_2")).state, "active");
  assert.equal(lab.did.get("teams.close"), undefined);
  assert.equal(lab.deplo.teams.size, 1);
  assert.equal([...lab.deplo.teams.values()][0].quota?.memoryMb, 2048);
});

test("a cleanup leaves alone the App staff made in the customer's team", async () => {
  const lab = await failing({})();
  await go(lab);
  const { team_id } = await lab.service();
  const theirs = await lab.run(() =>
    call("apps.provision_template", {
      teamId: team_id!,
      templateSlug: "n8n",
      variantSlug: "small",
      serverId: "srv_1",
    }),
  );
  await lab.settle();
  lab.deplo.sweep();
  assert.equal((await lab.service()).state, "failed");
  assert.deepEqual([...lab.deplo.apps.keys()], [theirs.id]);
  assert.equal(lab.deplo.apps.get(theirs.id)?.closesAt, null);
});
