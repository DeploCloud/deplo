import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import {
  advance,
  changePlan,
  findRoom,
  retry,
  runAdvance,
  teamName,
  wake,
} from "../src/engine";
import { call } from "../src/shared/host";
import { one, update } from "../src/shared/store";
import type { ServiceRow } from "../src/shared/types";
import {
  aNewCustomer,
  anActive,
  anOrder,
  everyDeath,
  everyFault,
  Lab,
  MANAGED,
  PORTS,
  time,
} from "./engine-kit";
import { aCustomer, aProduct } from "./host";

after(() => mock.timers.reset());

const go = (lab: Lab, id = "svc_1") =>
  lab.run(async () => advance((await one("services", { id }))!, time()));
const N8N = { slug: "n8n", variant: "small" };

const ORDERS: Record<string, Partial<ServiceRow>> = {
  "a single app": {},
  "a single app with two addresses and a domain": {
    ip_kind: "dedicated",
    ip_count: 2,
    domain: "shop.example.com",
  },
  "a single app that opens ports": { ...PORTS, ip_kind: "dedicated" },
  "a Managed": { ...MANAGED, ip_count: 2, apps: 3, databases: 0 },
};

/** Active, and with one of each thing. */
async function whole(lab: Lab, where: string, users = 1) {
  const { deplo } = lab;
  const s = await lab.service();
  const single = s.mode === "app";
  const c = await lab.customer();
  assert.equal(s.state, "active", `${where}: ${s.error_message}`);
  assert.deepEqual(
    [s.job, s.step, s.job_json, s.lease_token],
    [null, null, null, null],
    where,
  );
  assert.equal(deplo.users.size, users, where);
  assert.equal(deplo.teams.size, 1, where);
  assert.equal(deplo.apps.size, single ? 1 : 0, where);
  assert.ok(deplo.teams.has(s.team_id!), where);
  assert.equal(c.team_id, single ? s.team_id : null, where);
  assert.ok(deplo.users.has(c.user_id!), where);
  assert.equal(deplo.teams.get(s.team_id!)!.quota?.memoryMb, 2048, where);
  const ips = await lab.ips();
  assert.equal(ips.length, s.ip_count, where);
  assert.equal(ips.filter((i) => i.main).length, 1, where);
  const held = lab.held();
  assert.equal(held.length, s.ip_kind === "dedicated" ? s.ip_count : 0, where);
  assert.deepEqual(
    held.map((h) => h.id).sort(),
    ips.flatMap((i) => i.assignment_id ?? []).sort(),
    where,
  );
  if (single) {
    const app = deplo.apps.get(s.app_id!)!;
    assert.equal(app.status, "running", where);
    assert.deepEqual(app.resources, { cpuMilli: 1000, memoryMb: 2048 }, where);
    assert.deepEqual(app.domains, s.domain ? [s.domain] : [], where);
    assert.equal(lab.did.get("apps.deploy"), 1, where);
    const ports = s.template_slug === "minecraft";
    for (const h of held) assert.equal(h.appId, ports ? null : app.id, where);
  }
  const told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    ["service.ready"],
    where,
  );
  assert.equal(JSON.parse(told[0].body).service.state, "active", where);
}

const ordered = (change: Partial<ServiceRow>) => async () => {
  const lab = new Lab();
  await lab.order(anOrder(change));
  return lab;
};

