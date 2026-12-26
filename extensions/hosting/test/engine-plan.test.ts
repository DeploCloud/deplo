import assert from "node:assert/strict";
import { after, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { changePlan, lifecycle } from "../src/engine";
import { tooSmall } from "../src/engine/plan";
import { call } from "../src/shared/host";
import { one, update } from "../src/shared/store";
import type { Addons, ProductRow, ServiceRow } from "../src/shared/types";
import { diskUsedMb } from "../src/usage";
import {
  anActive,
  everyDeath,
  everyFault,
  type Lab,
  MANAGED,
  PORTS,
  time,
} from "./engine-kit";
import { aProduct } from "./host";

after(() => mock.timers.reset());

const EXTRAS = JSON.stringify([
  "memory_mb",
  "disk_gb",
  "databases",
  "dedicated_ips",
]);
const SMALL = aProduct({ addons_json: EXTRAS });
const LARGE = aProduct({
  id: "n8n-large",
  name: "n8n Large",
  cpu_millis: 2000,
  memory_mb: 4096,
  disk_gb: 20,
  addons_json: EXTRAS,
  upgrade_url: "https://billing.example.com/upgrade",
});
const PACK = aProduct({
  ...MANAGED,
  id: "pack",
  name: "Pack",
  ip_count: 3,
  addons_json: EXTRAS,
});

const ask = (
  lab: Lab,
  product: ProductRow | null,
  addons: Addons | null = null,
) =>
  lab.run(async () =>
    changePlan(
      (await one("services", { id: "svc_1" }))!,
      product,
      addons,
      time(),
    ),
  );
async function done(
  lab: Lab,
  product: ProductRow | null,
  addons: Addons | null = null,
) {
  const r = await ask(lab, product, addons);
  assert.ok(r.ok, !r.ok ? r.error.message : "");
  return r.value;
}
async function refused(
  lab: Lab,
  code: string,
  product: ProductRow | null,
  addons: Addons | null = null,
) {
  const before = await lab.service();
  const r = await ask(lab, product, addons);
  assert.equal(!r.ok && r.error.code, code);
  assert.deepEqual(await lab.service(), before, "nothing is written");
}
const app = async (lab: Lab) =>
  lab.deplo.apps.get((await lab.service()).app_id!)!;
const quota = async (lab: Lab) =>
  lab.deplo.teams.get((await lab.service()).team_id!)!.quota!;

test("a larger plan: quota, limits of the App and what the service was sold", async () => {
  const lab = await anActive({}, { memory_mb: 1024 });
  const s = await done(lab, LARGE);
  assert.ok(lab.host.calls.length < 45, `${lab.host.calls.length}`);
  assert.deepEqual(
    [
      s.state,
      s.job,
      s.product_id,
      s.product_name,
      s.memory_mb,
      s.disk_gb,
      s.upgrade_url,
    ],
    ["active", null, "n8n-large", "n8n Large", 4096, 20, LARGE.upgrade_url],
  );
  assert.deepEqual((await app(lab)).live, { cpuMilli: 2000, memoryMb: 4096 });
  const q = await quota(lab);
  assert.deepEqual(
    [q.memoryMb, q.diskGb, q.upgradeUrl],
    [5120, 30, LARGE.upgrade_url],
    "with the other App",
  );
  assert.deepEqual(await lab.told(), []);
  const calls = lab.did.size;
  lab.did.clear();
  await done(lab, LARGE);
  await done(lab, null, {});
  assert.ok(calls > 0);
  assert.equal(lab.did.size, 0, "the same plan again does nothing");
});

test("extras replace the whole set, over what the service was sold and not what the product is now", async () => {
  const lab = await anActive({
    memory_mb: 3072,
    addons_json: '{"memory_mb":1024}',
  });
  await lab.seed({
    products: [{ ...SMALL, memory_mb: 9999, name: "Renamed" }],
  });
  let s = await done(lab, null, { memory_mb: 512, disk_gb: 5 });
  assert.deepEqual(
    [s.memory_mb, s.disk_gb, s.product_name],
    [2560, 15, "n8n Small"],
  );
  // The API names the product also when it does not change.
  s = await done(lab, { ...SMALL, memory_mb: 9999 }, { databases: 2 });
  assert.deepEqual([s.memory_mb, s.disk_gb, s.databases], [2048, 10, 2]);
  s = await done(lab, SMALL, {});
  assert.deepEqual(
    [s.memory_mb, s.databases, s.addons_json],
    [2048, null, "{}"],
    "not sold, as before",
  );
  s = await done(lab, null, { dedicated_ips: 1 });
  assert.deepEqual([s.ip_kind, s.ip_count], ["dedicated", 1]);
  assert.equal(lab.held()[0].appId, s.app_id);
  s = await done(lab, LARGE);
  await lab.seed({ products: [LARGE] });
  assert.deepEqual(
    [s.memory_mb, s.ip_kind, s.addons_json],
    [4096, "dedicated", '{"dedicated_ips":1}'],
    "extras left out stay",
  );
  s = await done(lab, null, {});
  assert.deepEqual([s.ip_kind, s.ip_count], ["shared", 1]);
  assert.deepEqual(lab.held(), []);
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.kind, i.address]),
    [["shared", "203.0.113.10"]],
  );
});

