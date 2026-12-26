import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { known } from "../src/api";
import { ROUTES } from "../src/api/routes";
import { update } from "../src/shared/store";
import type { ServiceIpRow, ServiceRow, State } from "../src/shared/types";
import {
  ask,
  connected,
  KEY_A,
  KEY_B,
  OPERATIONS,
  ORDER,
  put,
  rows,
  short,
} from "./api-helpers";
import {
  aCustomer,
  anIp,
  aProduct,
  aService,
  type HostingHost,
  utc,
} from "./host";
import { aTeam, inDeplo } from "./sold";

const STATES: State[] = [
  "provisioning",
  "active",
  "suspended",
  "closing",
  "deleted",
  "failed",
];

/** One customer with an account and one service in this state. */
async function sold(change: Partial<ServiceRow> = {}, answers = {}) {
  const host = await connected(answers);
  const user = host.deplo.addUser({
    email: ORDER.customer.email,
    name: "Mario Rossi",
  });
  await put(host, "products", aProduct());
  await put(host, "customers", aCustomer({ user_id: user.userId }));
  await put(host, "service_ips", anIp());
  await soldTo(host, user.userId, aService(change));
  return { host, user };
}
async function soldTo(host: HostingHost, userId: string, service: ServiceRow) {
  inDeplo(host, service, userId);
  await put(host, "services", service);
}
const calls = (host: HostingHost, action: string) =>
  host.calls.filter((c) => c.action === action);

test("every operation of openapi.yaml has a route, and no route is outside it", () => {
  assert.deepEqual(Object.keys(ROUTES).sort(), [...OPERATIONS].sort());
});

test("every operation answers its schema", async () => {
  const { host, user } = await sold();
  const asked: [string, unknown][] = [
    ["GET /ping", undefined],
    ["GET /products", undefined],
    ["POST /services", { ...ORDER, order_id: "2000" }],
    ["GET /services?customer_id=55", undefined],
    ["GET /services/1042", undefined],
    ["GET /services/1042/usage", undefined],
    ["GET /usage", undefined],
    ["POST /services/1042/suspend", { pay_url: "https://pay.example.com/1" }],
    ["POST /services/1042/unsuspend", undefined],
    ["POST /services/1042/change-plan", { product: "n8n-small", addons: {} }],
    ["POST /services/1042/login-link", undefined],
    ["POST /services/1042/terminate", undefined],
    ["GET /customers/55", undefined],
    ["PATCH /customers/55", { name: "Mario Bianchi", locale: "fr" }],
    ["POST /customers/55/activation-link", undefined],
  ];
  for (const [what, body] of asked) {
    const [method, path] = what.split(" ");
    const got = await ask(host, method as "GET", path, body);
    assert.ok(got.status < 300, `${what}: ${JSON.stringify(got.json)}`);
  }
  await soldTo(
    host,
    user.userId,
    aService({
      order_id: "7",
      id: "svc_7",
      state: "closing",
      team_id: "team_7",
      app_id: "app_7",
    }),
  );
  const back = await ask(host, "POST", "/services/7/cancel-termination");
  assert.equal(back.json.state, "suspended");
});

test("the state table of openapi.yaml, every cell", async () => {
  const NOT_READY = "409 service_not_ready";
  const CLOSED = "409 service_closed";
  const FAILED = "409 service_failed";
  const NOT_CLOSING = "409 service_not_closing";
  // In the order of STATES; a state is what a 200 answers.
  const table: Record<string, string[]> = {
    suspend: [NOT_READY, "suspended", "suspended", CLOSED, CLOSED, FAILED],
    unsuspend: [NOT_READY, "active", "active", CLOSED, CLOSED, FAILED],
    terminate: [
      NOT_READY,
      "closing",
      "closing",
      "closing",
      "deleted",
      "deleted",
    ],
    "cancel-termination": [
      NOT_READY,
      NOT_CLOSING,
      "suspended",
      "suspended",
      CLOSED,
      FAILED,
    ],
    "change-plan": [NOT_READY, "active", "suspended", CLOSED, CLOSED, FAILED],
    "login-link": [NOT_READY, "link", "link", CLOSED, CLOSED, FAILED],
  };
  for (const [action, cells] of Object.entries(table))
    for (const [i, state] of STATES.entries()) {
      const { host } = await sold({
        state,
        ...(state === "provisioning" ? { job: "create" as const } : {}),
      });
      const body =
        action === "change-plan" ? { product: "n8n-small" } : undefined;
      const got = await ask(host, "POST", `/services/1042/${action}`, body);
      const seen = got.status === 200 ? (got.json.state ?? "link") : short(got);
      assert.equal(seen, cells[i], `${action} in ${state}`);
    }
});

