import assert from "node:assert/strict";
import { test } from "node:test";
import { all, insert, one, update, writeKv } from "../src/shared/store";
import type { IntegrationRow, Result, State } from "../src/shared/types";
import type { Overview } from "../src/staff/overview";
import {
  aCustomer,
  aProduct,
  aService,
  type HostingHost,
  hosting,
} from "./host";
import { openPage } from "./page";

const read = async (host: HostingHost) => {
  const r = await host.call<Result<Overview>>("overview.read");
  assert.ok(r.ok, r.ok ? "" : r.error.message);
  return r.value;
};
const problems = async (host: HostingHost) =>
  Object.fromEntries((await read(host)).problems.map((p) => [p.kind, p]));
const step = async (host: HostingHost, name: string) =>
  (await read(host)).steps.find((s) => s.step === name)!;
const service = (n: number, state: State, change = {}) =>
  insert(
    "services",
    aService({ id: `svc_${n}`, order_id: String(n), state, ...change }),
  );
const integration = (change: Partial<IntegrationRow> = {}) =>
  insert("integrations", {
    id: "int_1",
    name: "Main",
    type: "whmcs",
    key_prefix: "dhk_1a2b3c4d",
    key_hash: "hash",
    callback_secret: "secret",
    ...change,
  });
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 3600_000).toISOString();

test("an empty Deplo has every step in order, nothing to worry about and no sale", async () => {
  const host = hosting();
  Object.assign(host.deplo.settings, {
    brandSet: false,
    appsZoneSet: false,
    emailSet: false,
  });
  host.deplo.pool = [];
  for (const s of host.deplo.servers) s.size = null;
  const o = await read(host);
  assert.deepEqual(
    o.steps.map((s) => s.step),
    ["brand", "zone", "ip", "email", "backup", "product", "billing"],
  );
  assert.ok(o.steps.every((s) => !s.done && !s.skipped));
  assert.deepEqual(o.counts, { active: 0, provisioning: 0, suspended: 0 });
  assert.deepEqual(o.problems, []);
  assert.equal(o.sold, false);
});

test("each step of Start selling turns done only when it works, and back when it stops", async () => {
  const host = hosting();
  const { deplo } = host;
  const flips = async (
    name: string,
    works: () => unknown,
    stops: () => unknown,
  ) => {
    await stops();
    assert.equal((await step(host, name)).done, false, `${name} before`);
    await works();
    assert.equal((await step(host, name)).done, true, `${name} works`);
    await stops();
    assert.equal((await step(host, name)).done, false, `${name} stopped`);
  };
  const set = (name: "brandSet" | "appsZoneSet" | "emailSet") =>
    [
      () => (deplo.settings[name] = true),
      () => (deplo.settings[name] = false),
    ] as const;
  await flips("brand", ...set("brandSet"));
  await flips("zone", ...set("appsZoneSet"));

  deplo.pool = [{ serverId: "srv_2", address: "198.51.100.12", kind: null }];
  await flips(
    "ip",
    () => (deplo.pool[0].kind = "dedicated"),
    () => (deplo.pool[0].kind = null),
  );

  deplo.settings.emailSet = true;
  assert.equal((await step(host, "email")).missing, "test");
  await host.inside(() => writeKv("email.tested_at", daysAgo(1)));
  await flips("email", ...set("emailSet"));
  assert.equal((await step(host, "email")).missing, "mail");

  const { size } = deplo.servers[0];
  const servers =
    (now: typeof size, online = true) =>
    () => {
      for (const s of deplo.servers) Object.assign(s, { size: now, online });
    };
  await flips("backup", servers(size), servers(null));
  await flips("backup", servers(size), servers(size, false));
  await flips("backup", servers(size), servers({ ...size!, diskGb: 0 }));
  servers(size)();

  assert.equal((await step(host, "product")).missing, "product");
  await host.inside(() => insert("products", aProduct({ active: false })));
  assert.equal((await step(host, "product")).missing, "active");
  const sell = (active: boolean) => () =>
    host.inside(() => update("products", { id: "n8n-small" }, { active }));
  await flips("product", sell(true), sell(false));

  assert.equal((await step(host, "billing")).missing, "integration");
  await host.inside(() => integration());
  assert.equal((await step(host, "billing")).missing, "call");
  const billing = (change: Partial<IntegrationRow>) => () =>
    host.inside(() => update("integrations", { id: "int_1" }, change));
  await flips(
    "billing",
    billing({ last_seen_at: daysAgo(0) }),
    billing({ last_seen_at: null }),
  );
  await flips(
    "billing",
    billing({ last_seen_at: daysAgo(0), disabled_at: null }),
    billing({ disabled_at: daysAgo(0) }),
  );
});