test("a single app goes from order to active, and a Managed in one call", async () => {
  const lab = await ordered({})();
  const s = await go(lab);
  assert.ok(lab.host.calls.length <= 60, `${lab.host.calls.length} calls`);
  assert.equal(s.state, "provisioning");
  assert.equal(s.step, "wait");
  assert.equal(lab.deplo.apps.get(s.app_id!)?.status, "deploying");
  assert.deepEqual(await lab.told(), []);
  await lab.settle(2);
  await whole(lab, "app");
  assert.equal(lab.deplo.teams.get(s.team_id!)?.name, "Mario Rossi apps");
  assert.equal((await lab.service()).url, lab.deplo.apps.get(s.app_id!)!.url);

  const managed = await ordered(ORDERS["a Managed"])();
  assert.equal((await go(managed)).state, "active");
  await whole(managed, "managed");
  const team = [...managed.deplo.teams.values()][0];
  assert.deepEqual(
    [team.name, team.preset, team.deleteWhenEmpty],
    ["Mario Rossi", "managed", false],
  );
  assert.deepEqual([team.quota?.maxApps, team.quota?.maxDatabases], [3, 0]);
});

test("wake makes the next minute look at once", async () => {
  const lab = await ordered({})();
  const s = await go(lab);
  lab.deplo.finish(s.app_id!);
  await lab.host.schedule("advance");
  assert.equal(
    (await lab.service()).state,
    "provisioning",
    "it waits its 30 seconds",
  );
  await lab.run(() => wake(s.app_id!));
  mock.timers.tick(1);
  await lab.host.schedule("advance");
  await whole(lab, "woken");
});

for (const [name, change] of Object.entries(ORDERS)) {
  test(`for every step: the run dies right after the action, the next run ends with one of each thing: ${name}`, async () => {
    const seen = await everyDeath(ordered(change), go, whole);
    // To the last write, the callback's included.
    assert.ok(seen.length > 30, `${seen.length}`);
    assert.ok(seen.includes("storage.insert"));
  });
  test(`for every step: an action that fails, or whose answer is lost, ends with one of each thing: ${name}`, async () => {
    const seen = await everyFault(ordered(change), go, whole);
    for (const a of ["users.provision", "teams.provision", "teams.quota"])
      assert.ok(seen.includes(a), a);
  });
  test(`whichever action Deplo refuses, the order is whole or leaves nothing: ${name}`, async () => {
    const seen = await everyFault(
      ordered(change),
      go,
      async (lab, where) => {
        lab.deplo.sweep();
        const s = await lab.service();
        if (s.state === "active") return whole(lab, where);
        assert.deepEqual([s.state, s.job], ["failed", null], where);
        assert.ok(s.error_message, where);
        assert.equal(lab.deplo.apps.size + lab.deplo.teams.size, 0, where);
        assert.deepEqual([lab.held(), await lab.ips()], [[], []], where);
        assert.deepEqual(
          (await lab.told()).map((t) => t.type),
          ["service.failed"],
          where,
        );
      },
      true,
    );
    assert.ok(seen.includes("teams.provision"));
  });
}

test("for every step: two advances at once do the action once", async () => {
  for (const [name, change] of Object.entries(ORDERS)) {
    const lab = await ordered(change)();
    for (let i = 0; i < 6; i++) {
      await lab.run(async () => {
        const s = (await one("services", { id: "svc_1" }))!;
        await Promise.all([advance(s, time()), advance(s, time())]);
      });
      lab.tick();
    }
    await whole(lab, name);
    for (const a of ["users.provision", "teams.provision"])
      assert.equal(lab.did.get(a), 1, `${name}: ${a}`);
  }
});

test("two orders of a new customer at once make one user and one team", async () => {
  const lab = await ordered({})();
  await lab.seed({
    services: [anOrder({ id: "svc_2", order_id: "1043" })],
  });
  await lab.run(async () => {
    const [a, b] = await Promise.all(
      ["svc_1", "svc_2"].map((id) => one("services", { id })),
    );
    await Promise.all([advance(a!, time()), advance(b!, time())]);
  });
  await lab.settle();
  assert.equal(lab.deplo.users.size, 1);
  assert.equal(lab.deplo.teams.size, 1);
  assert.equal(lab.deplo.apps.size, 2);
  const team = [...lab.deplo.teams.values()][0];
  assert.equal(team.quota?.memoryMb, 4096, "both are in the quota");
  const [a, b] = [await lab.service(), await lab.service("svc_2")];
  assert.deepEqual([a.state, b.state], ["active", "active"]);
  assert.notEqual(a.app_id, b.app_id);
});