test("a service staff suspended: 409 with the reason, and only for unsuspend", async () => {
  const { host } = await sold({ state: "suspended", suspended_by: "staff" });
  const post = (action: string) =>
    ask(host, "POST", `/services/1042/${action}`);
  const got = await post("unsuspend");
  assert.equal(short(got), "409 suspended_by_staff");
  assert.deepEqual(got.json.error, {
    code: "suspended_by_staff",
    owner: "provider",
    message:
      "Staff suspended order 1042 in Deplo. Only staff can reactivate it, in Hosting > Services.",
  });
  assert.equal((await post("suspend")).json.state, "suspended");
  assert.equal((await post("terminate")).json.state, "closing");
});

test("while staff move a service, what changes it is refused and the rest works", async () => {
  const { host } = await sold({ job: "move" });
  for (const action of [
    "suspend",
    "unsuspend",
    "terminate",
    "cancel-termination",
    "change-plan",
  ]) {
    const body = action === "change-plan" ? { addons: {} } : undefined;
    const got = await ask(host, "POST", `/services/1042/${action}`, body);
    assert.equal(
      short(got),
      action === "cancel-termination"
        ? "409 service_not_closing"
        : "409 service_moving",
      action,
    );
  }
  assert.equal((await ask(host, "GET", "/services/1042")).status, 200);
  assert.equal(
    (await ask(host, "POST", "/services/1042/login-link")).status,
    200,
  );
  assert.equal((await ask(host, "GET", "/services/1042/usage")).status, 200);
});

test("an order whose creation failed can be closed, and stays closed", async () => {
  const { host } = await sold({
    state: "failed",
    error_code: "unavailable",
    error_message: "The App did not start.",
    error_owner: "provider",
  });
  assert.equal(
    (await ask(host, "GET", "/services/1042")).json.error.owner,
    "provider",
  );
  const closed = await ask(host, "POST", "/services/1042/terminate");
  assert.equal(closed.json.error, null);
  assert.ok(closed.json.deleted_at);
  assert.equal((await rows(host, "services"))[0].state, "deleted");
  const again = await ask(host, "POST", "/services/1042/terminate");
  assert.equal(
    utc(again.json.deleted_at),
    utc(closed.json.deleted_at),
    "the date does not move",
  );
  await host.schedule("reconcile");
  assert.equal((await rows(host, "services"))[0].state, "deleted");
});

test("closing an order whose creation failed tells the billing", async () => {
  const host = await connected(undefined, {
    callback_url: "https://billing.example.com/deplo",
  });
  await put(host, "products", aProduct());
  await put(host, "customers", aCustomer({ user_id: "usr_1" }));
  await put(host, "services", aService({ state: "failed" }));
  for (const time of ["once", "again"])
    assert.equal(
      (await ask(host, "POST", "/services/1042/terminate")).json.state,
      "deleted",
      time,
    );
  assert.deepEqual(
    (await rows(host, "callbacks")).map(({ type }) => type),
    ["service.deleted"],
  );
});

test("a link to pay that cannot be used is refused, and none, null or empty body is not", async () => {
  const { host } = await sold();
  const pay = async (pay_url: unknown) =>
    short(await ask(host, "POST", "/services/1042/suspend", { pay_url }));
  assert.equal(
    await pay("https://billing.example.com/clientarea.php?action=invoices"),
    "200",
  );
  assert.equal(await pay("https://billing.example.com:65535/"), "200");
  assert.equal(await pay(null), "200");
  for (const url of [
    "http://billing.example.com",
    "javascript:alert(1)",
    "https://",
    "https://good.example.com@evil.example.com/",
    "https://billing.example.com/a b",
    "https://billing.example.com:65536/",
    `https://billing.example.com/${"a".repeat(2048)}`,
    "",
  ])
    assert.equal(await pay(url), "422 invalid_value", url.slice(0, 60));
  assert.equal(await pay(7), "400 invalid_request");
  for (const body of [undefined, "{}", " "])
    assert.equal(
      (await ask(host, "POST", "/services/1042/suspend", body)).status,
      200,
    );
  for (const body of ["{", "[]", '"text"', "null"])
    assert.equal(
      short(await ask(host, "POST", "/services/1042/suspend", body)),
      "400 invalid_request",
      body,
    );
});

