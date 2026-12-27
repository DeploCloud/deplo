import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { update } from "../src/shared/store";
import {
  anIntegration,
  ask,
  connected,
  KEY_A,
  KEY_B,
  ORDER,
  put,
  rows,
  short,
} from "./api-helpers";
import { aCustomer, aProduct, aService, billing } from "./host";

const KEY_OFF = `dhk_0000000c_${"c".repeat(43)}`;

test("a wrong key, an unknown prefix and a disabled integration are the same 401", async () => {
  const host = await connected();
  await put(
    host,
    "integrations",
    anIntegration("int_3", KEY_OFF, {
      disabled_at: "2026-12-25T10:00:00.000Z",
    }),
    // As a new integration with no key yet.
    { ...anIntegration("int_4", ""), key_hash: "" },
  );
  const wrong = [
    `${KEY_A.slice(0, -1)}z`,
    `dhk_ffffffff_${"a".repeat(43)}`,
    KEY_OFF,
    KEY_A.slice(0, 12),
    `${KEY_A} `.repeat(2),
    "",
    "x",
  ];
  const seen = new Set<string>();
  for (const key of wrong)
    for (const path of ["/ping", "/services/1042", "/nothing"]) {
      const { status, headers, json } = await billing(
        host,
        "GET",
        path,
        undefined,
        key,
      );
      seen.add(JSON.stringify({ status, headers, json }));
    }
  const none = await billing(host, "POST", "/services", "not json");
  seen.add(
    JSON.stringify({
      status: none.status,
      headers: none.headers,
      json: none.json,
    }),
  );
  assert.equal(seen.size, 1, [...seen].join("\n"));
  assert.match([...seen][0], /"status":401.*invalid_key/);
});

test("a request with no key that passes asks Deplo for nothing but its own tables", async () => {
  const host = await connected();
  const asked = async (key: string | undefined, path: string) => {
    const { status } = await billing(host, "GET", path, undefined, key);
    const others = host.calls.filter((c) => !c.action.startsWith("storage."));
    return [status, ...others.map((c) => c.action)];
  };
  for (const key of [undefined, "wrong", `${KEY_A.slice(0, -1)}z`])
    assert.deepEqual(await asked(key, "/ping"), [401]);
  assert.deepEqual(await asked(KEY_A, "/nothing"), [404]);
  assert.deepEqual(await asked(KEY_A, "/ping"), [
    200,
    "hosting.settings.write",
  ]);
});

test("with billing B's key: A's orders and customers are 404, and lists and usage leave them out", async () => {
  const host = await connected();
  const user = host.deplo.addUser({ email: ORDER.customer.email });
  await put(host, "products", aProduct());
  await put(host, "customers", aCustomer({ user_id: user.userId }));
  await put(host, "services", aService());
  const asB = (
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ) => ask(host, method, path, body, KEY_B);
  const before = JSON.stringify([
    await rows(host, "services"),
    await rows(host, "customers"),
  ]);

  // What A has and what nobody has are the same answer, but for the number asked.
  const told = async (
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ) => {
    const [theirs, nobodys] = await Promise.all([
      asB(method, path, body),
      asB(method, path.replace(/1042|55/, "77"), body),
    ]);
    assert.equal(theirs.status, 404, path);
    assert.equal(
      JSON.stringify(theirs.json).replace(/1042|55/g, "77"),
      JSON.stringify(nobodys.json),
    );
  };
  await told("GET", "/services/1042");
  await told("GET", "/services/1042/usage");
  for (const action of [
    "suspend",
    "unsuspend",
    "terminate",
    "cancel-termination",
    "login-link",
  ])
    await told("POST", `/services/1042/${action}`);
  await told("POST", "/services/1042/change-plan", { addons: {} });
  await told("GET", "/customers/55");
  await told("PATCH", "/customers/55", { name: "Stolen" });
  await told("POST", "/customers/55/activation-link");
  assert.deepEqual(
    (await asB("GET", "/services?customer_id=55")).json.services,
    [],
  );
  assert.deepEqual((await asB("GET", "/usage")).json, {
    usage: [],
    next_cursor: null,
  });
  assert.deepEqual((await asB("GET", "/usage?cursor=svc_0")).json.usage, []);
  assert.equal(
    JSON.stringify([
      await rows(host, "services"),
      await rows(host, "customers"),
    ]),
    before,
  );

  // B has its own order 1042 and its own customer 55.
  const own = await asB("POST", "/services", {
    ...ORDER,
    customer: { ...ORDER.customer, email: "b@example.com" },
  });
  assert.equal(own.status, 202);
  assert.equal((await asB("GET", "/customers/55")).json.email, "b@example.com");
  assert.equal(
    (await ask(host, "GET", "/customers/55")).json.email,
    "mario@example.com",
  );
  assert.equal(
    (await ask(host, "GET", "/services?customer_id=55")).json.services.length,
    1,
  );
});