test("one service sold with no memory limit leaves its team with none", async () => {
  const lab = await ordered({})();
  await lab.seed({
    services: [anOrder({ id: "svc_2", order_id: "1043", memory_mb: null })],
  });
  await lab.settle();
  const [team] = [...lab.deplo.teams.values()];
  assert.deepEqual([team.quota?.memoryMb, team.quota?.cpuMillis], [null, 2000]);
});

test("two Apps of one team whose answers were lost are not taken for one another", async () => {
  const lab = await ordered({})();
  await lab.seed({
    services: [
      anOrder({ id: "svc_2", order_id: "1043", variant_slug: "queue" }),
    ],
  });
  const lost: string[] = [];
  const make = lab.host.answers["apps.provision_template"] as (i: {
    variantSlug: string;
  }) => { id: string };
  lab.host.answers["apps.provision_template"] = (i: {
    variantSlug: string;
    inputs: Record<string, string>;
  }) => {
    const app = make({ ...i, inputs: { QUEUE_NAME: "q" } } as never);
    if (lost.includes(i.variantSlug)) return app;
    lost.push(i.variantSlug);
    lab.deplo.apps.get(app.id)!.name = i.variantSlug;
    throw new DeploError("UNAVAILABLE", "Lost.");
  };
  // Deplo promises no order.
  const read = lab.host.answers["instance.teams.read"] as (
    i: unknown,
  ) => { apps?: unknown[] }[];
  lab.host.answers["instance.teams.read"] = (i: unknown) =>
    read(i).map((t) => ({
      ...t,
      ...(t.apps && { apps: [...t.apps].reverse() }),
    }));
  await lab.settle();
  assert.equal(lab.deplo.apps.size, 2);
  assert.equal((await lab.service()).app_name, "small");
  assert.equal((await lab.service("svc_2")).app_name, "queue");
});

test("a link that was sent is not made again: the second would break the first", async () => {
  const lab = await ordered({})();
  await go(lab);
  lab.tick();
  /** The longest wait after a run that died. */
  const later = 31 * 60_000;
  // The run dies with the callback written and the service not yet active.
  for (let n = 1; !(await lab.told()).length; n++) {
    assert.ok(n < 40);
    lab.host.dieAfter(n);
    await lab.host.schedule("advance").catch(() => {});
    if (!(await lab.told()).length) lab.tick(later);
  }
  assert.equal((await lab.service()).state, "provisioning");
  lab.tick(later);
  await lab.host.schedule("advance");
  const calls = lab.host.calls.map((c) => c.action);
  assert.equal((await lab.service()).state, "active");
  assert.ok(
    !calls.includes("users.read"),
    "it does not look for whom to send it to",
  );
});

test("a service said to be ready is not taken away when its App breaks right after", async () => {
  const lab = await ordered({})();
  await go(lab);
  lab.tick();
  for (let n = 1; !(await lab.told()).length; n++) {
    assert.ok(n < 40);
    lab.host.dieAfter(n);
    await lab.host.schedule("advance").catch(() => {});
    if (!(await lab.told()).length) lab.tick(31 * 60_000);
  }
  const s = await lab.service();
  assert.equal(s.state, "provisioning");
  lab.deplo.apps.get(s.app_id!)!.status = "error";
  lab.tick(31 * 60_000);
  await lab.settle();
  assert.equal((await lab.service()).state, "active");
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.ready"],
  );
});