test("a change of plan needs a product on sale, extras, or both", async () => {
  const { host } = await sold();
  await put(host, "products", aProduct({ id: "old", active: false }));
  const change = async (body: unknown) =>
    short(await ask(host, "POST", "/services/1042/change-plan", body));
  assert.equal(await change({}), "400 invalid_request");
  assert.equal(await change(undefined), "400 invalid_request");
  assert.equal(await change({ addons: [] }), "400 invalid_request");
  assert.equal(
    await change({ addons: { memory_mb: 0 } }),
    "400 invalid_request",
  );
  assert.equal(
    await change({ addons: { memory_mb: "1024" } }),
    "400 invalid_request",
  );
  assert.equal(await change({ product: 5 }), "400 invalid_request");
  assert.equal(await change({ product: "gone" }), "422 product_not_found");
  assert.equal(await change({ product: "old" }), "422 product_not_found");
  assert.equal(await change({ product: "x\u0000" }), "400 invalid_request");
  assert.equal(await change({ addons: {} }), "200");
});

test("a retired product still sells extras to who has it, and to nobody else", async () => {
  const { host } = await sold({ product_id: "retired" });
  await put(
    host,
    "products",
    aProduct({
      id: "retired",
      active: false,
      addons_json: '["memory_mb"]',
    }),
  );
  const change = (product: string) =>
    ask(host, "POST", "/services/1042/change-plan", {
      product,
      addons: { memory_mb: 512 },
    });
  const got = await change("retired");
  assert.equal(got.status, 200, JSON.stringify(got.json));
  assert.deepEqual(got.json.addons, { memory_mb: 512 });
  assert.equal(host.deplo.teams.get("team_1")!.quota!.memoryMb, 2560);
  const { host: other } = await sold();
  await put(other, "products", aProduct({ id: "retired", active: false }));
  assert.equal(
    short(
      await ask(other, "POST", "/services/1042/change-plan", {
        product: "retired",
      }),
    ),
    "422 product_not_found",
  );
});

test("only active products are on sale, with what they give and no more", async () => {
  const host = await connected();
  await put(
    host,
    "products",
    aProduct({
      addons_json: '["memory_mb","dedicated_ips"]',
      upgrade_url: "https://b.example.com/up",
    }),
    aProduct({ id: "hidden", active: false }),
    aProduct({
      id: "a-managed",
      name: "Managed S",
      mode: "managed",
      template_slug: null,
      variant_slug: null,
      ip_kind: "dedicated",
      ip_count: 2,
    }),
  );
  const { json } = await ask(host, "GET", "/products");
  assert.deepEqual(json.products, [
    {
      id: "a-managed",
      name: "Managed S",
      mode: "managed",
      app: null,
      limits: { cpu_millis: 1000, memory_mb: 2048, disk_gb: 10 },
      ip: { kind: "dedicated", count: 2 },
      addons: [],
      upgrade_url: null,
    },
    {
      id: "n8n-small",
      name: "n8n Small",
      mode: "app",
      app: "n8n",
      limits: { cpu_millis: 1000, memory_mb: 2048, disk_gb: 10 },
      ip: { kind: "shared", count: 1 },
      addons: ["memory_mb", "dedicated_ips"],
      upgrade_url: "https://b.example.com/up",
    },
  ]);
});