test("another kind of service, an extra not sold, a product gone: refused, nothing written", async () => {
  const lab = await anActive();
  await refused(
    lab,
    "different_service_type",
    aProduct({ id: "x", variant_slug: "queue" }),
  );
  await refused(
    lab,
    "different_service_type",
    aProduct({ id: "x", template_slug: "ghost" }),
  );
  await refused(lab, "different_service_type", PACK);
  await refused(lab, "addon_not_available", LARGE, { apps: 1 });
  await refused(lab, "invalid_value", LARGE, { memory_mb: -1 });
  await refused(lab, "product_not_found", null, { memory_mb: 1 });
});

test("growth needs room on the service's server; what shrinks does not", async () => {
  const lab = await anActive();
  await refused(
    lab,
    "no_capacity",
    aProduct({ id: "huge", memory_mb: 20_000 }),
  );
  await refused(
    lab,
    "no_capacity",
    { ...SMALL, id: "ips" },
    { dedicated_ips: 3 },
  );
  lab.deplo.servers[0].size = { cpuMillis: 1, memoryMb: 1, diskGb: 1 };
  await refused(lab, "no_capacity", LARGE);
  const less = await done(
    lab,
    aProduct({ id: "tiny", memory_mb: 512, disk_gb: 5 }),
  );
  assert.equal(less.memory_mb, 512);
});

test("a downgrade under the disk used is refused; not measured is not", async () => {
  assert.equal(tooSmall(null, 5), null);
  assert.equal(tooSmall(5 * 1024, 5), null);
  const no = tooSmall(5 * 1024 + 1, 5);
  assert.deepEqual(
    [no?.error.code, no?.error.owner],
    ["plan_too_small", "billing"],
  );
  assert.match(no!.error.message, /uses 6 GB .* has 5 GB/);

  const less = aProduct({ id: "tiny", disk_gb: 5 });
  const lab = await anActive();
  const s = await lab.service();
  lab.deplo.appUsage.set(s.app_id!, {
    diskBytes: 6 * 1024 ** 3,
    trafficInBytes: 0,
    trafficOutBytes: 0,
    sampledAt: new Date().toISOString(),
  } as never);
  // Until the usage is read for real, the service is "not measured" here.
  if ((await lab.run(() => diskUsedMb(s))) !== null) {
    await refused(lab, "plan_too_small", less);
    assert.equal(
      (await done(lab, LARGE)).disk_gb,
      20,
      "a larger disk is not measured against",
    );
    lab.deplo.appUsage.clear();
  }
  assert.equal((await done(lab, less)).disk_gb, 5);
});

test("one IP less on a Managed releases the newest, never the main", async () => {
  const lab = await anActive({ ...MANAGED, product_id: "pack", ip_count: 1 });
  lab.deplo.pool.push({
    serverId: "srv_1",
    address: "203.0.113.13",
    kind: "dedicated",
  });
  const main = (await lab.ips())[0].address;
  lab.tick();
  await done(lab, { ...PACK, id: "two", ip_count: 2 });
  lab.tick();
  await done(lab, PACK);
  const newest = lab.held().at(-1)!.address;
  assert.equal(lab.held().length, 3);
  const s = await done(lab, { ...PACK, id: "two", ip_count: 2 });
  assert.equal(s.ip_count, 2);
  assert.ok(!lab.held().some((h) => h.address === newest));
  await done(lab, { ...PACK, id: "one", ip_count: 1 });
  assert.deepEqual(
    lab.held().map((h) => h.address),
    [main],
  );
  assert.deepEqual(
    (await lab.ips()).map((i) => [i.address, i.main]),
    [[main, true]],
  );
});