test("a step is skipped and brought back; one that does not exist is refused", async () => {
  const host = hosting();
  host.deplo.settings.brandSet = false;
  const skip = (name: unknown, skipped: unknown) =>
    host.call<Result<null>>("overview.skip", { step: name, skipped });
  assert.ok((await skip("brand", true)).ok);
  assert.ok((await skip("brand", true)).ok);
  assert.ok((await skip("zone", true)).ok);
  assert.deepEqual(await step(host, "brand"), {
    step: "brand",
    done: false,
    skipped: true,
  });
  assert.ok((await skip("brand", false)).ok);
  assert.equal((await step(host, "brand")).skipped, false);
  assert.equal((await step(host, "zone")).skipped, true);
  for (const bad of [await skip("nothing", true), await skip("brand", "yes")])
    assert.ok(!bad.ok && bad.error.code === "invalid_request");
});

test("services are counted by state, past one page too", async () => {
  const host = hosting();
  await host.inside(async () => {
    for (let i = 0; i < 90; i++) await service(i, "active");
  });
  for (let run = 1; run < 12; run++)
    await host.inside(async () => {
      for (let i = 0; i < 90; i++) await service(run * 100 + i, "active");
    });
  await host.inside(async () => {
    await service(9001, "provisioning");
    await service(9002, "suspended");
    await service(9003, "suspended");
    await service(9004, "closing");
    await service(9005, "failed");
  });
  const o = await read(host);
  assert.deepEqual(o.counts, {
    active: 1080,
    provisioning: 1,
    suspended: 2,
  });
  assert.equal(o.sold, true);
  assert.equal((await problems(host)).creations_failed.count, 1);
});

test("a server that is off, and one with less than a tenth left, are named", async () => {
  const host = hosting();
  const { deplo } = host;
  deplo.servers[1].online = false;
  assert.deepEqual((await problems(host)).servers_offline, {
    kind: "servers_offline",
    count: 1,
    page: "/servers",
    names: ["server-2"],
  });
  const capacity = (memoryMb: number, diskGb: number) => {
    host.answers["servers.capacity"] = [
      {
        serverId: "srv_1",
        name: "server-1",
        room: { cpuMillis: -500, memoryMb, diskGb },
        sharedUserIds: false,
        accepted: false,
        online: true,
      },
      {
        serverId: "srv_2",
        name: "server-2",
        room: null,
        sharedUserIds: null,
        accepted: false,
        online: true,
      },
    ];
  };
  await host.inside(async () => {
    await service(1, "active", { memory_mb: 9000, disk_gb: 90 });
    await service(2, "failed", { memory_mb: 90_000, disk_gb: 900 });
  });
  capacity(1000, 10);
  assert.equal((await problems(host)).servers_full, undefined);
  capacity(999, 10);
  assert.deepEqual((await problems(host)).servers_full.names, ["server-1"]);
  capacity(1000, -1);
  assert.deepEqual((await problems(host)).servers_full.names, ["server-1"]);
});

test("notices the billing did not take show for a week", async () => {
  const host = hosting();
  const callback = (id: string, state: "failed" | "queued", age: number) =>
    insert("callbacks", {
      id,
      integration_id: "int_1",
      service_id: "svc_1",
      type: "service.ready",
      body: "",
      state,
      created_at: daysAgo(age),
      expires_at: daysAgo(age - 1),
    });
  await host.inside(async () => {
    await callback("a", "failed", 2);
    await callback("b", "failed", 9);
    await callback("c", "queued", 0);
  });
  const { callbacks_failed } = await problems(host);
  assert.equal(callbacks_failed.count, 1);
  assert.equal(callbacks_failed.page, "/integrations");
});