test("the services of a customer: newest first, deleted ones included, each with its own IPs", async () => {
  const { host } = await sold();
  const services: ServiceRow[] = [];
  const ips: ServiceIpRow[] = [];
  for (let n = 1; n <= 120; n++) {
    const id = `svc_${n + 1}`;
    const state = n % 2 ? "deleted" : "active";
    const created_at = new Date(Date.UTC(2027, 0, n)).toISOString();
    services.push(aService({ id, order_id: `n${n}`, state, created_at }));
    ips.push(anIp({ service_id: id, address: `10.0.0.${n}` }));
  }
  // Between ours in the storage, and not ours.
  ips.push(
    anIp({ service_id: "svc_50x", customer_id: "cus_9", address: "10.9.9.9" }),
  );
  for (const from of [0, 60, 120]) {
    await put(host, "services", ...services.slice(from, from + 60));
    await put(host, "service_ips", ...ips.slice(from, from + 60));
  }
  const { json } = await ask(host, "GET", "/services?customer_id=55");
  assert.equal(
    host.calls.filter(
      (c) => (c.input as { table?: string }).table === "service_ips",
    ).length,
    1,
    "however many the services, and whoever has the others",
  );
  assert.equal(json.services.length, 121);
  assert.equal(json.services[0].order_id, "n120");
  assert.equal(json.services.at(-1).order_id, "1042");
  for (const s of json.services)
    assert.deepEqual(
      s.ips.map((i: { address: string }) => i.address),
      [
        s.order_id === "1042"
          ? "203.0.113.10"
          : `10.0.0.${s.order_id.slice(1)}`,
      ],
    );
  assert.deepEqual(
    (await ask(host, "GET", "/services?customer_id=nobody")).json,
    {
      services: [],
    },
  );
  assert.equal(
    short(await ask(host, "GET", "/services")),
    "400 invalid_request",
  );
  assert.equal(
    short(await ask(host, "GET", "/services?customer_id=a%20b")),
    "400 invalid_request",
  );
  assert.equal(
    (await ask(host, "GET", "/customers/55")).json.services.length,
    121,
  );
});

test("an address that is not in the API, or with another method, is a 404", async () => {
  const { host } = await sold();
  for (const [method, path] of [
    ["GET", "/nothing"],
    ["GET", ""],
    ["GET", "/"],
    ["GET", "/services/1042/"],
    ["GET", "/services/1042/suspend"],
    ["POST", "/services/1042"],
    ["POST", "/services/1042/explode"],
    ["PATCH", "/ping"],
    ["GET", "/toString"],
  ] as const)
    assert.equal(
      short(await ask(host, method, path)),
      "404 not_found",
      `${method} ${path}`,
    );
  assert.equal(
    short(await ask(host, "GET", "/services/a%00b")),
    "404 service_not_found",
  );
  assert.equal(
    short(await ask(host, "GET", "/customers/nobody")),
    "404 customer_not_found",
  );
  assert.equal(
    short(await ask(host, "POST", "/services/9/suspend")),
    "404 service_not_found",
  );
});

test("the login link opens the App of a single app and the team of a Managed", async () => {
  const single = await sold();
  await ask(single.host, "POST", "/services/1042/login-link");
  assert.deepEqual(calls(single.host, "users.login_link")[0].input, {
    userId: single.user.userId,
    appId: "app_1",
  });
  const managed = await sold({
    mode: "managed",
    app_id: null,
    team_id: "team_9",
  });
  await ask(managed.host, "POST", "/services/1042/login-link");
  assert.deepEqual(calls(managed.host, "users.login_link")[0].input, {
    userId: managed.user.userId,
    teamId: "team_9",
  });
  managed.host.deplo.users.clear();
  assert.equal(
    short(await ask(managed.host, "POST", "/services/1042/login-link")),
    "404 customer_not_found",
    "the account is gone",
  );
});

test("no login link: each reason is its own, and none asks to try again", async () => {
  const link = async (host: HostingHost) => {
    const got = await ask(host, "POST", "/services/1042/login-link");
    return [short(got), got.json.error.owner, got.json.error.message];
  };
  const suspended = await sold();
  Object.assign(suspended.user, { suspended: true });
  assert.deepEqual(await link(suspended.host), [
    "409 customer_no_access",
    "provider",
    "The customer's account is suspended in Deplo. Reactivate it in Users.",
  ]);
  const left = await sold();
  left.host.deplo.teams.get("team_1")!.ownerUserId = "usr_other";
  assert.deepEqual(await link(left.host), [
    "409 customer_no_access",
    "provider",
    "The customer is no longer a member of the team of order 1042. Add them to it again.",
  ]);
  const gone = await sold();
  gone.host.deplo.apps.clear();
  assert.deepEqual(await link(gone.host), [
    "409 service_closed",
    "billing",
    "The App or the team of order 1042 is no longer in Deplo.",
  ]);
  // Staff only since the reading.
  const { host, user } = await sold();
  const sign = host.answers["users.login_link"] as (i: object) => unknown;
  host.answers["users.login_link"] = (input: object) => {
    user.staff = true;
    return sign(input);
  };
  assert.equal((await link(host))[0], "403 staff_account");
});

