import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mock, test } from "node:test";
import { instanceInputs } from "@deplocloud/sdk/manifest";
import { DeploError } from "@deplocloud/sdk/test";
import { one } from "../src/shared/store";
import {
  LIMIT_NAMES,
  type ProductRow,
  rangeOf,
  type Result,
} from "../src/shared/types";
import type { ProductInput } from "../src/staff/products";
import { anActive } from "./engine-kit";
import { aProduct, hosting, type HostingHost, ROOT, utc } from "./host";
import { openPage } from "./page";
import { refused, seed, staffActions, value } from "./sold";

const { active: _a, created_at: _c, updated_at: _u, ...WHOLE } = aProduct();
const save = (
  host: HostingHost,
  change: Record<string, unknown> = {},
  create?: boolean,
) =>
  host.call<Result<ProductRow>>("products.save", {
    product: { ...WHOLE, ...change } as ProductInput,
    ...(create === undefined ? {} : { create }),
  });

test("a product that does not hold is refused field by field", async () => {
  const host = hosting();
  const cases: [Record<string, unknown>, string][] = [
    [{ id: "" }, "id"],
    [{ id: "N8N small" }, "id"],
    [{ id: "-n8n" }, "id"],
    [{ id: "a".repeat(65) }, "id"],
    [{ id: "n8n\n" }, "id"],
    [{ name: "  " }, "name"],
    [{ name: "a".repeat(101) }, "name"],
    [{ mode: "vps" }, "mode"],
    [{ template_slug: null }, "template_slug"],
    [{ template_slug: "gone" }, "template_slug"],
    [{ variant_slug: null }, "variant_slug"],
    [{ variant_slug: "gone" }, "variant_slug"],
    [{ memory_mb: 0 }, "memory_mb"],
    [{ memory_mb: 63 }, "memory_mb"],
    [{ memory_mb: 1.5 }, "memory_mb"],
    [{ memory_mb: "2048" }, "memory_mb"],
    [{ disk_gb: -1 }, "disk_gb"],
    [{ cpu_millis: 2_000_000 }, "cpu_millis"],
    [{ ip_kind: "own" }, "ip_kind"],
    [{ ip_kind: "dedicated", ip_count: 0 }, "ip_count"],
    [{ ip_kind: "dedicated", ip_count: 1.5 }, "ip_count"],
    [{ addons_json: '["gpu"]' }, "addons_json"],
    [{ addons_json: "disk_gb" }, "addons_json"],
    [{ addons_json: '"disk_gb"' }, "addons_json"],
    [{ upgrade_url: "http://example.com" }, "upgrade_url"],
    [{ upgrade_url: "https://" }, "upgrade_url"],
    [{ upgrade_url: "https://a b.com" }, "upgrade_url"],
    [{ upgrade_url: "https://user@example.com" }, "upgrade_url"],
    [{ upgrade_url: "javascript:alert(1)" }, "upgrade_url"],
  ];
  for (const [change, field] of cases)
    assert.deepEqual(
      refused(await save(host, change)),
      ["invalid_value", field],
      JSON.stringify(change),
    );
  assert.deepEqual(value(await host.call("products.list")), []);
  assert.deepEqual(await staffActions(host), []);
});

test("a link to upgrade that Deplo would refuse is refused here", async () => {
  const host = hosting();
  const deploTakes = (upgradeUrl: string) =>
    instanceInputs["teams.quota"].safeParse({
      teamId: "team_1",
      quota: { upgradeUrl },
    }).success;
  for (const url of [
    "https://example.com:99999",
    "https://1.2.3.999",
    "https://256.1.1.1/x",
    "https://1.2.3",
    "https://shop.example.123/",
  ]) {
    if (url !== "https://1.2.3") assert.ok(!deploTakes(url), url);
    assert.deepEqual(
      refused(await save(host, { upgrade_url: url })),
      ["invalid_value", "upgrade_url"],
      url,
    );
  }
  for (const url of [
    "https://example.com:65535/a?b=c#d",
    "https://1.2.3.4/x",
    "https://3com.example/upgrade",
    "https://Billing.example.com",
  ]) {
    assert.ok(deploTakes(url), url);
    value(await save(host, { upgrade_url: url }));
  }
});