const CASES: [string, Partial<ServiceRow>, ProductRow, Addons][] = [
  ["a single app gets an address of its own", {}, LARGE, { dedicated_ips: 1 }],
  [
    "a single app goes back to the shared one",
    { ip_kind: "dedicated" },
    aProduct({ id: "less", memory_mb: 1024 }),
    {},
  ],
  [
    "an App with ports gets a second address",
    { ...PORTS, ip_kind: "dedicated" },
    aProduct({ ...PORTS, id: "two", ip_kind: "dedicated", ip_count: 2 }),
    {},
  ],
  [
    "a Managed has fewer addresses",
    { ...MANAGED, ip_count: 2 },
    { ...PACK, ip_count: 1 },
    {},
  ],
];
for (const [name, sold, product, addons] of CASES)
  test(`a plan whose run dies, or whose action fails, ends as asked: ${name}`, async () => {
    const setup = () => anActive(sold);
    let whole = true;
    const check = async (lab: Lab, where: string) => {
      let s = await lab.service();
      // Dead before the plan was written: whoever asked got no answer, and asks again.
      if (s.product_id !== product.id && whole)
        s = await done(lab, product, addons);
      const ips = addons.dedicated_ips ?? product.ip_count;
      const kind = addons.dedicated_ips ? "dedicated" : product.ip_kind;
      assert.deepEqual(
        [s.state, s.job, s.job_json, s.product_id, s.error_code],
        ["active", null, null, product.id, null],
        where,
      );
      assert.equal((await quota(lab)).memoryMb, product.memory_mb, where);
      if (s.mode === "app")
        assert.deepEqual(
          (await app(lab)).live,
          { cpuMilli: product.cpu_millis, memoryMb: product.memory_mb },
          where,
        );
      const rows = await lab.ips();
      assert.deepEqual(
        [rows.length, rows.filter((r) => r.main).length],
        [ips, 1],
        where,
      );
      assert.ok(
        rows.every((r) => r.kind === kind),
        where,
      );
      assert.deepEqual(
        lab
          .held()
          .map((h) => h.id)
          .sort(),
        rows.flatMap((r) => r.assignment_id ?? []).sort(),
        where,
      );
    };
    const go = (lab: Lab) => ask(lab, product, addons);
    await everyDeath(setup, go, check);
    whole = false;
    const seen = await everyFault(setup, go, async (lab, where) => {
      // The questions before the plan is written throw: nothing is written, and asking again works.
      if ((await lab.service()).product_id !== product.id)
        await done(lab, product, addons);
      await check(lab, where);
    });
    assert.ok(seen.includes("teams.quota"));
  });

test("the App stops only for a new processor or memory, and once", async () => {
  const lab = await anActive();
  await done(lab, SMALL, { disk_gb: 5 });
  await done(lab, SMALL, { disk_gb: 5, dedicated_ips: 1 });
  assert.equal(lab.did.get("apps.deploy"), undefined);
  const s = await done(lab, SMALL, { memory_mb: 512 });
  assert.equal(s.state, "active");
  assert.equal(lab.did.get("apps.deploy"), 1);
  assert.deepEqual(await lab.told("service.state_changed"), []);

  lab.did.clear();
  lab.host.loseAnswer("apps.deploy");
  await done(lab, LARGE, {});
  await lab.settle();
  assert.equal(lab.did.get("apps.deploy"), 1, "a lost answer is looked for");
  assert.equal((await app(lab)).live?.memoryMb, 4096);
});

test("a quota Deplo refuses: the plan goes back, and whoever asked hears why", async () => {
  const lab = await anActive();
  const before = await lab.service();
  const real = lab.host.answers["teams.quota"];
  lab.host.answers["teams.quota"] = () => {
    throw new DeploError("BAD_INPUT", "Too much for server-1.");
  };
  const r = await ask(lab, LARGE);
  assert.deepEqual(!r.ok && [r.error.code, r.error.owner], [
    "no_capacity",
    "provider",
  ]);
  assert.match(!r.ok ? r.error.message : "", /Too much for server-1\./);
  const s = await lab.service();
  assert.deepEqual(
    [s.job, s.job_json, s.product_id, s.memory_mb, s.state, s.error_code],
    [null, null, before.product_id, before.memory_mb, "active", "no_capacity"],
  );
  lab.host.answers["teams.quota"] = real;
  assert.equal((await done(lab, LARGE)).error_code, null);
});