test("a customer: activated is what Deplo says now, and the language is never empty", async () => {
  const { host, user } = await sold();
  const read = async () => (await ask(host, "GET", "/customers/55")).json;
  assert.equal((await read()).activated, false);
  user.activated = true;
  assert.equal((await read()).activated, true);
  assert.equal(
    (await rows(host, "customers"))[0].activated,
    true,
    "the pages see it too",
  );
  await put(
    host,
    "customers",
    aCustomer({ id: "cus_2", billing_id: "56", locale: null }),
  );
  const fresh = (await ask(host, "GET", "/customers/56")).json;
  assert.deepEqual(
    [fresh.locale, fresh.activated, fresh.services],
    ["en", false, []],
  );
});

test("a new name reaches the account and the teams the customer did not rename", async () => {
  const { host, user } = await sold();
  const team = (name: string) => {
    const id = `team_${name}`;
    host.deplo.teams.set(id, {
      id,
      name,
      slug: "t",
      ownerUserId: user.userId,
      preset: "managed",
      deleteWhenEmpty: false,
      quota: null,
      suspendedAt: null,
      suspendedReason: null,
      suspendedPayUrl: null,
      closesAt: null,
      pendingStops: [],
    });
    return id;
  };
  const [ours, theirs] = [team("Mario Rossi Managed"), team("My company")];
  host.deplo.teams.set("team_1", {
    ...host.deplo.teams.get(ours)!,
    id: "team_1",
    name: "Mario Rossi apps",
  });
  const managed = (order_id: string, team_id: string) =>
    aService({
      order_id,
      id: `svc_${order_id}`,
      mode: "managed",
      app_id: null,
      team_id,
      team_name: "Mario Rossi Managed",
    });
  await put(
    host,
    "services",
    managed("8", ours),
    managed("9", theirs),
    managed("10", "team_gone"),
  );
  const names = () =>
    ["team_1", ours, theirs].map((id) => host.deplo.teams.get(id)!.name);

  // The run ends half way: the request, repeated, ends the work and doubles nothing.
  host.loseAnswer("teams.rename");
  assert.equal(
    (await ask(host, "PATCH", "/customers/55", { name: "Mario Rossi Bianchi" }))
      .status,
    503,
  );
  const got = await ask(host, "PATCH", "/customers/55", {
    name: "Mario Rossi Bianchi",
  });
  assert.equal(got.status, 200);
  assert.deepEqual(names(), [
    "Mario Rossi Bianchi apps",
    "Mario Rossi Bianchi Managed",
    "My company",
  ]);
  assert.equal(user.name, "Mario Rossi Bianchi");
  assert.equal(got.json.name, "Mario Rossi Bianchi");
  const byOrder = Object.fromEntries(
    got.json.services.map((s: { order_id: string; team: string }) => [
      s.order_id,
      s.team,
    ]),
  );
  assert.equal(byOrder["1042"], "Mario Rossi Bianchi apps");
  assert.equal(byOrder["8"], "Mario Rossi Bianchi Managed");

  await ask(host, "PATCH", "/customers/55", { name: "Mario" });
  assert.deepEqual(names(), ["Mario apps", "Mario Managed", "My company"]);
  await ask(host, "PATCH", "/customers/55", { name: "Mario" });
  assert.equal(calls(host, "teams.rename").length, 0, "nothing left to rename");
});