test("an order whose answer was lost does not take another order's App that is closing", async () => {
  const lab = await ordered({})();
  const { answers } = lab.host;
  const make = answers["apps.provision_template"] as (i: unknown) => {
    id: string;
  };
  answers["apps.provision_template"] = (i: unknown) => {
    // The other order's App failed and is on its way out; this one's is never made.
    lab.deplo.apps.get(make(i).id)!.closesAt = "2099-01-01T00:00:00.000Z";
    answers["apps.provision_template"] = make;
    throw new DeploError("UNAVAILABLE", "Lost.");
  };
  await lab.settle();
  const s = await lab.service();
  assert.equal(s.state, "active", s.error_message ?? "");
  assert.equal(lab.deplo.apps.get(s.app_id!)!.closesAt, null);
});

test("the team, and the account with it, that go under a new order are made again", async () => {
  for (const before of ["teams.quota", "apps.provision_template"] as const) {
    const lab = await ordered({})();
    const real = lab.host.answers[before];
    lab.host.answers[before] = () => {
      lab.host.answers[before] = real;
      lab.deplo.teams.clear();
      lab.deplo.users.clear();
      const code = before === "teams.quota" ? "NOT_FOUND" : "UNAVAILABLE";
      throw new DeploError(code, "It went.");
    };
    await lab.settle();
    await whole(lab, before);
  }
});

test("a step does not start without time left", async () => {
  const lab = await ordered({})();
  const short = { left: () => 5_999, has: (ms: number) => 5_999 >= ms };
  const s = await lab.run(async () =>
    advance((await one("services", { id: "svc_1" }))!, short),
  );
  assert.equal(s.job, "create");
  assert.equal(lab.deplo.users.size, 0);

  // Time for two steps and no more.
  let asked = 0;
  const two = { left: () => 0, has: () => ++asked <= 3 };
  await lab.run(async () =>
    advance((await one("services", { id: "svc_1" }))!, two),
  );
  assert.equal((await lab.service()).step, "quota");
  assert.equal(
    (await lab.service()).lease_token,
    null,
    "it gives the row back",
  );
  await lab.settle();
  await whole(lab, "later");
});

test("an activated user, a staff account or another customer's user is never adopted", async () => {
  const lost = async (
    user: { activated?: boolean; staff?: boolean },
    others: unknown[] = [],
  ) => {
    const lab = new Lab();
    const { userId } = lab.deplo.addUser({
      email: "mario@example.com",
      ...user,
    });
    await lab.order(
      anOrder(),
      aNewCustomer({ user_intent_at: "2026-12-25T11:00:00.000Z" }),
    );
    await lab.seed({
      customers: others.map((o) => ({
        ...(o as object),
        user_id: (o as { user_id?: string }).user_id && userId,
      })),
    });
    await go(lab);
    await lab.settle(3);
    return { lab, userId };
  };
  const other = { id: "cus_2", billing_id: "56", team_id: null };
  for (const [name, user, others] of [
    ["activated", { activated: true }, []],
    ["staff", { staff: true }, []],
    ["linked to another", {}, [aCustomer({ ...other, user_id: "x" })]],
    [
      "asked by another billing",
      {},
      [
        aCustomer({
          ...other,
          integration_id: "int_2",
          email: "MARIO@example.com",
          user_intent_at: "2026-12-25T11:30:00.000Z",
        }),
      ],
    ],
  ] as const) {
    const { lab } = await lost(user, [...others]);
    const s = await lab.service();
    assert.equal(s.state, "failed", name);
    assert.equal(s.error_code, "email_in_use", name);
    assert.equal(s.error_owner, "provider", name);
    const c = await lab.customer();
    assert.equal(c.user_id, null, name);
    assert.equal(c.user_intent_at, null, name);
    assert.equal(lab.deplo.teams.size, 0, name);
    assert.deepEqual(
      (await lab.told()).map((t) => t.type),
      ["service.failed"],
      name,
    );
  }
  const { lab, userId } = await lost({});
  await whole(lab, "our own, whose answer was lost");
  assert.equal((await lab.customer()).user_id, userId);
});

