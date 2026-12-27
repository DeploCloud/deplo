import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mock, test } from "node:test";
import {
  hmacHex,
  randomId,
  randomSecret,
  sameText,
  sha256,
} from "../src/shared/crypto";
import { budget } from "../src/shared/host";
import { logRequest, logStaff } from "../src/shared/log";
import { queueCallback } from "../src/shared/outbox";
import { loadPanel, soldBy, toApiService } from "../src/shared/service";
import {
  all,
  claim,
  insert,
  one,
  release,
  remove,
  settings,
  update,
  writeKv,
} from "../src/shared/store";
import type { ProductRow, ServiceRow, State } from "../src/shared/types";
import { DeploError } from "@deplocloud/sdk/test";
import { connected, KEY_A } from "./api-helpers";
import { problems } from "./contract";
import { aCustomer, anIp, aProduct, aService, billing, hosting } from "./host";

const KEY = { integration_id: "int_1", order_id: "1042" };

test("a full storage is not a key that is taken: what could not be written says so", async () => {
  const host = hosting();
  await host.inside(async () => {
    const rows = {
      products: aProduct(),
      customers: aCustomer(),
      services: aService(),
      service_ips: anIp(),
    };
    host.full = true;
    for (const [table, row] of Object.entries(rows))
      await assert.rejects(insert(table as "products", row as ProductRow), {
        code: "CONFLICT",
      });
    host.full = false;
    for (const [table, row] of Object.entries(rows))
      assert.ok(await insert(table as "products", row as ProductRow));
    host.full = true;
    for (const [table, row] of Object.entries(rows))
      assert.equal(await insert(table as "products", row as ProductRow), false);
    await assert.rejects(queueCallback(aService(), "service.deleted", "x"), {
      code: "CONFLICT",
    });
  });
});

test("claim: of two callers one gets the token, and an expired lease is taken over", async () => {
  const host = hosting();
  await host.inside(async () => {
    await insert("services", aService());
    const got = await Promise.all([
      claim("services", KEY),
      claim("services", KEY),
    ]);
    assert.equal(got.filter(Boolean).length, 1);
    mock.timers.enable({ apis: ["Date"], now: Date.now() + 59_000 });
    try {
      assert.equal(await claim("services", KEY), null);
      mock.timers.tick(2_000);
      const next = await claim("services", KEY);
      assert.ok(next && !got.includes(next));
    } finally {
      mock.timers.reset();
    }
  });
});

test("release with a token that is no longer ours writes nothing", async () => {
  const host = hosting();
  await host.inside(async () => {
    await insert("services", aService());
    const token = await claim("services", KEY);
    assert.ok(token);
    assert.equal(
      await release("services", KEY, "another", { state: "failed" }),
      false,
    );
    assert.equal((await one("services", KEY))?.state, "active");
    assert.equal(
      await release("services", KEY, token, { state: "suspended" }),
      true,
    );
    const row = await one("services", KEY);
    assert.equal(row?.state, "suspended");
    assert.equal(row?.lease_token, null);
    assert.ok(await claim("services", KEY), "it is free again");
    assert.equal(
      await release("services", KEY, token, { state: "failed" }),
      false,
    );
  });
});

test("a row that exists is not written twice, and another fault is thrown", async () => {
  const host = hosting();
  await host.inside(async () => {
    assert.equal(await insert("customers", aCustomer()), true);
    assert.equal(
      await insert("customers", aCustomer({ name: "Other" })),
      false,
    );
    assert.equal((await all("customers")).length, 1);
    assert.equal(
      (await one("customers", { id: "cus_1" }))?.name,
      "Mario Rossi",
    );
    await assert.rejects(
      insert("customers", { ...aCustomer(), nope: 1 } as never),
      { code: "BAD_INPUT" },
    );
  });
});

test("settings fall back to their defaults one by one", async () => {
  await hosting().inside(async () => {
    assert.deepEqual(await settings(), {
      maxWaitMinutes: 10,
      requestLogMonths: 12,
      staffLogMonths: 24,
    });
    await writeKv("settings", { maxWaitMinutes: 20 });
    assert.equal((await settings()).maxWaitMinutes, 20);
    assert.equal((await settings()).staffLogMonths, 24);
  });
});

test("queueCallback twice with the same cause leaves one row", async () => {
  const host = hosting();
  await host.inside(async () => {
    const service = aService();
    await insert("customers", aCustomer());
    await insert("service_ips", anIp());
    await queueCallback(service, "service.ready", "2026-12-25");
    await queueCallback(service, "service.ready", "2026-12-25");
    assert.equal((await all("callbacks")).length, 1);
    await queueCallback(service, "service.ready", "2026-12-26");
    await queueCallback(service, "service.usage_warning", "2026-12-26", {
      warning: { resource: "disk", used_mb: 900, sold_mb: 1024 },
    });
    const rows = await all("callbacks");
    assert.equal(rows.length, 3);
    for (const r of rows) {
      const body = JSON.parse(r.body);
      assert.equal(body.id, r.id);
      assert.equal(r.state, "queued");
      assert.equal(
        Date.parse(r.expires_at) - Date.parse(r.created_at),
        24 * 3600_000,
      );
      assert.deepEqual(
        problems(
          r.type === "service.ready"
            ? "ServiceReadyEvent"
            : "UsageWarningEvent",
          body,
        ),
        [],
      );
    }
  });
});