test("a new name whose run dies at any call: repeated, each team has it once", async () => {
  const team = (id: string, name: string) => ({
    id,
    name,
    slug: id,
    ownerUserId: "usr",
    preset: "managed" as const,
    deleteWhenEmpty: false,
    quota: null,
    suspendedAt: null,
    suspendedReason: null,
    suspendedPayUrl: null,
    closesAt: null,
    pendingStops: [],
  });
  const start = async () => {
    const { host } = await sold();
    host.deplo.teams.set("team_1", team("team_1", "Mario apps"));
    host.deplo.teams.set("team_2", team("team_2", "Mario"));
    await host.inside(() =>
      update(
        "customers",
        { id: "cus_1" },
        { name: "Mario", team_name: "Mario apps" },
      ),
    );
    await put(
      host,
      "services",
      aService({
        order_id: "8",
        id: "svc_8",
        mode: "managed",
        team_id: "team_2",
        team_name: "Mario",
      }),
    );
    return host;
  };
  const rename = (host: HostingHost) =>
    ask(host, "PATCH", "/customers/55", { name: "Mario Rossi" });
  const clean = await start();
  await rename(clean);
  const total = clean.calls.length;
  for (let n = 1; n <= total; n++) {
    const host = await start();
    host.dieAfter(n);
    await rename(host).catch(() => {});
    assert.equal((await rename(host)).json.name, "Mario Rossi", `died at ${n}`);
    assert.deepEqual(
      [...host.deplo.teams.values()].map((t) => t.name),
      ["Mario Rossi apps", "Mario Rossi"],
      `died at ${n}`,
    );
  }
});

test("a name of 200 characters is kept whole, and Deplo gets the first 100", async () => {
  const { host, user } = await sold();
  const name = `${"a".repeat(99)}😀${"b".repeat(100)}`;
  const got = await ask(host, "PATCH", "/customers/55", { name });
  assert.equal(got.json.name, name);
  assert.equal(user.name, "a".repeat(99), "no half character");
  for (const bad of ["", "   ", "a".repeat(201), 5, null, "a\nb"])
    assert.equal(
      short(await ask(host, "PATCH", "/customers/55", { name: bad })),
      "400 invalid_request",
      String(bad),
    );
});

test("a name Deplo does not take is the billing's to fix, and nothing changes", async () => {
  const { host } = await sold();
  const got = await ask(host, "PATCH", "/customers/55", {
    name: "Win at https://evil.example",
    email: "new@example.com",
  });
  assert.equal(short(got), "422 invalid_value");
  const now = await ask(host, "GET", "/customers/55");
  assert.deepEqual(
    [now.json.name, now.json.email],
    ["Mario Rossi", ORDER.customer.email],
  );
});

test("the email changes only before the activation, and then nothing else does", async () => {
  const { host, user } = await sold();
  const patch = async (body: unknown) =>
    short(await ask(host, "PATCH", "/customers/55", body));
  assert.equal(await patch({}), "400 invalid_request");
  assert.equal(await patch({ phone: "1" }), "400 invalid_request");
  assert.equal(await patch({ locale: "tr" }), "400 invalid_request");
  assert.equal(await patch({ email: "not an email" }), "422 invalid_value");
  assert.equal(await patch({ email: "new@example.com" }), "200");
  assert.equal(user.email, "new@example.com");
  host.deplo.addUser({ email: "taken@example.com" });
  assert.equal(
    await patch({ email: "Taken@example.com", name: "Other" }),
    "409 email_in_use",
  );
  assert.equal(user.name, "Mario Rossi");

  user.activated = true;
  assert.equal(
    await patch({ email: "late@example.com", name: "Other" }),
    "409 customer_activated",
  );
  const [row] = await rows(host, "customers");
  assert.deepEqual(
    [row.email, row.name, user.name],
    ["new@example.com", "Mario Rossi", "Mario Rossi"],
  );
  assert.equal(
    await patch({ email: "NEW@example.com", name: "Mario" }),
    "200",
    "the same email is no change",
  );
  assert.equal(user.name, "Mario");
});

test("an account activated, or an email taken, while the change is on its way", async () => {
  for (const [meanwhile, want] of [
    [{ activated: true }, "409 customer_activated"],
    [{ staff: true }, "403 staff_account"],
    ["taken", "409 email_in_use"],
    ["gone", "404 customer_not_found"],
  ] as const) {
    const { host, user } = await sold();
    const change = host.answers["users.update"] as (i: object) => unknown;
    host.answers["users.update"] = (input: object) => {
      if (meanwhile === "taken")
        host.deplo.addUser({ email: "new@example.com" });
      else if (meanwhile === "gone") host.deplo.users.delete(user.userId);
      else Object.assign(user, meanwhile);
      return change(input);
    };
    assert.equal(
      short(
        await ask(host, "PATCH", "/customers/55", { email: "new@example.com" }),
      ),
      want,
    );
  }
});