test("a taken email that nobody here asked for fails, and works once staff link the user", async () => {
  const lab = new Lab();
  const { userId } = lab.deplo.addUser({
    email: "mario@example.com",
    activated: true,
  });
  await lab.order();
  await go(lab);
  await lab.settle(3);
  assert.equal((await lab.service()).error_code, "email_in_use");
  await lab.run(() =>
    update("customers", { id: "cus_1" }, { user_id: userId }),
  );
  const again = await lab.run(async () => {
    const r = await retry((await one("services", { id: "svc_1" }))!);
    assert.ok(r.ok);
    return advance(r.value, time());
  });
  assert.equal(again.state, "provisioning");
  await lab.settle(3);
  const s = await lab.service();
  assert.equal(s.state, "active");
  assert.equal(s.error_code, null);
  assert.equal((await lab.customer()).activated, true);
  assert.deepEqual(
    (await lab.told()).map((t) => t.type),
    ["service.failed", "service.ready"],
  );
});

test("no server has room: refused, nothing written", async () => {
  const lab = new Lab();
  const big = aProduct({ memory_mb: 20_000 });
  const ask = (product = aProduct(), template: typeof N8N | null = N8N) =>
    lab.run(() => findRoom("int_1", null, product, template));
  const refused = async (what: string, ...a: Parameters<typeof ask>) => {
    const r = await ask(...a);
    assert.equal(!r.ok && r.error.code, "no_capacity", what);
    assert.equal(!r.ok && r.error.owner, "provider", what);
  };
  await refused("memory", big);
  await refused("disk", aProduct({ disk_gb: 201 }));
  await refused("addresses", aProduct({ ip_kind: "dedicated", ip_count: 3 }));
  assert.deepEqual(await lab.rows("services"), []);
  assert.deepEqual(await lab.rows("customers"), []);

  const two = await ask(aProduct({ ip_kind: "dedicated", ip_count: 2 }));
  assert.deepEqual(two, {
    ok: true,
    value: { serverId: "srv_1", addresses: ["203.0.113.11", "203.0.113.12"] },
  });
  lab.deplo.servers[0].sharedUserIds = true;
  const other = await ask();
  assert.equal(
    other.ok && other.value.serverId,
    "srv_2",
    "users shared and not accepted",
  );
  lab.deplo.servers[0].accepted = true;
  lab.deplo.servers[1].online = false;
  assert.equal(
    ((await ask()) as { value: { serverId: string } }).value.serverId,
    "srv_1",
  );
  lab.deplo.pool = lab.deplo.pool.filter((p) => p.kind !== "shared");
  await refused("no shared address");
  lab.deplo.servers = [];
  await refused("no server");
});

test("two orders for the last room: one is refused", async () => {
  for (const [what, sold, last] of [
    ["memory", { memory_mb: 16_384 }, 2],
    ["an address", { ip_kind: "dedicated", ip_count: 2 }, 1],
  ] as const) {
    const lab = new Lab();
    let sellable = 0;
    for (const n of [1, 2, 3]) {
      const room = await lab.run(() =>
        findRoom("int_1", null, aProduct(sold), N8N),
      );
      if (!room.ok) {
        assert.equal(room.error.code, "no_capacity", what);
        continue;
      }
      sellable++;
      await lab.seed({
        customers: [
          aNewCustomer({
            id: `cus_${n}`,
            billing_id: `${n}`,
            email: `${n}@example.com`,
          }),
        ],
        services: [
          anOrder({
            id: `svc_${n}`,
            order_id: `${n}`,
            customer_id: `cus_${n}`,
            server_id: room.value.serverId,
            ...sold,
          }),
        ],
      });
    }
    assert.equal(sellable, last, what);
    // Every one that was let in has its room.
    await lab.settle();
    for (let n = 1; n <= last; n++)
      assert.equal((await lab.service(`svc_${n}`)).state, "active", what);
  }
});