test("the hashes are the ones node:crypto makes, and ids do not repeat", async () => {
  const text = "perché €";
  assert.equal(
    await sha256(text),
    createHash("sha256").update(text).digest("hex"),
  );
  assert.equal(
    await hmacHex("key", text),
    createHmac("sha256", "key").update(text).digest("hex"),
  );
  assert.match(randomId("svc"), /^svc_[0-9a-f]{32}$/);
  assert.match(randomSecret(), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(randomSecret(), randomSecret());
});

test("sameText is right on equal, different and shorter text", () => {
  assert.equal(sameText("abc", "abc"), true);
  assert.equal(sameText("", ""), true);
  assert.equal(sameText("abc", "abd"), false);
  assert.equal(sameText("abc", "ab"), false);
  assert.equal(sameText("ab", "abc"), false);
  assert.equal(sameText("", "\0"), false);
});

test("soldBy adds the extras, and dedicated_ips replaces the shared IP of a single app", () => {
  const product = aProduct({
    addons_json: '["memory_mb","backup_gb","dedicated_ips"]',
  });
  const sold = (p: ProductRow, addons: object) => {
    const r = soldBy(p, addons);
    assert.ok(r.ok, r.ok ? "" : r.error.message);
    return r.value;
  };
  const plain = sold(product, {});
  assert.equal(plain.memory_mb, 2048);
  assert.equal(plain.backup_gb, null);
  assert.deepEqual([plain.ip_kind, plain.ip_count], ["shared", 1]);
  const more = sold(product, {
    memory_mb: 1024,
    backup_gb: 5,
    dedicated_ips: 1,
  });
  assert.equal(more.memory_mb, 3072);
  assert.equal(more.backup_gb, 5);
  assert.deepEqual([more.ip_kind, more.ip_count], ["dedicated", 1]);
  const managed = aProduct({
    mode: "managed",
    ip_kind: "dedicated",
    ip_count: 1,
    addons_json: '["dedicated_ips"]',
  });
  assert.equal(sold(managed, { dedicated_ips: 2 }).ip_count, 3);
});

test("soldBy refuses an extra the product does not sell and a quantity that is no quantity", () => {
  const code = (addons: object) => {
    const r = soldBy(aProduct({ addons_json: '["memory_mb"]' }), addons);
    return r.ok ? "sold" : `${r.error.owner} ${r.error.code}`;
  };
  assert.equal(code({ disk_gb: 1 }), "provider addon_not_available");
  assert.equal(code({ toString: 1 }), "provider addon_not_available");
  for (const n of [0, -1, 1.5, "1", null, 2 ** 31])
    assert.equal(code({ memory_mb: n }), "billing invalid_value", String(n));
});

const inState: Record<State, Partial<ServiceRow>> = {
  provisioning: { app_id: null, app_name: null, url: null, ready_at: null },
  active: {},
  suspended: { suspended_at: "2026-12-26T10:00:00.000Z" },
  closing: {
    suspended_at: "2026-12-26T10:00:00.000Z",
    delete_after: "2027-01-02T10:00:00.000Z",
  },
  deleted: { deleted_at: "2027-01-02T10:00:00.000Z", team_id: null },
  failed: {
    ready_at: null,
    error_code: "unavailable",
    error_message: "The App did not start.",
    error_owner: "provider",
  },
};

test("toApiService matches schemas.yaml in every state", async () => {
  await hosting().inside(async () => {
    for (const [state, change] of Object.entries(inState)) {
      const s = aService({ state: state as State, ...change });
      const api = toApiService(s, aCustomer(), [
        anIp({ address: "203.0.113.11", main: false }),
        anIp(),
      ]);
      assert.deepEqual(problems("Service", api), [], state);
      assert.equal(api.customer_id, "55", "the billing's number, not ours");
      assert.equal(api.ips[0].address, "203.0.113.10", "the main one first");
      assert.equal(api.error !== null, state === "failed");
      assert.equal(api.team, state === "deleted" ? null : "Mario Rossi apps");
      assert.equal(
        api.staff_url,
        "https://panel.example.com/extensions/hosting/customers?customer=cus_1",
      );
    }
    const managed = toApiService(
      aService({
        mode: "managed",
        team_id: "team_2",
        team_name: "Mario Rossi",
        app_id: null,
        app_name: null,
        url: null,
      }),
      aCustomer(),
      [],
    );
    assert.deepEqual(problems("Service", managed), []);
    assert.equal(managed.team, "Mario Rossi", "its own team, not the Apps'");
  });
});

test("staff_url follows the panel's address", async () => {
  const host = hosting();
  const url = () => toApiService(aService(), aCustomer(), []).staff_url;
  host.deplo.settings.panelUrl = "https://deploy.example.org:8443";
  await host.inside(async () => {
    assert.match(url(), /^https:\/\/deploy\.example\.org:8443\/extensions\//);
    host.deplo.settings.panelUrl = "https://panel.example.com";
    await loadPanel();
    assert.match(url(), /^https:\/\/panel\.example\.com\/extensions\//);
  });
});

test("a handler that throws becomes a value, and the text has no secret", async () => {
  const secret = "dhk_1a2b3c4d_topsecret";
  const lines: string[] = [];
  const log = mock.method(console, "error", (...a: unknown[]) => {
    lines.push(a.join(" "));
  });
  try {
    const host = await connected();
    host.answers["hosting.settings.write"] = () => {
      throw new DeploError("UNAVAILABLE", `no ${secret}`);
    };
    const fn = await host.call<{ ok: boolean; error: { code: string } }>(
      "customers.list",
      { page: 0 },
    );
    assert.equal(fn.ok, false);
    assert.equal(fn.error.code, "unavailable");
    const hook = await billing(host, "GET", "/ping", undefined, KEY_A);
    assert.equal(hook.status, 503);
    assert.deepEqual(problems("Error", hook.json), []);
    await host.schedule("reconcile");
    await host.event("deployment.failed", { appId: "app_1" });
    const seen = [JSON.stringify(fn), JSON.stringify(hook), ...lines].join(
      "\n",
    );
    assert.ok(!seen.includes(secret), seen);
    assert.ok(lines.some((l) => l.includes("customers.list")));
  } finally {
    log.mock.restore();
  }
});

test("over the calls of a minute the billing is told when to come back", async () => {
  const host = await connected();
  host.answers["hosting.settings.write"] = () => {
    throw new DeploError("RATE_LIMITED", "too many calls");
  };
  const { status, headers, json } = await billing(
    host,
    "GET",
    "/ping",
    undefined,
    KEY_A,
  );
  assert.equal(status, 503);
  assert.equal(json.error.code, "unavailable");
  assert.ok(Number(headers["retry-after"]) > 0);
});

test("the staff log takes who clicked, or nobody, and a failed write is swallowed", async () => {
  const host = hosting();
  await host.inside(async () => {
    await logStaff(undefined, "services.lifecycle", "svc_1", "suspend");
    await logStaff(
      { userId: "usr_1", name: "Anna", permissions: [] },
      "abuse.search",
      null,
    );
    const rows = await all("staff_actions");
    assert.deepEqual(
      rows.map((r) => [r.user_id, r.user_name, r.action, r.detail]),
      [
        [null, null, "services.lifecycle", "suspend"],
        ["usr_1", "Anna", "abuse.search", null],
      ],
    );
  });
  host.breakStorage("full");
  await host.inside(() => logStaff(undefined, "x", null));
  await host.inside(() =>
    logRequest({ method: "GET", path: "/ping", status: 200 }),
  );
});

test("requests with the same id are counted in one row", async () => {
  await hosting().inside(async () => {
    const read = { id: "hour-1", method: "GET", path: "/ping", status: 200 };
    for (let i = 0; i < 3; i++) await logRequest(read);
    await logRequest({ method: "POST", path: "/services", status: 202 });
    const rows = await all(
      "billing_requests",
      {},
      { orderBy: [{ column: "count" }] },
    );
    assert.deepEqual(
      rows.map((r) => r.count),
      [1, 3],
    );
  });
});

test("budget counts down and never below zero", () => {
  mock.timers.enable({ apis: ["Date"], now: 0 });
  try {
    const b = budget();
    assert.equal(b.has(6_000), true);
    mock.timers.tick(4_000);
    assert.equal(b.left(), 5_000);
    assert.equal(b.has(6_000), false);
    mock.timers.tick(20_000);
    assert.equal(b.left(), 0);
  } finally {
    mock.timers.reset();
  }
});

test("an update that finds nothing says so", async () => {
  await hosting().inside(async () => {
    assert.equal(await update("services", KEY, { state: "failed" }), 0);
  });
});

test("a filter with a missing value is refused, not dropped", async () => {
  await hosting().inside(async () => {
    const id = undefined;
    await assert.rejects(() => one("customers", { id }), /no value for id/);
    await assert.rejects(() => remove("customers", { id }), /no value for id/);
    await assert.rejects(
      () => update("customers", { id }, { name: "x" }),
      /no value for id/,
    );
  });
});