test("no login link and no activation link for a staff account", async () => {
  const host = await connected();
  const user = host.deplo.addUser({ email: ORDER.customer.email, staff: true });
  await put(host, "customers", aCustomer({ user_id: user.userId }));
  await put(host, "services", aService());
  for (const path of [
    "/services/1042/login-link",
    "/customers/55/activation-link",
  ]) {
    assert.equal(
      short(await ask(host, "POST", path)),
      "403 staff_account",
      path,
    );
    assert.ok(
      !host.calls.some((c) => c.action.endsWith("_link")),
      "no link was made",
    );
  }
  assert.equal(
    short(await ask(host, "PATCH", "/customers/55", { name: "Boss" })),
    "403 staff_account",
  );
  assert.equal(user.name, ORDER.customer.email);
  user.activated = true;
  assert.equal(
    short(
      await ask(host, "PATCH", "/customers/55", { email: "x@example.com" }),
    ),
    "403 staff_account",
  );
});

test("an activated customer gets no activation link", async () => {
  const host = await connected();
  const user = host.deplo.addUser({
    email: ORDER.customer.email,
    activated: true,
  });
  await put(host, "customers", aCustomer({ user_id: user.userId }));
  assert.equal(
    short(await ask(host, "POST", "/customers/55/activation-link")),
    "409 customer_activated",
  );
});

test("only the addresses staff allow, however they are written, and refusals count in the minute", async () => {
  const host = await connected(
    {},
    { per_minute: 4, allowed_ips_json: '["203.0.113.9","2001:DB8::1"]' },
  );
  const from = (ip?: string) => ask(host, "GET", "/ping", undefined, KEY_A, ip);
  const no = await from("192.0.2.1");
  assert.equal(short(no), "403 ip_not_allowed");
  assert.equal(no.json.error.owner, "provider");
  assert.match(no.json.error.message, /192\.0\.2\.1/);
  const seen = async () =>
    (await rows(host, "integrations")).find((i) => i.id === "int_1")!
      .last_seen_at;
  assert.equal(
    await seen(),
    null,
    "a refused call is not a billing that works",
  );
  assert.equal((await from("::ffff:203.0.113.9")).status, 200);
  assert.ok(await seen());
  assert.equal((await from("2001:db8:0:0:0:0:0:1")).status, 200);
  assert.equal((await from("203.0.113.9")).status, 200);
  assert.equal(
    short(await from("203.0.113.9")),
    "429 rate_limited",
    "the refusal counted",
  );
  assert.equal(
    short(await from("2001:db8::2")),
    "403 ip_not_allowed",
    "the address is checked first",
  );
  const unknown = await host.webhook("billing", {
    method: "GET",
    path: "v1/ping",
    headers: { authorization: `Bearer ${KEY_A}` },
    ip: null,
  });
  assert.equal(
    unknown!.status,
    403,
    "an unknown address is not an allowed one",
  );
});

test("a request log never holds a key, a link, an email or a body", async () => {
  const lines: string[] = [];
  const spies = (["log", "error", "warn", "info"] as const).map((m) =>
    mock.method(console, m, (...a: unknown[]) => void lines.push(a.join(" "))),
  );
  try {
    const host = await connected();
    await put(host, "products", aProduct());
    await ask(host, "POST", "/services", {
      ...ORDER,
      domain: "secret-domain.example.com",
    });
    const user = host.deplo.addUser({ email: ORDER.customer.email });
    await host.inside(async () => {
      await update("customers", { billing_id: "55" }, { user_id: user.userId });
      await update(
        "services",
        { order_id: "1042" },
        { state: "active", app_id: "app_1" },
      );
    });
    const link = await ask(host, "POST", "/services/1042/login-link");
    await ask(host, "POST", "/services/1042/suspend", {
      pay_url: "https://pay.example.com/me",
    });
    await ask(host, "PATCH", "/customers/55", { email: "other@example.com" });
    await ask(host, "GET", `/services?customer_id=${KEY_B}`);
    await ask(host, "GET", `/${KEY_A}`);
    await ask(host, "POST", `/${KEY_A}/mario@example.com`);
    await ask(host, "GET", `/services/${KEY_A}`);
    await ask(host, "POST", `/services/${KEY_A}/suspend`);
    await ask(host, "POST", "/services", { ...ORDER, order_id: KEY_A });
    await billing(host, "GET", "/ping", undefined, `${KEY_A}x`);
    host.breakStorage("mario@example.com is not here");
    await billing(host, "GET", "/ping", undefined, KEY_A);
    host.breakStorage(null);
    const log =
      JSON.stringify(await rows(host, "billing_requests")) + lines.join("\n");
    for (const secret of [
      "a".repeat(20),
      "b".repeat(20),
      link.json.url,
      "login/link",
      "@example.com",
      "pay.example.com",
      "secret-domain",
      "Mario",
    ])
      assert.ok(!log.includes(secret), `${secret} in ${log}`);
  } finally {
    for (const s of spies) s.mock.restore();
  }
});