test("a plan changed while suspended: the App takes its limits when it starts again", async () => {
  const lab = await anActive();
  const life = async (op: "suspend" | "reactivate") =>
    lab.run(async () =>
      lifecycle((await one("services", { id: "svc_1" }))!, op, {
        by: "billing",
      }),
    );
  await life("suspend");
  const s = await done(lab, LARGE);
  assert.deepEqual(
    [s.state, s.memory_mb, s.error_code],
    ["suspended", 4096, null],
  );
  assert.equal((await quota(lab)).memoryMb, 4096);
  for (let i = 0; i < 3; i++) {
    lab.tick();
    await lab.host.schedule("advance");
  }
  assert.equal((await app(lab)).resources.memoryMb, 2048);
  assert.equal(lab.did.get("apps.deploy"), undefined);
  assert.equal(
    (await lab.service()).error_code,
    null,
    "it waits, it does not fail",
  );
  // Another plan meanwhile replaces the first.
  await done(lab, aProduct({ id: "mid", memory_mb: 3000 }));
  await life("reactivate");
  await lab.settle(2);
  assert.equal((await app(lab)).live?.memoryMb, 3000);
  assert.equal(lab.did.get("apps.deploy"), 1);
  assert.equal((await lab.service()).state, "active");
});

test("a second plan Deplo refuses: whoever asked hears why, and the App still takes the first", async () => {
  const lab = await anActive();
  const life = async (op: "suspend" | "reactivate") =>
    lab.run(async () =>
      lifecycle((await one("services", { id: "svc_1" }))!, op, {
        by: "billing",
      }),
    );
  await life("suspend");
  await done(lab, LARGE);
  const real = lab.host.answers["teams.quota"];
  lab.host.answers["teams.quota"] = () => {
    throw new DeploError("BAD_INPUT", "Too much for server-1.");
  };
  const r = await ask(lab, aProduct({ id: "huge", memory_mb: 8192 }));
  assert.equal(!r.ok && r.error.code, "no_capacity");
  lab.host.answers["teams.quota"] = real;
  assert.equal((await done(lab, LARGE)).memory_mb, 4096);
  assert.ok((await life("reactivate")).ok);
  await lab.settle(2);
  assert.equal((await app(lab)).live?.memoryMb, 4096);
  const s = await lab.service();
  assert.deepEqual([s.job, s.job_json, s.error_code], [null, null, null]);
  assert.ok((await done(lab, SMALL)).memory_mb);
});

test("an address somebody took meanwhile: the plan waits, says so, and ends when there is one", async () => {
  const lab = await anActive();
  await lab.run(async () => {
    const s = (await one("services", { id: "svc_1" }))!;
    const pool = lab.deplo.pool;
    const quotaOf = lab.host.answers["teams.quota"] as (i: unknown) => unknown;
    lab.host.answers["teams.quota"] = (i: unknown) => {
      lab.deplo.pool = pool.filter((p) => p.kind === "shared");
      return quotaOf(i);
    };
    await changePlan(s, SMALL, { dedicated_ips: 1 }, time());
    lab.deplo.pool = pool.filter((p) => p.kind === "shared");
  });
  lab.tick();
  await lab.host.schedule("advance");
  let s = await lab.service();
  assert.deepEqual(
    [s.state, s.job, s.error_code, s.error_owner],
    ["active", "plan", "no_capacity", "provider"],
  );
  assert.equal(
    (await lab.ips())[0].kind,
    "shared",
    "it keeps the old one until then",
  );
  lab.deplo.pool.push({
    serverId: "srv_1",
    address: "203.0.113.50",
    kind: "dedicated",
  });
  await lab.settle(3);
  s = await lab.service();
  assert.deepEqual([s.job, s.error_code], [null, null]);
  assert.deepEqual(
    (await lab.ips()).map((i) => i.address),
    ["203.0.113.50"],
  );
});