test("the ranges of the limits are the ones Deplo accepts", () => {
  const field = {
    cpu_millis: "cpuMillis",
    memory_mb: "memoryMb",
    processes: "pids",
    disk_gb: "diskGb",
    backup_gb: "backupGb",
    bandwidth_mbit: "bandwidthMbit",
    apps: "maxApps",
    databases: "maxDatabases",
  };
  type Name = keyof typeof field;
  const team = (name: Name, n: number) =>
    instanceInputs["teams.quota"].safeParse({
      teamId: "team_1",
      quota: { [field[name]]: n },
    }).success;
  // What the panel lets one App have.
  const core = readFileSync(
    join(ROOT, "../../lib/data/apps/resources.ts"),
    "utf8",
  );
  const most = (name: string) =>
    Number(
      new RegExp(`${name} = ([\\d_]+);`).exec(core)![1].replaceAll("_", ""),
    );
  const ofApp: Partial<Record<Name, number>> = {
    cpu_millis: most("CPU_MILLI_MAX"),
    memory_mb: most("MEM_MB_MAX"),
  };
  for (const mode of ["app", "managed"] as const)
    for (const name of LIMIT_NAMES) {
      const takes = (n: number) =>
        team(name, n) && (mode === "managed" || n <= (ofApp[name] ?? Infinity));
      const [min, max] = rangeOf(mode, name);
      assert.ok(takes(min) && takes(max), `${mode} ${name}`);
      assert.ok(!takes(max + 1), `${mode} ${name} max`);
      assert.ok(min === 1 || !takes(min - 1), `${mode} ${name} min`);
    }
});

test("a single App is refused what only a package may have", async () => {
  const host = hosting();
  const large = { memory_mb: 2 * 1_048_576 };
  assert.deepEqual(refused(await save(host, large)), [
    "invalid_value",
    "memory_mb",
  ]);
  value(await save(host, { ...large, mode: "managed" }));
});

test("a product is saved whole, off sale, and saving again keeps it on sale", async () => {
  const host = hosting();
  const saved = value(
    await save(host, {
      name: " n8n Small ",
      addons_json: '["memory_mb","disk_gb","disk_gb"]',
      upgrade_url: "https://billing.example.com/upgrade?id=1",
    }),
  );
  assert.equal(saved.active, false);
  assert.equal(saved.name, "n8n Small");
  assert.deepEqual(JSON.parse(saved.addons_json), ["memory_mb", "disk_gb"]);
  const list = value(await host.call<Result<ProductRow[]>>("products.list"));
  const timed = (p: ProductRow) => ({
    ...p,
    created_at: utc(p.created_at),
    updated_at: utc(p.updated_at),
  });
  assert.deepEqual(list.map(timed), [timed(saved)]);

  value(await host.call("products.activate", { id: saved.id, active: true }));
  const again = value(await save(host, { disk_gb: 20 }));
  assert.equal(again.active, true);
  assert.equal(again.disk_gb, 20);
  assert.equal(utc(again.created_at), utc(saved.created_at));
  assert.equal(
    value(await host.call<Result<ProductRow[]>>("products.list")).length,
    1,
  );
});

test("a new product never takes the place of one with the same id", async () => {
  const host = hosting();
  value(await save(host, {}, true));
  assert.deepEqual(refused(await save(host, { name: "Other" }, true)), [
    "already_exists",
    "id",
  ]);
  const [row] = value(await host.call<Result<ProductRow[]>>("products.list"));
  assert.equal(row.name, "n8n Small");
  assert.deepEqual(refused(await save(host, { id: "gone" }, false)), [
    "product_not_found",
  ]);
});

test("changing a product leaves a sold service as it was", async (t) => {
  t.after(() => mock.timers.reset());
  const lab = await anActive();
  await lab.seed({ products: [aProduct()] });
  const sold = await lab.service();
  const { teams, apps } = structuredClone({
    teams: [...lab.deplo.teams.values()],
    apps: [...lab.deplo.apps.values()],
  });
  value(await save(lab.host, { memory_mb: 4096, name: "n8n Large" }));
  await lab.settle();
  const { checked_at, next_run_at, ...now } = await lab.service();
  assert.deepEqual(
    { ...sold, checked_at, next_run_at },
    {
      ...now,
      checked_at,
      next_run_at,
    },
  );
  assert.deepEqual([...lab.deplo.teams.values()], teams);
  assert.deepEqual([...lab.deplo.apps.values()], apps);
});