test("a Managed takes its room before its customer makes the first App, and once after", async () => {
  for (const [what, sold] of [
    ["shared", { ip_kind: "shared" }],
    ["dedicated", {}],
  ] as const) {
    const lab = await anActive({ ...MANAGED, ...sold, memory_mb: 10_000 });
    const { team_id, server_id } = await lab.service();
    lab.deplo.servers = lab.deplo.servers.filter(
      (s) => s.serverId === server_id,
    );
    const room = async (memory_mb: number) => {
      const r = await lab.run(() =>
        findRoom("int_1", null, aProduct({ memory_mb }), N8N),
      );
      return r.ok;
    };
    const plan = async (memory_mb: number) => {
      const s = await lab.service();
      const other = { ...MANAGED, ...sold, id: `p${memory_mb}`, memory_mb };
      const r = await lab.run(() =>
        changePlan(s, aProduct(other), null, time()),
      );
      return r.ok;
    };
    assert.deepEqual([await room(7_000), await room(6_000)], [false, true]);
    assert.deepEqual([await plan(17_000), await plan(16_000)], [false, true]);
    assert.ok(await plan(10_000));
    await lab.run(() =>
      call("apps.provision_template", {
        teamId: team_id!,
        templateSlug: "n8n",
        serverId: server_id!,
        inputs: {},
      }),
    );
    assert.deepEqual(
      [await room(7_000), await room(6_000)],
      [false, true],
      what,
    );
  }
});

test("a customer's single apps stay on their server, whose team holds the whole plan", async () => {
  const lab = await ordered({ server_id: "srv_2" })();
  const ask = async (change = {}) =>
    lab.run(async () =>
      findRoom(
        "int_1",
        await one("customers", { id: "cus_1" }),
        aProduct(change),
        N8N,
      ),
    );
  const during = await ask();
  assert.equal(
    during.ok && during.value.serverId,
    "srv_2",
    "while the first is being created",
  );
  await lab.settle();
  const r = await ask();
  assert.equal(r.ok && r.value.serverId, "srv_2");
  const none = await ask({ memory_mb: 15_000 });
  assert.equal(!none.ok && none.error.code, "no_capacity");
  const managed = await lab.run(async () =>
    findRoom(
      "int_1",
      await one("customers", { id: "cus_1" }),
      aProduct({ ...MANAGED, memory_mb: 15_000 }),
      null,
    ),
  );
  assert.equal(
    managed.ok && managed.value.serverId,
    "srv_1",
    "a Managed has its own team",
  );
});

test("an App that opens ports has the team's IP before it is created", async () => {
  const lab = await ordered({ ...PORTS, ip_kind: "dedicated" })();
  await go(lab);
  const order = lab.host.calls.map((c) => c.action);
  assert.ok(
    order.indexOf("ip.assign") < order.indexOf("apps.provision_template"),
  );
  assert.ok(order.includes("apps.provision_template"));
  await lab.settle(3);
  await whole(lab, "ports");
  const [given] = lab.held();
  assert.deepEqual([given.appId, given.billingClientRef], [null, "55"]);
});

test("an address that Deplo holds back is skipped for another", async () => {
  const lab = await ordered({ ip_kind: "dedicated" })();
  const { answers } = lab.host;
  const assign = answers["ip.assign"] as (i: unknown) => unknown;
  answers["ip.assign"] = (i: { address: string }) => {
    if (i.address === "203.0.113.11")
      throw new DeploError("BAD_INPUT", "Its ports are still open.");
    return assign(i);
  };
  await go(lab);
  await lab.settle(3);
  await whole(lab, "the other one");
  assert.equal(lab.held()[0].address, "203.0.113.12");
});

test("an address staff gave the team by hand is not the service's", async () => {
  const lab = await ordered({ ...MANAGED, ip_count: 1 })();
  lab.failNth(3, true);
  await go(lab);
  const team = [...lab.deplo.teams.keys()][0];
  await lab.run(async () => {
    await call("ip.assign", {
      serverId: "srv_1",
      address: "203.0.113.11",
      teamId: team,
    });
  });
  await lab.settle();
  const [ip] = await lab.ips();
  assert.equal(ip.address, "203.0.113.12");
});