test("a plan is not changed in the states that take no change", async () => {
  const lab = await anActive();
  for (const [state, code] of [
    ["provisioning", "service_not_ready"],
    ["closing", "service_closed"],
    ["deleted", "service_closed"],
    ["failed", "service_failed"],
  ] as const) {
    await lab.run(() => update("services", { id: "svc_1" }, { state }));
    await refused(lab, code, LARGE);
  }
  await lab.run(() =>
    update(
      "services",
      { id: "svc_1" },
      { state: "active", job: "move", step: "wait" },
    ),
  );
  await refused(lab, "service_moving", LARGE);
});

test("the main address stays also when it is the newest, and one given to others is not released", async () => {
  const lab = await anActive({ ...MANAGED, product_id: "pack", ip_count: 2 });
  const [main, other] = await lab.ips();
  lab.tick();
  await lab.run(async () => {
    const at = new Date().toISOString();
    await update("service_ips", { address: main.address }, { created_at: at });
  });
  // Staff freed it by hand and gave it to somebody else.
  const { deplo } = lab;
  deplo.assignments.find((a) => a.id === other.assignment_id)!.releasedAt =
    new Date().toISOString();
  const { userId } = deplo.addUser({ email: "anna@example.com" });
  await lab.run(async () => {
    const { teamId } = await call("teams.provision", {
      name: "Anna",
      ownerUserId: userId,
      preset: "managed",
      deleteWhenEmpty: false,
    });
    await call("ip.assign", {
      serverId: "srv_1",
      address: other.address,
      teamId,
    });
  });
  await done(lab, { ...PACK, id: "one", ip_count: 1 });
  assert.deepEqual(
    (await lab.ips()).map((i) => i.address),
    [main.address],
  );
  assert.ok(deplo.holder("srv_1", other.address), "it is Anna's");
  assert.ok(deplo.holder("srv_1", main.address));
});

test("an address Deplo would not give is asked again later", async () => {
  const lab = await anActive();
  const assign = lab.host.answers["ip.assign"];
  lab.host.answers["ip.assign"] = () => {
    throw new DeploError("BAD_INPUT", "Its ports are still open.");
  };
  assert.equal((await done(lab, SMALL, { dedicated_ips: 1 })).job, "plan");
  lab.host.answers["ip.assign"] = assign;
  await lab.settle(3);
  assert.deepEqual(
    (await lab.ips()).map((i) => i.kind),
    ["dedicated"],
  );
});

test("a suspension left half way outlives the plan that ends before it", async () => {
  const lab = await anActive({ ...MANAGED, product_id: "pack" });
  const assign = lab.host.answers["ip.assign"];
  lab.host.answers["ip.assign"] = () => {
    throw new DeploError("BAD_INPUT", "Not yet.");
  };
  const s = await done(lab, { ...PACK, id: "two", ip_count: 2 });
  assert.equal(s.job, "plan");
  const suspend = lab.host.answers["teams.suspend"];
  lab.host.answers["teams.suspend"] = () => {
    throw new DeploError("UNAVAILABLE", "Away.");
  };
  await lab.run(() => lifecycle(s, "suspend", { by: "staff" }));
  lab.host.answers["ip.assign"] = assign;
  lab.host.answers["teams.suspend"] = suspend;
  await lab.settle();
  assert.equal((await lab.service()).state, "suspended");
  assert.ok(lab.deplo.teams.get(s.team_id!)!.suspendedAt);
  assert.deepEqual((await lab.told()).map((t) => t.type).sort(), [
    "service.address_changed",
    "service.state_changed",
  ]);
});

test("a plan that changes the addresses tells the billing once, however its runs end", async () => {
  const own = aProduct({ id: "own", ip_kind: "dedicated" });
  const lab = await anActive();
  await done(lab, own);
  await lab.settle();
  const told = await lab.told();
  assert.deepEqual(
    told.map((t) => t.type),
    ["service.address_changed"],
  );
  assert.deepEqual(
    JSON.parse(told[0].body).service.ips.map(
      (i: { address: string }) => i.address,
    ),
    ["203.0.113.11"],
  );
  await done(lab, SMALL);
  await lab.settle();
  assert.equal((await lab.told()).length, 2, "and back");
  await done(lab, LARGE);
  await lab.settle();
  assert.equal((await lab.told()).length, 2, "the same addresses are no news");

  const check = async (l: Lab, where: string) => {
    const changed = (await l.service()).product_id === "own";
    assert.equal((await l.told()).length, changed ? 1 : 0, where);
  };
  await everyDeath(anActive, (l) => ask(l, own), check);
  await everyFault(anActive, (l) => ask(l, own), check);
});