test("a customer whose service is ready and who never got the link is counted", async () => {
  const host = hosting();
  await host.inside(async () => {
    const customer = (n: number, change = {}) =>
      insert(
        "customers",
        aCustomer({ id: `cus_${n}`, billing_id: String(n), ...change }),
      );
    await customer(1);
    await customer(2, { activated: true });
    await customer(3, { activation_expires_at: daysAgo(-5) });
    await customer(4);
    for (const n of [1, 2, 3])
      await service(n, "active", { customer_id: `cus_${n}` });
    await service(4, "provisioning", { customer_id: "cus_4" });
  });
  const { emails_failed } = await problems(host);
  assert.equal(emails_failed.count, 1);
  assert.equal(emails_failed.page, "/customers");
});

test("a service that went away without a closing date is said for a week", async () => {
  const host = hosting();
  await host.inside(async () => {
    await service(1, "deleted", { deleted_at: daysAgo(1) });
    await service(2, "deleted", {
      deleted_at: daysAgo(1),
      delete_after: daysAgo(1),
    });
    await service(3, "deleted", { deleted_at: daysAgo(8) });
    await service(4, "deleted", { deleted_at: daysAgo(1), ready_at: null });
  });
  assert.equal((await problems(host)).services_gone.count, 1);
});

test("the Apps that left the customer's team are counted", async () => {
  const host = hosting();
  await host.inside(async () => {
    await service(1, "active", { error_code: "app_in_another_team" });
    await service(2, "deleted", { error_code: "app_in_another_team" });
    await service(3, "active");
  });
  assert.equal((await problems(host)).services_elsewhere.count, 1);
});

test("servers that do not answer leave the rest of the page standing", async () => {
  const host = hosting({
    "servers.capacity": () => {
      throw new Error("down");
    },
  });
  await host.inside(() => service(1, "active"));
  const o = await read(host);
  assert.equal(o.counts.active, 1);
  assert.equal(o.steps.find((s) => s.step === "backup")!.done, false);
});

test("the page knows what the person may do", async () => {
  const host = hosting();
  const r = await host.call<Result<Overview>>(
    "overview.read",
    {},
    { permissions: ["ext.hosting.view_overview"] },
  );
  assert.ok(r.ok);
  assert.deepEqual(r.value.can, ["view_overview"]);
});

test("with many servers the reads of a run stay few", async () => {
  const host = hosting();
  host.deplo.pool = [];
  host.deplo.servers = Array.from({ length: 150 }, (_, i) => ({
    ...host.deplo.servers[0],
    serverId: `srv_${i}`,
  }));
  await host.inside(() => integration());
  await read(host);
  assert.ok(host.calls.length < 60, String(host.calls.length));
  assert.ok(await host.inside(() => one("integrations", { id: "int_1" })));
});

test("a full storage is said, and the overview still opens", async () => {
  const host = hosting();
  await host.inside(() => service(1, "active"));
  assert.equal((await problems(host)).storage_full, undefined);
  host.full = true;
  assert.equal((await problems(host)).storage_full.count, 1);
  host.full = false;
  assert.deepEqual((await read(host)).problems, []);
  assert.equal(
    (await host.inside(() => one("services", { id: "svc_1" })))!.state,
    "active",
  );
});

test("a problem opens the services it counts, not all of them", async (t) => {
  const host = hosting();
  await host.inside(() => service(1, "failed"));
  const page = await openPage(t, host, "overview", {
    who: {
      permissions: ["ext.hosting.view_overview", "ext.hosting.view_services"],
    },
  });
  await page.press("Open Services");
  assert.deepEqual(page.went, ["/extensions/hosting/services?state=failed"]);
});

test("preparing the first product never writes over one a colleague made meanwhile", async (t) => {
  const host = hosting();
  const page = await openPage(t, host, "overview");
  await host.inside(() =>
    insert("products", aProduct({ name: "Ours", disk_gb: 80 })),
  );
  const dot = page.body
    .all(".dot")
    .find((d) => (d as { ariaLabel?: string }).ariaLabel === "First product");
  dot!.click();
  await page.settle();
  await page.press("Prepare a product");
  const [row] = await host.inside(() => all("products"));
  assert.deepEqual([row.name, row.disk_gb], ["Ours", 80]);
  assert.deepEqual(page.went, ["/products"]);
});