test("a new order reopens a team that is closing with its last App; not one staff stopped", async () => {
  const lab = await ordered({})();
  await lab.settle();
  const first = await lab.service();
  await lab.run(async () => {
    await call("apps.close", { appId: first.app_id! });
  });
  const team = lab.deplo.teams.get(first.team_id!)!;
  assert.ok(team.closesAt, "the team goes with it");
  await lab.seed({ services: [anOrder({ id: "svc_2", order_id: "1043" })] });
  await go(lab, "svc_2");
  await lab.settle(3);
  assert.equal((await lab.service("svc_2")).state, "active");
  assert.deepEqual([team.closesAt, team.suspendedAt], [null, null]);
  assert.ok(
    lab.deplo.apps.get(first.app_id!)!.closesAt,
    "the other App still goes",
  );

  team.suspendedAt = new Date().toISOString();
  await lab.seed({ services: [anOrder({ id: "svc_3", order_id: "1044" })] });
  await go(lab, "svc_3");
  await lab.settle(3);
  const third = await lab.service("svc_3");
  assert.equal(third.state, "failed");
  assert.match(third.error_message!, /Reactivate the team/);
  assert.ok(team.suspendedAt);
});

test("a run that dies at the end does not send the activation email again, which would break the first link", async () => {
  for (const callback_url of [null, "https://billing.example.com/cb"])
    await everyDeath(
      async () => {
        const lab = await ordered({ ...MANAGED, ip_kind: "shared" })();
        await lab.seed({
          integrations: [
            {
              id: "int_1",
              name: "WHMCS",
              type: "whmcs",
              key_prefix: "dhk_1",
              key_hash: "hash",
              callback_secret: "secret",
              callback_url,
            },
          ],
        });
        return lab;
      },
      go,
      async (lab, where) => {
        assert.equal((await lab.service()).state, "active", where);
        // Dead before the row says it left, nobody knows: a second one is better than none.
        const most = lab.died === "users.activation_link" ? 2 : 1;
        const sent = lab.deplo.activationEmails.length;
        assert.ok(sent >= 1 && sent <= most, `${sent} emails, ${where}`);
      },
    );
});

test("a new order leaves stopped a team staff stopped, though its Apps were stopped already", async () => {
  const lab = await ordered({})();
  await lab.settle();
  const { app_id, team_id } = await lab.service();
  await lab.run(async () => {
    await call("apps.suspend", { appId: app_id! });
    await call("teams.suspend", { teamId: team_id! });
  });
  await lab.seed({ services: [anOrder({ id: "svc_2", order_id: "1043" })] });
  await go(lab, "svc_2");
  await lab.settle(3);
  const second = await lab.service("svc_2");
  assert.equal(second.state, "failed");
  assert.match(second.error_message!, /Reactivate the team/);
  assert.ok(lab.deplo.teams.get(team_id!)!.suspendedAt);
});

test("a new order reopens a team that is closing, whatever happens to the run", async () => {
  await everyDeath(
    async () => {
      const lab = await ordered({})();
      await lab.settle();
      const { app_id } = await lab.service();
      await lab.run(() => call("apps.close", { appId: app_id! }));
      await lab.seed({
        services: [anOrder({ id: "svc_2", order_id: "1043" })],
      });
      return lab;
    },
    (lab) => go(lab, "svc_2"),
    async (lab, where) => {
      const s = await lab.service("svc_2");
      assert.equal(s.state, "active", where);
      assert.equal(s.job_json, null, where);
      const team = lab.deplo.teams.get(s.team_id!)!;
      assert.deepEqual([team.closesAt, team.suspendedAt], [null, null], where);
    },
  );
});

