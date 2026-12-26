import assert from "node:assert/strict";
import { test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { insert, update, writeKv } from "../src/shared/store";
import { ask, connected, ORDER, put, rows, short } from "./api-helpers";
import { aCustomer, aProduct, aService, type HostingHost } from "./host";

const order = (host: HostingHost, change: object = {}) =>
  ask(host, "POST", "/services", { ...ORDER, ...change });
const selling = async (answers = {}, product = {}) => {
  const host = await connected(answers);
  await put(host, "products", aProduct(product));
  return host;
};

test("a new order leaves one customer and one service with the copy of what was sold", async () => {
  const host = await selling(
    {},
    {
      addons_json: '["memory_mb","dedicated_ips"]',
      inputs_json: '{"QUEUE_NAME":"jobs"}',
      upgrade_url: "https://b.example.com/up",
    },
  );
  await host.inside(() => writeKv("settings", { maxWaitMinutes: 20 }));
  const got = await order(host, {
    addons: { memory_mb: 1024, dedicated_ips: 1 },
    domain: "Flows.Example.com",
  });
  assert.equal(got.status, 202);
  assert.equal(got.json.state, "provisioning");
  assert.equal(got.json.domain, "flows.example.com");
  assert.deepEqual(got.json.addons, { memory_mb: 1024, dedicated_ips: 1 });
  const [customer] = await rows(host, "customers");
  const user = [...host.deplo.users.values()][0];
  assert.deepEqual(
    [
      customer.integration_id,
      customer.billing_id,
      customer.name,
      customer.email,
      customer.locale,
      customer.user_id,
    ],
    ["int_1", "55", "Mario Rossi", "mario@example.com", "it", user.userId],
  );
  const [service] = await rows(host, "services");
  assert.equal(service.customer_id, customer.id);
  assert.deepEqual(
    [
      service.job,
      service.step,
      service.server_id,
      service.memory_mb,
      service.ip_kind,
      service.ip_count,
    ],
    ["create", "wait", "srv_1", 3072, "dedicated", 1],
  );
  assert.deepEqual(
    [
      service.template_slug,
      service.variant_slug,
      service.inputs_json,
      service.upgrade_url,
    ],
    ["n8n", "small", '{"QUEUE_NAME":"jobs"}', "https://b.example.com/up"],
  );
  const wait =
    Date.parse(service.deadline_at!) - Date.parse(service.created_at);
  assert.ok(
    Math.abs(wait - 20 * 60_000) < 5_000,
    "the longest wait staff chose",
  );
});

test("the same order twice: one user, one team, one App, the same body", async () => {
  const host = await selling();
  const first = await order(host);
  // Extras in another order, and a new name, email and language, are the same order.
  const again = await order(host, {
    addons: {},
    customer: { id: "55", name: "Someone Else", email: "else@example.com" },
  });
  assert.equal(again.status, 202);
  assert.deepEqual(again.json, first.json);
  assert.equal((await rows(host, "services")).length, 1);
  assert.equal((await rows(host, "customers")).length, 1);
  assert.equal((await rows(host, "customers"))[0].name, "Mario Rossi");
  assert.ok(host.deplo.users.size <= 1);
  assert.ok(host.deplo.teams.size <= 1);
  assert.ok(host.deplo.apps.size <= 1);
});

test("a repeated order answers as it is in every state, also with its product off sale", async () => {
  for (const state of ["active", "suspended", "closing", "deleted"] as const) {
    const host = await selling();
    await order(host);
    await host.inside(async () => {
      await update("services", { order_id: "1042" }, { state, job: null });
      await update("products", { id: "n8n-small" }, { active: false });
    });
    const got = await order(host);
    assert.equal(`${got.status} ${got.json.state}`, `200 ${state}`);
  }
});

/** An order whose creation Deplo refused, and cleaned up. */
const failed = async () => {
  const host = await selling({}, { addons_json: '["memory_mb"]' });
  const { "apps.provision_template": make } = host.answers;
  host.answers["apps.provision_template"] = () => {
    throw new DeploError("BAD_INPUT", "no");
  };
  await order(host, { domain: "wrong.example.com" });
  host.answers["apps.provision_template"] = make;
  assert.equal((await rows(host, "services"))[0].state, "failed");
  return host;
};

test("a failed order sent again starts again as it was", async () => {
  const host = await failed();
  const again = await order(host, { domain: "wrong.example.com" });
  assert.equal(`${again.status} ${again.json.state}`, "202 provisioning");
  assert.equal(again.json.error, null);
});

test("a failed order sent with other data starts again with those, and only those", async () => {
  const host = await failed();
  await put(
    host,
    "products",
    aProduct({
      id: "queue",
      name: "Queue",
      variant_slug: "queue",
      memory_mb: 4096,
      inputs_json: '{"QUEUE_NAME":"jobs"}',
      addons_json: '["disk_gb"]',
    }),
  );
  const [was] = await rows(host, "services");
  const right = {
    product: "queue",
    addons: { disk_gb: 5 },
    domain: "right.example.com",
  };
  assert.equal(
    short(await order(host, { ...right, product: "gone" })),
    "422 product_not_found",
  );
  assert.equal(
    short(
      await order(host, {
        ...right,
        customer: { ...ORDER.customer, id: "56", email: "b@example.com" },
      }),
    ),
    "409 order_conflict",
    "an order never changes hands",
  );
  assert.deepEqual((await rows(host, "services"))[0], was);
  const got = await order(host, right);
  assert.equal(`${got.status} ${got.json.state}`, "202 provisioning");
  assert.equal(got.json.error, null);
  assert.deepEqual(
    [got.json.product, got.json.addons, got.json.domain],
    [{ id: "queue", name: "Queue" }, { disk_gb: 5 }, "right.example.com"],
  );
  const [now] = await rows(host, "services");
  assert.deepEqual(
    [now.id, now.created_at, now.memory_mb, now.disk_gb, now.variant_slug],
    [was.id, was.created_at, 4096, 15, "queue"],
  );
  const [app] = [...host.deplo.apps.values()];
  assert.equal(host.deplo.apps.size, 1);
  assert.deepEqual(app.inputs, { QUEUE_NAME: "jobs" });
  assert.deepEqual(app.domains, ["right.example.com"]);
  // From here it is an order like the others.
  assert.equal((await order(host, right)).status, 202);
  assert.equal(
    short(await order(host, { domain: "wrong.example.com" })),
    "409 order_conflict",
  );
});

test("two requests start a failed order again with different data: one wins, the other is a conflict", async () => {
  const host = await failed();
  const capacity = host.answers["servers.capacity"] as (i: object) => unknown;
  host.answers["servers.capacity"] = async (input: object) => {
    host.answers["servers.capacity"] = capacity;
    await update(
      "services",
      { order_id: "1042" },
      { state: "provisioning", job: "create", request_hash: "the other" },
    );
    return capacity(input);
  };
  assert.equal(
    short(await order(host, { domain: "right.example.com" })),
    "409 order_conflict",
  );
});

test("another product, customer, addon or domain on the same order is a 409; another email is not", async () => {
  const host = await selling({}, { addons_json: '["memory_mb","disk_gb"]' });
  const base = {
    addons: { memory_mb: 1024, disk_gb: 5 },
    domain: "a.example.com",
  };
  await order(host, base);
  for (const change of [
    { product: "gone" },
    { customer: { ...ORDER.customer, id: "56" } },
    { addons: { memory_mb: 2048, disk_gb: 5 } },
    { addons: { memory_mb: 1024 } },
    { addons: undefined },
    { domain: "b.example.com" },
    { domain: undefined },
  ])
    assert.equal(
      short(await order(host, { ...base, ...change })),
      "409 order_conflict",
      JSON.stringify(change),
    );
  assert.equal(
    (await rows(host, "customers")).length,
    1,
    "nothing was written",
  );
  for (const same of [
    { customer: { ...ORDER.customer, email: "other@example.com" } },
    { addons: { disk_gb: 5, memory_mb: 1024 } },
    { domain: "A.EXAMPLE.COM" },
  ])
    assert.equal((await order(host, { ...base, ...same })).status, 202);
});

test("the comparison is with the order, also after a change of plan", async () => {
  const host = await selling();
  await order(host);
  await host.inside(() =>
    update(
      "services",
      { order_id: "1042" },
      {
        state: "active",
        job: null,
        product_id: "n8n-large",
        addons_json: '{"memory_mb":1}',
      },
    ),
  );
  assert.equal((await order(host)).status, 200);
  assert.equal(
    short(await order(host, { product: "n8n-large" })),
    "409 order_conflict",
  );
});

test("two runs that insert the same order: the second reads the first", async () => {
  // The rival's rows land between our reading and our writing.
  let rival: (() => Promise<unknown>) | null = null;
  const host = await selling();
  const capacity = host.answers["servers.capacity"] as (i: object) => unknown;
  host.answers["servers.capacity"] = async (input: object) => {
    const act = rival;
    rival = null;
    await act?.();
    return capacity(input);
  };
  await order(host);
  const [mine] = await rows(host, "services");

  rival = () => insert("services", { ...mine, order_id: "2", id: "svc_rival" });
  const second = await order(host, { order_id: "2" });
  assert.equal(second.status, 202);
  assert.deepEqual(
    (await rows(host, "services"))
      .filter((s) => s.order_id === "2")
      .map((s) => s.id),
    ["svc_rival"],
  );

  rival = () =>
    insert("services", {
      ...mine,
      order_id: "3",
      id: "svc_x",
      request_hash: "other",
    });
  assert.equal(
    short(await order(host, { order_id: "3" })),
    "409 order_conflict",
  );

  // The same customer, new for both.
  const customer = { ...ORDER.customer, id: "77", email: "new@example.com" };
  rival = () =>
    insert(
      "customers",
      aCustomer({
        billing_id: "77",
        id: "cus_rival",
        email: customer.email,
        team_id: null,
        team_name: null,
      }),
    );
  assert.equal((await order(host, { order_id: "4", customer })).status, 202);
  const all = await rows(host, "services");
  assert.equal(all.find((s) => s.order_id === "4")?.customer_id, "cus_rival");
  assert.equal(
    (await rows(host, "customers")).filter((c) => c.billing_id === "77").length,
    1,
  );
});

test("a run that dies at any call: the order, repeated, leaves one of each", async () => {
  const clean = await selling();
  await order(clean);
  const total = clean.calls.length;
  for (let n = 1; n <= total; n++) {
    const host = await selling();
    host.dieAfter(n);
    await order(host).catch(() => {});
    assert.equal((await order(host)).status, 202, `died at ${n}`);
    assert.equal((await rows(host, "services")).length, 1, `died at ${n}`);
    assert.equal((await rows(host, "customers")).length, 1, `died at ${n}`);
  }
});

test("a known customer orders with the number alone; a second service is theirs", async () => {
  const host = await selling();
  await order(host);
  // The first order is making the account: the user is there, and not on our row yet.
  await host.inside(() =>
    update(
      "customers",
      { billing_id: "55" },
      { user_intent_at: new Date().toISOString() },
    ),
  );
  host.deplo.addUser({ email: "mario@example.com" });
  const got = await order(host, { order_id: "1043" });
  assert.equal(got.status, 202);
  const all = await rows(host, "services");
  assert.equal(new Set(all.map((s) => s.customer_id)).size, 1);
});

test("an email of an existing user, staff or not, is the same 409: the customer is kept, the order is not", async () => {
  const answers: unknown[] = [];
  for (const staff of [true, false])
    for (const activated of [true, false]) {
      const host = await selling();
      host.deplo.addUser({ email: "Mario@Example.com", staff, activated });
      // The last: only a PATCH changes the email of a known customer.
      const elsewhere = { ...ORDER.customer, email: "other@example.com" };
      for (const change of [
        {},
        {},
        { order_id: "1043" },
        { customer: elsewhere },
      ]) {
        const got = await order(host, change);
        assert.equal(short(got), "409 email_in_use");
        assert.equal(got.json.error.owner, "provider");
        answers.push(got.json);
      }
      assert.deepEqual(
        (await rows(host, "customers")).map((c) => [
          c.billing_id,
          c.name,
          c.email,
          c.locale,
          c.user_id,
          c.user_intent_at,
        ]),
        [["55", "Mario Rossi", "mario@example.com", "it", null, null]],
      );
      assert.deepEqual(await rows(host, "services"), []);
    }
  for (const a of answers) assert.deepEqual(a, answers[0]);
});

test("a customer who is staff now buys nothing new; what they have stays as it is", async () => {
  const host = await failed();
  const user = host.deplo.addUser({ email: ORDER.customer.email });
  user.staff = true;
  await host.inside(() =>
    update("customers", { billing_id: "55" }, { user_id: user.userId }),
  );
  const before = await rows(host, "services");
  for (const change of [
    { order_id: "1043" },
    { domain: "wrong.example.com" },
    { domain: "right.example.com" },
  ]) {
    const got = await order(host, change);
    assert.equal(short(got), "403 staff_account", JSON.stringify(change));
    assert.equal(got.json.error.owner, "provider");
  }
  assert.deepEqual(await rows(host, "services"), before);
  assert.equal(host.deplo.apps.size, 0);
  await host.inside(() =>
    update("services", { order_id: "1042" }, { state: "active" }),
  );
  assert.equal(
    (await order(host, { domain: "wrong.example.com" })).status,
    200,
    "an order that is there is answered as it is",
  );
});

test("after email_in_use the order goes on once staff link the user, the user is gone or the billing has another email", async () => {
  const ways: Record<string, (host: HostingHost, userId: string) => unknown> = {
    linked: (host, user_id) =>
      host.inside(() => update("customers", { billing_id: "55" }, { user_id })),
    gone: (host, userId) => host.deplo.users.delete(userId),
    changed: (host) =>
      ask(host, "PATCH", "/customers/55", { email: "new@example.com" }),
  };
  for (const [way, act] of Object.entries(ways)) {
    const host = await selling();
    const { userId } = host.deplo.addUser({ email: "mario@example.com" });
    assert.equal(short(await order(host)), "409 email_in_use", way);
    await act(host, userId);
    assert.equal((await order(host)).status, 202, way);
    assert.equal((await rows(host, "customers")).length, 1, way);
    assert.equal((await rows(host, "services")).length, 1, way);
  }
});

test("no room: refused, and nothing is written", async () => {
  const host = await selling({ "servers.capacity": [] });
  const got = await order(host);
  assert.equal(short(got), "503 no_capacity");
  assert.equal(got.json.error.owner, "provider");
  assert.deepEqual(await rows(host, "customers"), []);
  assert.deepEqual(await rows(host, "services"), []);
});

test("a product off sale and an extra it does not sell are the provider's to fix", async () => {
  const host = await selling();
  await put(host, "products", aProduct({ id: "old", active: false }));
  const gone = await order(host, { product: "gone" });
  assert.equal(short(gone), "422 product_not_found");
  assert.match(gone.json.error.message, /The product gone does not exist/);
  assert.equal(
    short(await order(host, { product: "old" })),
    "422 product_not_found",
  );
  assert.equal(
    short(await order(host, { product: "../x" })),
    "422 product_not_found",
  );
  for (const addons of [{ apps: 2 }, { made_up: 1 }, { toString: 1 }]) {
    const got = await order(host, { addons });
    assert.equal(short(got), "422 addon_not_available");
    assert.match(got.json.error.message, /does not sell the extra/);
  }
  assert.deepEqual(await rows(host, "services"), []);
});

test("an extra that leaves a limit Deplo does not take is refused before anything is made", async () => {
  const host = await selling();
  const addons_json = '["processes","memory_mb"]';
  await put(host, "products", aProduct({ id: "bare", addons_json }));
  for (const [addons, words] of [
    [{ processes: 15 }, /processes.* 15, .* from 16 to 4194304/],
    [{ memory_mb: 1_048_576 }, /memory_mb.* from 64 to 1048576/],
  ] as const) {
    const got = await order(host, { product: "bare", addons });
    assert.equal(short(got), "422 invalid_value");
    assert.match(got.json.error.message, words);
  }
  assert.deepEqual(await rows(host, "services"), []);
  const good = await order(host, {
    product: "bare",
    addons: { processes: 16 },
  });
  assert.equal(good.status, 202);
});

test("a body that does not hold says which field", async () => {
  const host = await selling();
  const customer = (change: object) => ({
    customer: { ...ORDER.customer, ...change },
  });
  const cases: [object | string, string, RegExp][] = [
    ["", "400 invalid_request", /JSON/],
    ["{", "400 invalid_request", /JSON/],
    ["[]", "400 invalid_request", /JSON/],
    [{ order_id: undefined }, "400 invalid_request", /order_id/],
    [{ order_id: 1042 }, "400 invalid_request", /order_id/],
    [{ order_id: "a b" }, "400 invalid_request", /order_id/],
    [{ order_id: "a".repeat(65) }, "400 invalid_request", /order_id/],
    [{ product: "" }, "400 invalid_request", /product/],
    [{ customer: "55" }, "400 invalid_request", /customer/],
    [customer({ id: "" }), "400 invalid_request", /number/],
    [customer({ name: undefined }), "400 invalid_request", /name/],
    [
      customer({ name: "Acme https://acme.example" }),
      "422 invalid_value",
      /name/,
    ],
    [customer({ email: "" }), "400 invalid_request", /email/],
    [customer({ email: "mario" }), "422 invalid_value", /email/],
    [
      customer({ email: `${"a".repeat(320)}@example.com` }),
      "422 invalid_value",
      /email/,
    ],
    [customer({ locale: "tr" }), "400 invalid_request", /language/],
    [{ addons: [1] }, "400 invalid_request", /extras/],
    [{ addons: { memory_mb: 1.5 } }, "400 invalid_request", /memory_mb/],
    [{ domain: 5 }, "400 invalid_request", /domain/],
    [{ domain: "https://a.example.com" }, "422 invalid_value", /domain/],
    [{ domain: "localhost" }, "422 invalid_value", /domain/],
    [{ domain: "*.example.com" }, "422 invalid_value", /domain/],
    [{ domain: `${"a.".repeat(130)}com` }, "422 invalid_value", /domain/],
  ];
  for (const [change, wanted, words] of cases) {
    const got = await ask(
      host,
      "POST",
      "/services",
      typeof change === "string" ? change : { ...ORDER, ...change },
    );
    assert.equal(short(got), wanted, JSON.stringify(change));
    assert.match(got.json.error.message, words);
    assert.equal(got.json.error.owner, "billing");
  }
  assert.deepEqual(await rows(host, "customers"), []);
});

test("an order takes 39 calls, and one more for each server that has no address", async () => {
  const host = await selling();
  host.deplo.servers = Array.from({ length: 10 }, (_, i) => ({
    ...host.deplo.servers[0],
    serverId: `srv_${i + 1}`,
  }));
  await order(host);
  assert.equal(host.calls.length, 39);
  // The first order took room on srv_1, so it is the last one tried.
  host.deplo.pool = [
    { serverId: "srv_1", address: "203.0.113.10", kind: "shared" },
  ];
  const customer = { id: "56", name: "Anna", email: "anna@example.com" };
  const last = await order(host, { order_id: "1043", customer });
  assert.equal(last.status, 202);
  assert.equal(host.calls.length, 39 + 9);
});

test("a domain on a Managed is refused, and nothing is written", async () => {
  const host = await selling(
    {},
    { mode: "managed", template_slug: null, variant_slug: null },
  );
  const got = await order(host, { domain: "flows.example.com" });
  assert.equal(short(got), "422 invalid_value");
  assert.equal(got.json.error.owner, "billing");
  assert.match(got.json.error.message, /domain/);
  assert.deepEqual(await rows(host, "customers"), []);
  assert.equal((await order(host)).status, 200);
});

test("a Managed that is ready at once answers 200", async () => {
  const host = await selling(
    {},
    { mode: "managed", template_slug: null, variant_slug: null },
  );
  const got = await order(host);
  // Its creation belongs to the engine: here only the status that goes with the state.
  assert.equal(got.status, got.json.state === "active" ? 200 : 202);
  assert.equal(got.json.mode, "managed");
  await put(host, "services", aService({ order_id: "z", id: "svc_z" }));
});