test("a variant that asks for a secret cannot be sold", async () => {
  const host = hosting();
  const secret = { template_slug: "assistant", variant_slug: "cloud" };
  assert.deepEqual(refused(await save(host, secret)), [
    "asks_secret",
    "variant_slug",
  ]);
  // It began to ask after the product was saved.
  await seed(host, { products: [aProduct({ ...secret, active: false })] });
  const id = "n8n-small";
  assert.deepEqual(
    refused(await host.call("products.activate", { id, active: true })),
    ["asks_secret", "variant_slug"],
  );
  value(await host.call("products.activate", { id, active: false }));
});

test("every value the app asks for is in the product, and nothing else is kept", async () => {
  const host = hosting();
  const queue = { variant_slug: "queue" };
  for (const inputs of [{}, { QUEUE_NAME: "  " }, { QUEUE_NAME: 3 }])
    assert.deepEqual(
      refused(
        await save(host, { ...queue, inputs_json: JSON.stringify(inputs) }),
      ),
      ["invalid_value", "inputs.QUEUE_NAME"],
    );
  const saved = value(
    await save(host, {
      ...queue,
      inputs_json: '{"QUEUE_NAME":"main","OTHER":"x"}',
    }),
  );
  assert.deepEqual(JSON.parse(saved.inputs_json), { QUEUE_NAME: "main" });
});

test("an app that opens ports is sold only with an address of its own", async () => {
  const host = hosting();
  const game = { template_slug: "minecraft", variant_slug: "java" };
  assert.deepEqual(refused(await save(host, game)), [
    "invalid_value",
    "ip_kind",
  ]);
  value(await save(host, { ...game, ip_kind: "dedicated", ip_count: 1 }));
});

test("a package keeps no app, and a shared address is always one", async () => {
  const host = hosting();
  const saved = value(
    await save(host, {
      mode: "managed",
      inputs_json: '{"A":"b"}',
      apps: 5,
      ip_count: 9,
    }),
  );
  assert.equal(saved.template_slug, null);
  assert.equal(saved.variant_slug, null);
  assert.equal(saved.inputs_json, "{}");
  assert.equal(saved.apps, 5);
  assert.equal(saved.ip_count, 1);
});

test("a catalog that does not answer saves nothing, and a package does not need it", async () => {
  const host = hosting({
    "templates.read": () => {
      throw new DeploError("UNAVAILABLE", "no catalog");
    },
  });
  assert.deepEqual(refused(await save(host)), ["unavailable"]);
  assert.deepEqual(refused(await host.call("products.templates")), [
    "unavailable",
  ]);
  value(await save(host, { mode: "managed" }));
});

test("products.activate names what is not there, and each write leaves one staff action", async () => {
  const host = hosting();
  assert.deepEqual(
    refused(await host.call("products.activate", { id: "no", active: true })),
    ["product_not_found"],
  );
  value(await save(host));
  value(await save(host, { disk_gb: 20 }));
  value(await host.call("products.activate", { id: WHOLE.id, active: true }));
  const rows = await staffActions(host);
  assert.deepEqual(
    rows.map((r) => [r.action, r.target, r.detail, r.user_name]).sort(),
    [
      ["products.activate", "n8n-small", "on", "Test user"],
      ["products.save", "n8n-small", "changed: disk_gb", "Test user"],
      ["products.save", "n8n-small", "created", "Test user"],
    ],
  );
});

test("a catalog that comes back leaves what was written in the form", async (t) => {
  let down = true;
  const real = hosting().answers["templates.read"] as (i: object) => unknown;
  const host = hosting({
    "templates.read": (input: object) => {
      if (down) throw new DeploError("UNAVAILABLE", "no catalog");
      return real(input);
    },
  });
  await seed(host, { products: [aProduct()] });
  const page = await openPage(t, host, "products");
  await page.press("Edit");
  await page.set("name", "n8n Large");
  await page.set("disk_gb", "50");
  await page.press("Try again");
  assert.equal(page.control("disk_gb").value, "50");
  down = false;
  await page.press("Try again");
  assert.equal(page.control("name").value, "n8n Large");
  assert.equal(page.control("template_slug").value, "n8n");
  await page.press("Save");
  const [row] = value(await host.call<Result<ProductRow[]>>("products.list"));
  assert.deepEqual([row.name, row.disk_gb], ["n8n Large", 50]);
});

async function toTheEnd(page: Awaited<ReturnType<typeof openPage>>) {
  while (page.buttons().includes("Next")) await page.press("Next");
}