test("a team that closes while an order waits for its server opens again", async () => {
  const lab = await ordered({})();
  await lab.settle();
  const { app_id, team_id } = await lab.service();
  await lab.seed({ services: [anOrder({ id: "svc_2", order_id: "1043" })] });
  lab.deplo.servers[0].online = false;
  await go(lab, "svc_2");
  assert.equal((await lab.service("svc_2")).step, "app");
  await lab.run(() => call("apps.close", { appId: app_id! }));
  lab.deplo.servers[0].online = true;
  await lab.settle();
  const second = await lab.service("svc_2");
  assert.equal(second.state, "active", second.error_message!);
  assert.equal(second.team_id, team_id);
  assert.equal(lab.deplo.teams.get(team_id!)!.suspendedAt, null);
});

test("a customer whose team and account went with the last App starts again", async () => {
  const lab = await ordered({})();
  await lab.settle();
  const { team_id, app_id } = await lab.service();
  lab.deplo.deleteApp(app_id!);
  assert.equal(lab.deplo.users.size, 0);
  await lab.seed({ services: [anOrder({ id: "svc_2", order_id: "1043" })] });
  await go(lab, "svc_2");
  await lab.settle(3);
  const s = await lab.service("svc_2");
  assert.equal(s.state, "active");
  assert.notEqual(s.team_id, team_id);
  assert.equal(lab.deplo.users.size, 1);
});

test("one minute works on many services, under the calls of a run", async () => {
  const lab = new Lab();
  lab.deplo.servers[0].size = { cpuMillis: 1e6, memoryMb: 1e6, diskGb: 1e5 };
  const n = 12;
  for (let i = 0; i < n; i++)
    await lab.order(
      anOrder({ id: `svc_${i}`, order_id: `${i}`, customer_id: `cus_${i}` }),
      aNewCustomer({
        id: `cus_${i}`,
        billing_id: `${i}`,
        email: `${i}@example.com`,
      }),
    );
  await lab.settle(30);
  for (let i = 0; i < n; i++)
    assert.equal((await lab.service(`svc_${i}`)).state, "active");
  assert.equal(lab.deplo.apps.size, n);
});

test("a Managed with many addresses never spends the calls of a run", async () => {
  const lab = await ordered({ ...MANAGED, ip_count: 30 })();
  for (let i = 20; i < 60; i++)
    lab.deplo.pool.push({
      serverId: "srv_1",
      address: `203.0.113.${i}`,
      kind: "dedicated",
    });
  await go(lab);
  assert.ok(lab.host.calls.length < 90, `${lab.host.calls.length}`);
  await lab.settle();
  await whole(lab, "30 addresses");
});

test("one service that breaks does not stop the others", async () => {
  const lab = await ordered({ customer_id: "cus_nobody" })();
  await lab.order(
    anOrder({ id: "svc_2", order_id: "1043", customer_id: "cus_2" }),
    aNewCustomer({ id: "cus_2", billing_id: "56", email: "anna@example.com" }),
  );
  for (let i = 0; i < 4; i++) {
    lab.tick();
    await lab.run(() => runAdvance(time()));
  }
  assert.equal((await lab.service("svc_2")).state, "active");
});

test("storage that fails decides nothing", async () => {
  const lab = await ordered({})();
  await go(lab);
  lab.host.breakStorage("The database is away.");
  lab.tick();
  await lab.host.schedule("advance");
  lab.host.breakStorage(null);
  assert.equal((await lab.service()).job, "create");
  await lab.settle();
  await whole(lab, "after the fault");
});

test("the team's name fits in Deplo", () => {
  assert.equal(teamName("Mario Rossi", "app"), "Mario Rossi apps");
  assert.equal(teamName("Mario Rossi", "managed"), "Mario Rossi");
  const long = teamName("🎮".repeat(60), "app");
  assert.ok(
    long.length <= 100 && long.endsWith(" apps") && long.isWellFormed(),
  );
});