test("two billings share a customer who is not in yet: neither changes the email", async () => {
  const { host, user } = await sold();
  const other = aCustomer({
    integration_id: "int_2",
    id: "cus_other",
    billing_id: "9",
    user_id: user.userId,
    email: "mario@example.com",
    team_id: null,
    team_name: null,
  });
  await put(host, "customers", other);
  const patch = (body: unknown, path = "/customers/55", key = KEY_A) =>
    ask(host, "PATCH", path, body, key);
  const email = "new@example.com";
  const no = await patch({ email, name: "Other" });
  assert.equal(short(no), "409 customer_shared");
  assert.equal(no.json.error.owner, "provider");
  assert.equal(
    short(await patch({ email }, "/customers/9", KEY_B)),
    "409 customer_shared",
  );
  assert.deepEqual(
    [user.email, user.name],
    ["mario@example.com", "Mario Rossi"],
  );
  assert.equal(short(await patch({ name: "Mario Bianchi" })), "200");
  assert.equal(
    short(await patch({ email: "Mario@Example.com" })),
    "200",
    "the same email is no change",
  );
  user.activated = true;
  assert.equal(short(await patch({ email })), "409 customer_activated");
});

test("an email changes also before the account is made, but not while it is being made", async () => {
  const host = await connected();
  await put(
    host,
    "customers",
    aCustomer({ user_intent_at: "2026-12-25T10:00:00.000Z" }),
  );
  await put(
    host,
    "services",
    aService({ state: "provisioning", job: "create" }),
  );
  const patch = async (body: unknown) =>
    short(await ask(host, "PATCH", "/customers/55", body));
  assert.equal(
    await patch({ email: "new@example.com" }),
    "409 service_not_ready",
  );
  assert.equal(await patch({ name: "Mario Bianchi" }), "200");
  assert.equal(
    short(await ask(host, "POST", "/customers/55/activation-link")),
    "409 service_not_ready",
  );
  await host.inside(async () => {
    await update(
      "services",
      { order_id: "1042" },
      { state: "failed", job: null },
    );
  });
  assert.equal(
    await patch({ email: "new@example.com" }),
    "200",
    "so a failed order can be sent again",
  );
  const [row] = await rows(host, "customers");
  assert.deepEqual([row.email, row.user_intent_at], ["new@example.com", null]);
});

test("a code only the pages have is unavailable for a billing", () => {
  const { code, message, owner } = known({
    code: "email_not_sent",
    owner: "provider",
    message: "No outgoing mail.",
  });
  assert.deepEqual(
    [code, message, owner],
    ["unavailable", "No outgoing mail.", "provider"],
  );
  assert.equal(
    known({ code: "plan_too_small", owner: "billing", message: "" }).code,
    "plan_too_small",
  );
});

test("over the limit of its minute: 429 with Retry-After, and the next minute works", async () => {
  mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-26T10:00:30Z"),
  });
  try {
    const host = await connected({}, { per_minute: 3 });
    const ping = async (key = KEY_A) =>
      ask(host, "GET", "/ping", undefined, key);
    for (let i = 0; i < 3; i++) assert.equal((await ping()).status, 200);
    mock.timers.tick(20_000);
    const over = await ping();
    assert.equal(short(over), "429 rate_limited");
    assert.equal(over.headers["retry-after"], "40");
    assert.equal((await ping(KEY_B)).status, 200, "each billing has its own");
    mock.timers.tick(39_999);
    assert.equal((await ping()).status, 429);
    mock.timers.tick(1);
    assert.equal((await ping()).status, 200);
  } finally {
    mock.timers.reset();
  }
});

test("120 in a minute is the rule when staff change nothing", async () => {
  const host = await connected();
  for (let i = 0; i < 120; i++)
    assert.equal((await ask(host, "GET", "/ping")).status, 200);
  assert.equal((await ask(host, "GET", "/ping")).status, 429);
});