test("the form follows the kind of product, and tells a wrong number its range", async (t) => {
  const page = await openPage(t, hosting(), "products");
  await page.press("New product");
  await page.set("name", "Pack");
  assert.equal(page.control("id").value, "pack");
  await page.set("memory_mb", "2000");
  await page.set("mode", "managed");
  assert.equal(page.control("memory_mb").value, "2000");
  assert.ok(page.control("apps"));
  await page.set("cpu_millis", "0");
  await toTheEnd(page);
  await page.press("Save");
  // It goes back by itself to the step that has what is wrong.
  assert.equal(page.body.all("h2")[0].textContent, "Size");
  assert.equal(page.wrong("cpu_millis"), "Enter a number from 0.01 to 1,024.");
  await page.set("mode", "app");
  await page.set("template_slug", "n8n");
  await page.set("cpu_millis", "1");
  await toTheEnd(page);
  await page.press("Save");
  assert.equal(page.wrong("memory_mb"), "Enter a number from 0.063 to 1,024.");
});

test("a step done says what was chosen in it", async (t) => {
  const page = await openPage(t, hosting(), "products");
  await page.press("New product");
  await page.set("mode", "app");
  await page.press("Next");
  assert.match(page.body.all(".route")[0].textContent, /Single App/);
});

test("a limit refused while editing opens the tab it is in", async (t) => {
  const host = hosting();
  await seed(host, { products: [aProduct({})] });
  const page = await openPage(t, host, "products");
  await page.press("Edit");
  const open = () => page.body.all(".pane").findIndex((pane) => !pane.hidden);
  assert.equal(open(), 0);
  await page.set("cpu_millis", "0");
  await page.press("Save");
  assert.equal(open(), 1);
  assert.equal(page.wrong("cpu_millis"), "Enter a number from 0.01 to 512.");
});

test("a product without any limit goes on sale only after a yes", async (t) => {
  const host = hosting();
  const none = Object.fromEntries(LIMIT_NAMES.map((l) => [l, null]));
  await seed(host, { products: [aProduct({ ...none, active: false })] });
  const active = async () =>
    value(await host.call<Result<ProductRow[]>>("products.list"))[0].active;
  const page = await openPage(t, host, "products");
  await page.press("Put on sale");
  assert.equal(await active(), false);
  await page.press("Cancel");
  assert.equal(await active(), false);
  await page.press("Put on sale");
  await page.press("Put on sale");
  assert.equal(await active(), true);
});

test("a product on sale loses its last limit only after a yes", async (t) => {
  const host = hosting();
  const none = Object.fromEntries(LIMIT_NAMES.map((l) => [l, null]));
  await seed(host, {
    products: [aProduct({ ...none, memory_mb: 1024, active: true })],
  });
  const memory = async () =>
    value(await host.call<Result<ProductRow[]>>("products.list"))[0].memory_mb;
  const page = await openPage(t, host, "products");
  await page.press("Edit");
  await page.set("memory_mb", "");
  await page.press("Save");
  assert.match(page.text(), /on sale without limits\?/);
  await page.press("Cancel");
  assert.equal(await memory(), 1024);
  await page.press("Save");
  await page.press("Put on sale");
  assert.equal(await memory(), null);
});

test("a half where only a whole number goes is told so", async (t) => {
  const page = await openPage(t, hosting(), "products");
  await page.press("New product");
  await page.set("name", "Pack");
  assert.equal(page.control("id").value, "pack");
  await page.set("mode", "managed");
  await page.set("disk_gb", "10.5");
  await toTheEnd(page);
  await page.press("Save");
  assert.equal(
    page.wrong("disk_gb"),
    "Enter a whole number from 1 to 1,048,576.",
  );
  await page.set("disk_gb", "10");
  await page.set("memory_mb", "1.5");
  await toTheEnd(page);
  await page.press("Save");
  assert.match(page.text(), /Saved\./);
});

test("the wizard goes on from the App only once one is picked", async (t) => {
  const page = await openPage(t, hosting(), "products");
  await page.press("New product");
  await page.press("Next");
  assert.equal(page.button("Next").disabled, true);
  await page.set("template_slug", "n8n");
  assert.equal(page.button("Next").disabled, true);
  await page.set("variant_slug", "small");
  assert.equal(page.button("Next").disabled, false);
});
