import assert from "node:assert/strict";
import { test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { insert } from "../src/shared/store";
import type { Page, Result, ServiceRow, State } from "../src/shared/types";
import {
  opsOf,
  type ServiceDetail,
  type ServiceListed,
} from "../src/staff/services";
import { anIp, aService, hosting } from "./host";
import { actions, codeOf, good, seed } from "./staff-fixtures";

test("the list pages by 50, newest first, with the customer's name", async () => {
  const host = hosting();
  await seed(host, { services: Array.from({ length: 51 }, () => ({})) });
  const first = good(
    await host.call<Result<Page<ServiceListed>>>("services.list", { page: 0 }),
  );
  assert.equal(first.rows.length, 50);
  assert.equal(first.more, true);
  assert.equal(first.rows[0].id, "svc_51");
  assert.equal(first.rows[0].customer_name, "Mario Rossi");
  const last = good(
    await host.call<Result<Page<ServiceListed>>>("services.list", { page: 1 }),
  );
  assert.deepEqual([last.rows.map((r) => r.id), last.more], [["svc_1"], false]);
});

test("fifty services of fifty customers stay under the calls of a run", async () => {
  const host = hosting();
  const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
  await seed(host, {
    customers: fifty.map((n) => ({ name: `Customer ${n}` })),
    services: fifty.map((n) => ({ customer_id: `cus_${n}` })),
  });
  const { rows } = good(
    await host.call<Result<Page<ServiceListed>>>("services.list", {
      page: 0,
      search: "n8n",
    }),
  );
  assert.equal(new Set(rows.map((r) => r.customer_name)).size, 50);
  assert.ok(host.calls.length < 70, `${host.calls.length} calls`);
});

test("it filters by state and finds by order, product, app and domain; % is a letter", async () => {
  const host = hosting();
  await seed(host, {
    services: [
      { state: "failed", app_name: null },
      { product_name: "Shop 100%", app_name: "shop" },
      { domain: "Acme.example.com" },
      { product_name: "Shop 100 plus", app_name: "under_score" },
    ],
  });
  const find = async (input: object) =>
    good(
      await host.call<Result<Page<ServiceListed>>>("services.list", {
        page: 0,
        ...input,
      }),
    )
      .rows.map((r) => r.id)
      .sort();
  assert.deepEqual(await find({ state: "failed" }), ["svc_1"]);
  assert.deepEqual(await find({ search: "1044" }), ["svc_3"]);
  assert.deepEqual(await find({ search: " acme " }), ["svc_3"]);
  assert.deepEqual(await find({ search: "100%" }), ["svc_2"]);
  assert.deepEqual(await find({ search: "r_s" }), ["svc_4"]);
  assert.deepEqual(await find({ search: "\\" }), []);
  assert.deepEqual(await find({ search: "shop", state: "failed" }), []);
  assert.deepEqual(await find({ search: "   " }), await find({}));
});

test("the detail holds what the page needs, and opens when the use cannot be read", async () => {
  const host = hosting();
  await seed(host, { services: [{}] });
  await host.inside(() => insert("service_ips", anIp()));
  const d = good(
    await host.call<Result<ServiceDetail>>("services.read", { id: "svc_1" }),
  );
  assert.equal(d.service.order_id, "1042");
  assert.equal(d.customer?.name, "Mario Rossi");
  assert.deepEqual(
    d.ips.map((i) => i.address),
    ["203.0.113.10"],
  );
  assert.equal(d.usage?.order_id, "1042");
  assert.equal(d.graceDays, 7);
  assert.equal(d.server, "server-1");
  assert.deepEqual(d.may, { manage: true, customers: true });
  assert.equal(
    codeOf(await host.call("services.read", { id: "nope" })),
    "service_not_found",
  );
  const reader = good(
    await host.call<Result<ServiceDetail>>(
      "services.read",
      { id: "svc_1" },
      { permissions: ["ext.hosting.view_services"] },
    ),
  );
  assert.deepEqual(reader.may, { manage: false, customers: false });
});

test("what is internal of a service never leaves the worker, nor an email for who may not see it", async () => {
  const host = hosting();
  const kept = {
    request_hash: "SECRET-hash",
    lease_token: "SECRET-lease",
    pay_url: "https://billing.example.com/SECRET",
    job_json: '{"attempt":"SECRET"}',
  };
  await seed(host, {
    services: [kept, { ...kept, state: "failed" }, kept, kept],
  });
  for (const [fn, input] of [
    ["services.list", { page: 0 }],
    ["services.read", { id: "svc_1" }],
    ["customers.read", { id: "cus_1" }],
    ["services.lifecycle", { serviceId: "svc_1", op: "suspend" }],
    ["customers.lifecycle", { serviceId: "svc_3", op: "suspend" }],
    ["services.retry", { id: "svc_2" }],
    ["services.move", { id: "svc_4", serverId: "srv_2" }],
  ] as const) {
    const r = await host.call<Result<unknown>>(fn, input);
    const said = JSON.stringify(good(r));
    assert.doesNotMatch(said, /SECRET|lease|checked_at/, fn);
    if (fn.startsWith("services."))
      assert.doesNotMatch(said, /mario@example\.com/, fn);
  }
});

test("the servers to move to: on, accepted, another one, with room for all the customer has", async () => {
  const host = hosting();
  await seed(host, { services: [{ memory_mb: 2048 }] });
  const add = (serverId: string, change: object) =>
    host.deplo.servers.push({
      serverId,
      name: serverId,
      size: { cpuMillis: 8000, memoryMb: 4096, diskGb: 200 },
      online: true,
      sharedUserIds: false,
      accepted: false,
      ...change,
    });
  add("srv_off", { online: false });
  add("srv_small", { size: { cpuMillis: 8000, memoryMb: 1024, diskGb: 200 } });
  add("srv_slow", { size: { cpuMillis: 500, memoryMb: 4096, diskGb: 200 } });
  add("srv_unknown", { size: null });
  add("srv_shared", { sharedUserIds: true });
  add("srv_accepted", { sharedUserIds: true, accepted: true });
  const rooms = async () =>
    good(
      await host.call<Result<ServiceDetail>>("services.read", { id: "svc_1" }),
    ).rooms.map((r) => r.id);
  assert.deepEqual(await rooms(), ["srv_2", "srv_accepted"]);

  // Deplo counts the whole team on every server it uses, so its other App moves the need too.
  await host.inside(async () => {
    await insert(
      "services",
      aService({ id: "svc_2", order_id: "2", memory_mb: 3000 }),
    );
    await insert(
      "services",
      aService({
        id: "svc_3",
        order_id: "3",
        memory_mb: 9000,
        state: "failed",
      }),
    );
  });
  assert.deepEqual(await rooms(), ["srv_2"]);
  await host.inside(() =>
    insert(
      "services",
      aService({ id: "svc_4", order_id: "4", server_id: "srv_small" }),
    ),
  );
  assert.deepEqual(
    await rooms(),
    ["srv_2", "srv_small"],
    "where another App of the team is, its quota is already counted",
  );
});

test("a move is only for a single app that works, to a server with room", async () => {
  const host = hosting();
  await seed(host, {
    services: [
      {},
      { mode: "managed", team_id: "team_9", app_id: null },
      { state: "suspended" },
      { job: "move" },
      { memory_mb: 99_999, team_id: "team_8" },
      { job: "plan" },
    ],
  });
  const move = async (id: string, serverId = "srv_2") =>
    codeOf(await host.call("services.move", { id, serverId }));
  assert.equal(await move("svc_1", "srv_9"), "server_not_found");
  assert.equal(await move("svc_1", "srv_1"), "no_capacity");
  assert.equal(await move("svc_2"), "only_single_apps");
  assert.equal(await move("svc_3"), "not_in_this_state");
  assert.equal(await move("svc_4"), "service_moving");
  assert.equal(await move("svc_5"), "no_capacity");
  assert.equal(await move("svc_6"), "not_in_this_state");
  assert.equal(await move("nope"), "service_not_found");
  host.deplo.servers[1].online = false;
  assert.equal(await move("svc_1"), "server_unreachable");
  assert.deepEqual(await actions(host), [], "a refusal is not an action");
  host.deplo.servers[1].online = true;
  assert.equal(await move("svc_1"), "ok");
  assert.deepEqual(
    (await actions(host)).map((a) => [a.action, a.target, a.detail]),
    [["services.move", "n8n Small (1042)", "server-2"]],
  );
});

const STATES: State[] = [
  "provisioning",
  "active",
  "suspended",
  "closing",
  "deleted",
  "failed",
];
const OPS = ["suspend", "reactivate", "close", "cancel_close"] as const;
const TABLE = {
  suspend:
    "service_not_ready ok not_in_this_state service_closed service_closed service_failed",
  reactivate:
    "service_not_ready not_in_this_state ok service_closed service_closed service_failed",
  close: "service_not_ready ok ok service_closed service_closed service_failed",
  cancel_close:
    "service_not_ready service_not_closing service_not_closing ok service_closed service_failed",
};

test("an operation the state does not allow is a refusal in words", async () => {
  for (const op of OPS) {
    const expected = TABLE[op].split(" ");
    for (const [i, state] of STATES.entries()) {
      for (const fn of ["services.lifecycle", "customers.lifecycle"]) {
        const host = hosting();
        await seed(host, { services: [{ state }] });
        assert.equal(
          codeOf(await host.call(fn, { serviceId: "svc_1", op })),
          expected[i],
          `${fn} ${op} ${state}`,
        );
        assert.equal(
          (await actions(host)).length,
          expected[i] === "ok" ? 1 : 0,
        );
      }
      assert.equal(
        opsOf({ state, job: null }).includes(op),
        expected[i] === "ok",
        "the page shows a button only for what works",
      );
    }
  }
});

test("while it moves nothing else is done to it, and an unknown operation is refused", async () => {
  const host = hosting();
  await seed(host, { services: [{ job: "move" }, {}] });
  assert.deepEqual(opsOf({ state: "active", job: "move" }), []);
  for (const op of OPS)
    assert.equal(
      codeOf(await host.call("services.lifecycle", { serviceId: "svc_1", op })),
      "service_moving",
    );
  for (const op of ["delete", "constructor", undefined])
    assert.equal(
      codeOf(await host.call("services.lifecycle", { serviceId: "svc_2", op })),
      "invalid_request",
    );
});

test("what Deplo refuses is not written down as done", async () => {
  const no = () => {
    throw new DeploError("BAD_INPUT", "Not this one.");
  };
  const host = hosting({ "apps.suspend": no });
  await seed(host, { services: [{}] });
  for (const fn of ["services.lifecycle", "customers.lifecycle"])
    assert.notEqual(
      codeOf(await host.call(fn, { serviceId: "svc_1", op: "suspend" })),
      "ok",
      fn,
    );
  assert.deepEqual(await actions(host), []);
});

test("only a failed creation is tried again, and it is written who did", async () => {
  const host = hosting();
  await seed(host, {
    services: [{ state: "failed", team_id: null, app_id: null }, {}],
  });
  const r = await host.call<Result<ServiceRow>>(
    "services.retry",
    { id: "svc_1" },
    { userId: "usr_9", name: "Anna" },
  );
  assert.notEqual(good(r).state, "failed");
  assert.equal(
    codeOf(await host.call("services.retry", { id: "svc_2" })),
    "not_in_this_state",
  );
  const [row, ...more] = await actions(host);
  assert.equal(more.length, 0);
  assert.deepEqual(
    [row.user_id, row.user_name, row.action, row.target],
    ["usr_9", "Anna", "services.retry", "n8n Small (1042)"],
  );
});

test("a call with no id finds nothing: it never acts on the first row there is", async () => {
  const host = hosting();
  await seed(host, { services: [{ state: "failed" }, {}] });
  for (const [fn, input, code] of [
    ["services.read", {}, "service_not_found"],
    ["services.retry", { id: null }, "service_not_found"],
    ["services.move", { serverId: "srv_2" }, "service_not_found"],
    ["services.lifecycle", { op: "close" }, "service_not_found"],
    ["customers.lifecycle", { op: "close" }, "service_not_found"],
    ["customers.read", {}, "customer_not_found"],
    ["customers.send_link", {}, "customer_not_found"],
    ["customers.link_user", { email: "a@example.com" }, "customer_not_found"],
    ["customers.export", { id: { ne: "" } }, "customer_not_found"],
  ] as const)
    assert.equal(codeOf(await host.call(fn, input)), code, fn);
  assert.deepEqual(await actions(host), []);
});

test("a service whose team Deplo no longer has still opens", async () => {
  const host = hosting({
    "usage.read": () => {
      throw new DeploError("NOT_FOUND", "No such team.");
    },
  });
  await seed(host, { services: [{ customer_id: "cus_gone" }] });
  const d = good(
    await host.call<Result<ServiceDetail>>("services.read", { id: "svc_1" }),
  );
  assert.equal(d.customer, null);
  assert.equal(d.service.id, "svc_1");
});

test("what a suspension could not stop yet is named, of this service alone", async () => {
  const host = hosting();
  await seed(host, {
    services: [
      { state: "suspended" },
      { state: "suspended" },
      { mode: "managed", state: "closing", team_id: "team_9", app_id: null },
      {},
    ],
  });
  host.deplo.apps.get("app_1")!.pendingStops = ["n8n"];
  host.deplo.teams.get("team_9")!.pendingStops = ["shop", "orders-db"];
  const pending = async (id: string) =>
    good(await host.call<Result<ServiceDetail>>("services.read", { id }))
      .pending;
  assert.deepEqual(await pending("svc_1"), ["n8n"]);
  assert.deepEqual(await pending("svc_2"), []);
  assert.deepEqual(await pending("svc_3"), ["shop", "orders-db"]);
  assert.deepEqual(await pending("svc_4"), []);
});