test("the log: one row a change, one row an hour for reads and refusals", async () => {
  mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-26T10:10:00Z"),
  });
  try {
    const host = await connected();
    await put(host, "products", aProduct());
    await ask(host, "POST", "/services", ORDER);
    await ask(host, "POST", "/services", ORDER);
    await ask(host, "POST", "/services", { ...ORDER, product: "gone" });
    await ask(host, "POST", "/services/1042/suspend");
    for (const id of ["1042", "7", "1042"])
      await ask(host, "GET", `/services/${id}`);
    for (let i = 0; i < 3; i++) {
      await billing(host, "POST", `/made-up-${i}`, "x", "wrong");
      await ask(host, "POST", `/made-up-${i}`);
    }
    // Whoever changes address at each request still has one row.
    for (let i = 1; i <= 5; i++)
      await billing(host, "GET", "/ping", undefined, "wrong", `2001:db8::${i}`);
    const seen = (await rows(host, "billing_requests")).map((r) =>
      [
        r.integration_id,
        r.method,
        r.path,
        r.status,
        r.code,
        r.order_id,
        r.ip,
        r.count,
      ].join(" "),
    );
    assert.deepEqual(seen.sort(), [
      " GET /ping 401 invalid_key  2001:db8:0:0:0:0:0:5 5",
      " POST unknown 401 invalid_key  192.0.2.50 3",
      "int_1 GET /services/{order_id} 200   192.0.2.50 2",
      "int_1 GET /services/{order_id} 404 service_not_found  192.0.2.50 1",
      "int_1 POST /services 202  1042 192.0.2.50 1",
      "int_1 POST /services 202  1042 192.0.2.50 1",
      "int_1 POST /services 409 order_conflict 1042 192.0.2.50 1",
      "int_1 POST /services/1042/suspend 409 service_not_ready 1042 192.0.2.50 1",
      "int_1 POST unknown 404 not_found  192.0.2.50 3",
    ]);
    mock.timers.tick(3600_000);
    await ask(host, "GET", "/services/1042");
    assert.equal(
      (await rows(host, "billing_requests")).length,
      10,
      "a new hour is a new row",
    );
  } finally {
    mock.timers.reset();
  }
});

test("a failed log write does not fail the request", async () => {
  const quiet = mock.method(console, "error", () => {});
  try {
    const host = await connected();
    await put(host, "products", aProduct());
    const real = host.worker.webhooks!.billing;
    host.worker.webhooks!.billing = async (request) => {
      const { call } = globalThis.__deplo;
      globalThis.__deplo = {
        call: (action, input) =>
          (input as { table?: string } | null)?.table === "billing_requests"
            ? Promise.reject(new DeploError("BAD_INPUT", "the storage is full"))
            : call(action, input),
      };
      return real(request);
    };
    assert.equal((await ask(host, "GET", "/ping")).status, 200);
    assert.equal((await ask(host, "POST", "/services", ORDER)).status, 202);
  } finally {
    quiet.mock.restore();
  }
});

test("a change that does not reach its end leaves its row, and says to repeat it", async () => {
  const quiet = mock.method(console, "error", () => {});
  try {
    const host = await connected({
      "users.login_link": () => {
        throw new DeploError("UNAVAILABLE", "down");
      },
    });
    const user = host.deplo.addUser({ email: ORDER.customer.email });
    await put(host, "customers", aCustomer({ user_id: user.userId }));
    await put(host, "services", aService());
    const got = await ask(host, "POST", "/services/1042/login-link");
    assert.equal(short(got), "503 unavailable");
    assert.ok(Number(got.headers["retry-after"]) >= 1);
    const [row] = await rows(host, "billing_requests");
    assert.deepEqual(
      [row.status, row.code, row.order_id],
      [503, "unavailable", "1042"],
    );
  } finally {
    quiet.mock.restore();
  }
});
