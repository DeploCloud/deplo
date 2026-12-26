import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { afterEach, beforeEach, mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { runCallbacks, testCallback } from "../src/callbacks";
import { budget, type Output } from "../src/shared/host";
import { queueCallback } from "../src/shared/outbox";
import { all, insert, one, update } from "../src/shared/store";
import type {
  CallbackRow,
  IntegrationRow,
  ServiceRow,
} from "../src/shared/types";
import { openapi, problems } from "./contract";
import {
  aCustomer,
  anIp,
  aService,
  type HostingHost,
  hosting,
  utc,
} from "./host";

const START = Date.parse("2026-12-26T10:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LINK = "https://panel.example.com/activate/one-time-token";

beforeEach(() => mock.timers.enable({ apis: ["Date"], now: START }));
afterEach(() => mock.timers.reset());

const anIntegration = (
  change: Partial<IntegrationRow> = {},
): IntegrationRow => ({
  id: "int_1",
  name: "Main billing",
  type: "whmcs",
  key_prefix: "dhk_00000001",
  key_hash: "hash",
  callback_secret: "s".repeat(43),
  allowed_ips_json: "[]",
  per_minute: 120,
  callback_url:
    "https://billing.example.com/modules/servers/deplo/callback.php",
  activation_by: "deplo",
  window_start: new Date(START).toISOString(),
  window_count: 0,
  last_seen_at: null,
  callback_failed_at: null,
  disabled_at: null,
  created_at: new Date(START).toISOString(),
  ...change,
});

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  at: number;
}
type Fetched = Output<"net.fetch">;
const answers = (status: number, body = "", type = "text/plain") => ({
  status,
  headers: { "content-type": type },
  body,
  truncated: false,
});

/** A host whose billings are approved and answer as `reply` says; `sent` is what left Deplo. */
async function world(
  integrations: IntegrationRow[] = [anIntegration()],
  reply: (s: Sent) => Fetched | Promise<Fetched> = () => answers(200, "Done"),
) {
  const sent: Sent[] = [];
  const it = { reply };
  const host = hosting({
    "net.fetch": (i: Omit<Sent, "at">) => {
      const s = { ...i, at: Date.now() };
      sent.push(s);
      return it.reply(s);
    },
  });
  for (const { callback_url } of integrations) {
    const { origin } = new URL(callback_url ?? "https://none.example.com");
    host.deplo.destinations.set(origin, {
      origin,
      private: false,
      approvedAt: "2026-12-26T10:00:00.000Z",
    });
  }
  await host.inside(async () => {
    for (const i of integrations) {
      await insert("integrations", i);
      await insert("customers", aCustomer({ ...ids(i), id: `cus_${i.id}` }));
    }
    await insert("service_ips", anIp());
  });
  return { host, sent, it };
}
const ids = (i: IntegrationRow) => ({ integration_id: i.id });
const serviceOf = (i: string, change: Partial<ServiceRow> = {}) =>
  aService({
    id: `svc_${i}`,
    integration_id: i,
    customer_id: `cus_${i}`,
    ...change,
  });
const queue = (host: HostingHost, i = "int_1", cause = "a", link = LINK) =>
  host.inside(() =>
    queueCallback(serviceOf(i), "service.ready", cause, {
      activation_url: link,
    }),
  );
const rows = (host: HostingHost, where = {}) =>
  host.inside(() => all("callbacks", where)) as Promise<CallbackRow[]>;
const integration = (host: HostingHost, id = "int_1") =>
  host.inside(async () => (await one("integrations", { id }))!);
const run = (host: HostingHost) => host.schedule("callbacks");
const refused = (code: DeploError["code"]) => () => {
  throw new DeploError(code, "The request failed.");
};

/** Callback::signedBy of the WHMCS module, line by line. */
function whmcsAccepts(s: Sent, accessHash: string, now = Date.now()) {
  const signature = s.headers["x-deplo-signature"];
  const found = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature ?? "");
  if (!found || Math.abs(Math.floor(now / 1000) - Number(found[1])) > 300)
    return false;
  const mine = createHmac("sha256", accessHash.trim())
    .update(Buffer.from(`${found[1]}.${s.body}`, "utf8"))
    .digest("hex");
  return timingSafeEqual(Buffer.from(mine), Buffer.from(found[2]));
}

test("the signature is the one openapi.yaml describes, checked with node:crypto", async () => {
  const { host, sent } = await world();
  const name = "Pérez €";
  await host.inside(() =>
    queueCallback(
      serviceOf("int_1", { product_name: name }),
      "service.ready",
      "a",
      { activation_url: LINK },
    ),
  );
  await run(host);
  assert.equal(sent.length, 1);
  const [s] = sent;
  assert.equal(s.method, "POST");
  assert.equal(s.headers["content-type"], "application/json");
  assert.deepEqual(
    problems(
      openapi.components.parameters.Signature.schema,
      s.headers["x-deplo-signature"],
    ),
    [],
  );
  const { callback_secret } = await integration(host);
  assert.ok(whmcsAccepts(s, callback_secret));
  assert.ok(whmcsAccepts(s, `${callback_secret}\n`), "WHMCS trims the field");
  assert.ok(!whmcsAccepts(s, "guess"));
  assert.ok(!whmcsAccepts({ ...s, body: `${s.body} ` }, callback_secret));
  assert.ok(!whmcsAccepts(s, callback_secret, START + 302_000), "too old");
  const event = JSON.parse(s.body);
  assert.deepEqual(problems("ServiceReadyEvent", event), []);
  assert.equal(event.service.product.name, name);
  assert.equal(event.activation_url, LINK);
});

test("a delivered callback is not sent again, and its link is gone", async () => {
  const { host, sent } = await world();
  await queue(host);
  assert.match((await rows(host))[0].body, /one-time-token/);
  await run(host);
  await run(host);
  assert.equal(sent.length, 1);
  const [row] = await rows(host);
  assert.equal(row.state, "delivered");
  assert.equal(row.body, "");
  assert.equal(row.attempts, 1);
  assert.equal(row.last_error, null);
  assert.equal(utc(row.delivered_at), new Date(START).toISOString());
});

test("each attempt has a new signature, the same id and the same body", async () => {
  const { host, sent, it } = await world(undefined, () => answers(500));
  await queue(host);
  const [{ id }] = await rows(host);
  const waits = [1, 2, 5, 15, 30, 60, 60];
  for (const [i, wait] of waits.entries()) {
    await run(host);
    assert.equal(sent.length, i + 1);
    mock.timers.tick(wait * MINUTE - 1000);
    await run(host);
    assert.equal(sent.length, i + 1, `${wait} minutes are not over`);
    mock.timers.tick(1000);
  }
  assert.equal((await rows(host))[0].last_error, "callback_failed: 500");
  it.reply = () => answers(204);
  await run(host);
  assert.equal(new Set(sent.map((s) => s.body)).size, 1);
  assert.equal(JSON.parse(sent[0].body).id, id);
  const signatures = sent.map((s) => s.headers["x-deplo-signature"]);
  assert.equal(new Set(signatures).size, sent.length);
  for (const s of sent)
    assert.ok(whmcsAccepts(s, "s".repeat(43), s.at), "fresh at each attempt");
  assert.equal((await rows(host))[0].state, "delivered");
});

test("a redirect is not a delivery", async () => {
  const { host } = await world(undefined, () => answers(302));
  await queue(host);
  await run(host);
  const [row] = await rows(host);
  assert.equal(row.state, "queued");
  assert.equal(row.last_error, "callback_failed: 302");
});

test("wherever a run dies, the next ones deliver it, always with the same id", async () => {
  const whole = await world();
  await queue(whole.host);
  await run(whole.host);
  const calls = whole.host.calls.length;
  const fetchAt =
    whole.host.calls.findIndex((c) => c.action === "net.fetch") + 1;
  assert.ok(fetchAt > 1 && fetchAt < calls);
  for (let n = 1; n <= calls; n++) {
    const { host, sent } = await world();
    await queue(host);
    host.dieAfter(n);
    await assert.rejects(run(host), { code: "TIMEOUT" });
    await run(host);
    mock.timers.tick(61_000);
    await run(host);
    assert.equal(
      sent.length,
      n === fetchAt ? 2 : 1,
      `the run died at its call ${n}`,
    );
    assert.equal(new Set(sent.map((s) => s.body)).size, 1);
    const [row] = await rows(host);
    assert.deepEqual([row.state, row.body], ["delivered", ""]);
  }
});

test("two runs at once send it once", async () => {
  const { host, sent } = await world();
  for (const cause of ["a", "b", "c"]) await queue(host, "int_1", cause);
  await host.inside(() =>
    Promise.all([runCallbacks(budget()), runCallbacks(budget())]),
  );
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((s) => s.body)).size, 3);
  // One that read the row while the other was sending finds it taken care of.
  const seen = await host.inside(async () => {
    await queueCallback(serviceOf("int_1"), "service.ready", "d");
    let first: Promise<void> | undefined;
    const real = globalThis.__deplo;
    globalThis.__deplo = {
      call: async (action, input) => {
        const read = await real.call(action, input);
        if (
          action === "storage.select" &&
          !first &&
          (input as { table: string }).table === "callbacks"
        ) {
          first = runCallbacks(budget());
          await first;
        }
        return read;
      },
    };
    await runCallbacks(budget());
    return sent.length;
  });
  assert.equal(seen, 4);
});

test("a billing that hangs costs 8 seconds, then one fetch each pause, and the other billing still gets its own", async () => {
  const slow = anIntegration({
    id: "int_0",
    callback_url: "https://slow.example.com/callback",
  });
  let leaving = 5 + 7;
  const { host, sent } = await world([slow, anIntegration()], async (s) => {
    if (!s.url.startsWith("https://slow.")) return answers(200);
    // Those sent together end together, once the last has left: signing takes real time.
    for (let i = 0; i < 10_000 && sent.length < leaving; i++)
      await new Promise((r) => setImmediate(r));
    mock.timers.tick(Math.max(0, s.at + 8_000 - Date.now()));
    throw new DeploError("TIMEOUT", "No answer in 8 s.");
  });
  for (let i = 0; i < 7; i++) {
    await queue(host, "int_0", `${i}`);
    await queue(host, "int_1", `${i}`);
  }
  const to = (id: string) =>
    sent.filter((s) => s.url.includes(id === "int_0" ? "slow." : "billing."));
  const began = Date.now();
  await run(host);
  assert.equal(Date.now() - began, 8_000);
  assert.equal(to("int_0").length, 5);
  assert.equal(to("int_1").length, 7);
  assert.ok((await integration(host, "int_0")).callback_failed_at);
  assert.equal((await integration(host)).callback_failed_at, null);
  mock.timers.tick(4 * MINUTE);
  await run(host);
  assert.equal(to("int_0").length, 5, "it waits its five minutes");
  mock.timers.tick(MINUTE);
  leaving++;
  await run(host);
  assert.equal(to("int_0").length, 6, "then one more try");
  assert.equal(
    (
      await rows(host, {
        integration_id: "int_0",
        last_error: "callback_failed: TIMEOUT",
      })
    ).length,
    6,
  );
});

test("a panel slow to answer takes its time from the run, which still ends before Deplo kills it", async () => {
  const { host, sent } = await world(undefined, () => {
    mock.timers.tick(8_000);
    throw new DeploError("TIMEOUT", "No answer in 8 s.");
  });
  await queue(host);
  const real = host.answers["hosting.settings.write"] as (i: object) => unknown;
  let slow = 1_500;
  host.answers["hosting.settings.write"] = (i: object) => {
    mock.timers.tick(slow);
    return real(i);
  };
  const began = Date.now();
  await run(host);
  assert.ok(Date.now() - began < 9_000, `${Date.now() - began} ms`);
  assert.equal(sent.length, 0, "the next minute has the time");
  slow = 300;
  await run(host);
  assert.equal(sent.length, 1);
  assert.ok((await integration(host)).callback_failed_at);
});

test("a billing back from its pause gets one callback, then the rest", async () => {
  const { host, sent } = await world(
    [
      anIntegration({
        callback_failed_at: new Date(START - 5 * MINUTE).toISOString(),
      }),
    ],
    () => {
      mock.timers.tick(600);
      return answers(200);
    },
  );
  for (let i = 0; i < 7; i++) await queue(host, "int_1", `${i}`);
  await run(host);
  assert.equal(sent.length, 1);
  assert.equal((await integration(host)).callback_failed_at, null);
  await run(host);
  assert.equal(sent.length, 6);
});

test("a slow billing that does answer gets five callbacks a run", async () => {
  const { host, sent } = await world(undefined, () => {
    mock.timers.tick(600);
    return answers(200);
  });
  for (let i = 0; i < 12; i++) await queue(host, "int_1", `${i}`);
  await run(host);
  assert.equal(sent.length, 5, "a sixth one would not have its 8 seconds");
  await run(host);
  assert.equal(sent.length, 10);
});

test("a billing that is down is asked five times a run, and one bad event does not stop the others", async () => {
  const down = await world(undefined, refused("UNAVAILABLE"));
  for (let i = 0; i < 7; i++) await queue(down.host, "int_1", `${i}`);
  await run(down.host);
  assert.equal(down.sent.length, 5);
  assert.equal((await integration(down.host)).callback_failed_at, null);

  const { host, sent } = await world(undefined, (s) =>
    answers(s.body.includes('"order_id":"13"') ? 500 : 200),
  );
  await host.inside(() =>
    queueCallback(
      serviceOf("int_1", { order_id: "13" }),
      "service.deleted",
      "x",
    ),
  );
  for (const cause of ["a", "b"]) await queue(host, "int_1", cause);
  await run(host);
  assert.equal(sent.length, 3);
  assert.equal((await rows(host, { state: "delivered" })).length, 2);
});

test("the longest waiting go first", async () => {
  const { host, sent } = await world(undefined, () => {
    mock.timers.tick(600);
    return answers(200);
  });
  const causes = [..."abcdefg"];
  for (const cause of causes) {
    await queue(host, "int_1", cause, `https://panel.example.com/${cause}`);
    mock.timers.tick(1000);
  }
  const order = () =>
    sent.map((s) => JSON.parse(s.body).activation_url.slice(-1)).sort();
  await run(host);
  assert.deepEqual(order(), causes.slice(0, 5));
  await run(host);
  assert.deepEqual(order(), causes);
});

test("24 hours, then failed and never again; its body is empty", async () => {
  const { host, sent, it } = await world(undefined, () => answers(503));
  await queue(host);
  for (let m = 0; m < 24 * 60; m += 5) {
    await run(host);
    mock.timers.tick(5 * MINUTE);
  }
  const tries = sent.length;
  assert.ok(tries > 24, `${tries} attempts`);
  it.reply = () => answers(200);
  await run(host);
  mock.timers.tick(HOUR);
  await run(host);
  assert.equal(sent.length, tries);
  const [row] = await rows(host);
  assert.equal(row.state, "failed");
  assert.equal(row.body, "");
  assert.equal(row.last_error, "callback_failed: 503");
});

test("a link does not outlive its 24 hours behind a pause, a dead run or a lost integration", async () => {
  const { host, sent } = await world();
  await queue(host, "int_1", "paused");
  await queue(host, "int_1", "leased");
  await host.inside(async () => {
    await insert(
      "customers",
      aCustomer({ integration_id: "gone", id: "cus_gone" }),
    );
    await queueCallback(serviceOf("gone"), "service.ready", "g", {
      activation_url: LINK,
    });
    const [, second] = await all("callbacks");
    await update(
      "callbacks",
      { id: second.id },
      {
        lease_token: "dead",
        lease_until: new Date(START + MINUTE).toISOString(),
      },
    );
    await update(
      "integrations",
      { id: "int_1" },
      {
        callback_failed_at: new Date(START + 24 * HOUR - MINUTE).toISOString(),
      },
    );
  });
  mock.timers.tick(24 * HOUR);
  await run(host);
  assert.equal(sent.length, 0);
  const left = await rows(host);
  assert.equal(left.length, 3);
  for (const r of left) assert.deepEqual([r.state, r.body], ["failed", ""]);
});

test("a callback that expires while it is being sent still counts as delivered", async () => {
  const { host } = await world(undefined, async () => {
    mock.timers.tick(2_000);
    await runCallbacks(budget());
    return answers(200);
  });
  await queue(host);
  mock.timers.tick(24 * HOUR - 1000);
  await run(host);
  const [row] = await rows(host);
  assert.deepEqual([row.state, row.body], ["delivered", ""]);
});

test("no approved destination: that integration waits and tries again, the others get theirs", async () => {
  const other = "https://other.example.com";
  const { host, sent } = await world([
    anIntegration(),
    anIntegration({ id: "int_2", callback_url: `${other}/callback` }),
  ]);
  const approved = new Map(host.deplo.destinations);
  host.deplo.destinations.delete("https://billing.example.com");
  for (let i = 0; i < 12; i++) await queue(host, "int_1", `${i}`);
  await queue(host, "int_2");
  await run(host);
  assert.deepEqual(
    sent.map((s) => new URL(s.url).origin),
    [other],
  );
  const mine = (await rows(host)).filter((r) => r.integration_id === "int_1");
  assert.ok(mine.every((r) => r.state === "queued" && r.body));
  const tried = mine.filter((r) => r.attempts);
  assert.equal(tried.length, 5);
  for (const r of tried) assert.equal(r.last_error, "callback_not_approved");

  for (const [origin, d] of approved) host.deplo.destinations.set(origin, d);
  for (let i = 0; i < 3; i++) {
    mock.timers.tick(MINUTE);
    await run(host);
  }
  assert.ok((await rows(host)).every((r) => r.state === "delivered"));
});

test("a billing with no address is told nothing: no queue, and no problem in the Overview", async () => {
  const { host, sent } = await world([anIntegration({ callback_url: null })]);
  await queue(host);
  await run(host);
  assert.deepEqual([sent, await rows(host)], [[], []]);
});

test("an address taken away, or an integration turned off: failed with a reason, no fetch", async () => {
  const at = new Date(START).toISOString();
  for (const [change, why] of [
    [{ callback_url: null }, "callback_missing"],
    [{ disabled_at: at }, "integration_disabled"],
  ] as const) {
    const { host, sent } = await world();
    await queue(host);
    await host.inside(() => update("integrations", { id: "int_1" }, change));
    await run(host);
    assert.equal(sent.length, 0);
    const [r] = await rows(host);
    assert.deepEqual([r.state, r.last_error, r.body], ["failed", why, ""]);
  }
});

test("nothing the billing answers is kept or logged: it may repeat the link", async () => {
  const lines: string[] = [];
  const log = mock.method(console, "error", (...a: unknown[]) => {
    lines.push(a.join(" "));
  });
  try {
    const { host, it } = await world(undefined, (s) => answers(500, s.body));
    await queue(host);
    await run(host);
    const [row] = await rows(host);
    assert.doesNotMatch(JSON.stringify({ ...row, body: "" }), /one-time-token/);
    it.reply = refused("INTERNAL");
    mock.timers.tick(MINUTE);
    await run(host);
    host.breakStorage(`no ${LINK}`);
    await run(host);
    assert.doesNotMatch(lines.join("\n"), /one-time-token/);
  } finally {
    log.mock.restore();
  }
});

test("a write that fails for one callback leaves the others alone", async () => {
  const { host, sent } = await world([
    anIntegration(),
    anIntegration({ id: "int_2", callback_url: "https://two.example.com/" }),
  ]);
  await queue(host, "int_1");
  await queue(host, "int_2");
  const log = mock.method(console, "error", () => {});
  const { tables } = host as unknown as {
    tables: { update(i: { set: { state?: string } }): unknown };
  };
  const real = tables.update.bind(tables);
  let broken = 0;
  tables.update = (i) => {
    if (i.set.state === "delivered" && !broken++)
      throw new DeploError("UNAVAILABLE", "The write was lost.");
    return real(i);
  };
  try {
    await run(host);
  } finally {
    log.mock.restore();
  }
  assert.equal(sent.length, 2);
  assert.equal((await rows(host, { state: "delivered" })).length, 1);
  mock.timers.tick(61_000);
  await run(host);
  assert.equal(sent.length, 3, "sent again with the same id");
  assert.equal((await rows(host, { state: "delivered" })).length, 2);
});

test("many billings and a long queue stay under the calls of a run, and all are served in time", async () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    anIntegration({
      id: `int_${i}`,
      callback_url: `https://b${i}.example.com/`,
    }),
  );
  const { host, sent, it } = await world(many, () => answers(500));
  const log = mock.method(console, "error");
  for (const { id } of many)
    for (const c of ["a", "b"]) await queue(host, id, c);
  for (let i = 0; i < 30; i++) {
    await run(host);
    assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
    mock.timers.tick(MINUTE);
  }
  assert.equal(new Set(sent.map((s) => s.url)).size, 30);
  it.reply = refused("TIMEOUT");
  mock.timers.tick(HOUR);
  await run(host);
  assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
  it.reply = () => answers(200);
  for (let i = 0; i < 90; i++) {
    mock.timers.tick(MINUTE);
    await run(host);
    assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
  }
  assert.equal((await rows(host, { state: "delivered" })).length, 60);
  assert.equal(log.mock.callCount(), 0);
  log.mock.restore();
});

test("a fast billing empties a long queue in few runs", async () => {
  const { host, sent } = await world();
  for (let i = 0; i < 30; i++) await queue(host, "int_1", `${i}`);
  await run(host);
  assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
  assert.ok(sent.length >= 20, `${sent.length} in the first run`);
  await run(host);
  assert.equal((await rows(host, { state: "delivered" })).length, 30);
});

test("billings turned off over the years leave room for the ones that work", async () => {
  const off = Array.from({ length: 20 }, (_, i) =>
    anIntegration({ id: `off_${i}`, disabled_at: "2026-01-01T00:00:00.000Z" }),
  );
  const { host, sent } = await world([...off, anIntegration()]);
  for (let c = 0; c < 40; c++) await queue(host, "int_1", `${c}`);
  await run(host);
  assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
  assert.ok(sent.length >= 15, `${sent.length} in the first run`);
});

test("several fast billings share the calls of a run", async () => {
  const five = Array.from({ length: 5 }, (_, i) =>
    anIntegration({
      id: `int_${i}`,
      callback_url: `https://b${i}.example.com/`,
    }),
  );
  const { host, sent } = await world(five);
  for (const { id } of five)
    for (let c = 0; c < 20; c++) await queue(host, id, `${c}`);
  await run(host);
  assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
  assert.ok(sent.length >= 20, `${sent.length} in the first run`);
  assert.equal(new Set(sent.map((s) => s.url)).size, 5);
});

test("many billings that all hang stay under the calls of a run", async () => {
  for (const n of [3, 8, 14, 30]) {
    const many = Array.from({ length: n }, (_, i) =>
      anIntegration({
        id: `int_${i}`,
        callback_url: `https://b${i}.example.com/`,
      }),
    );
    const { host, sent } = await world(many, refused("TIMEOUT"));
    for (const { id } of many)
      for (let c = 0; c < 6; c++) await queue(host, id, `${c}`);
    await run(host);
    assert.ok(host.calls.length <= 100, `${n}: ${host.calls.length} calls`);
    const reached = new Set(sent.map((s) => s.url)).size;
    assert.equal(reached, Math.min(n, 15), "nobody's turn is taken");
  }
});

test("the test of the connection: what is sent, and what each answer means", async () => {
  const { host, sent, it } = await world();
  const tried = async (change: Partial<IntegrationRow> = {}) =>
    host.inside(async () => {
      const r = await testCallback({ ...anIntegration(), ...change });
      return r.ok ? "ok" : `${r.error.code}: ${r.error.message}`;
    });
  assert.equal(await tried(), "ok");
  assert.ok(whmcsAccepts(sent[0], "s".repeat(43)));
  const event = JSON.parse(sent[0].body);
  assert.deepEqual(problems("ConnectionTestEvent", event), []);
  assert.equal((await rows(host)).length, 0, "a test is not queued");

  it.reply = () => answers(401, "Wrong signature\n");
  assert.match(await tried(), /^callback_failed: .*401.*"Wrong signature"/);
  it.reply = () => answers(404, "<html>not here</html>", "text/html");
  const page = await tried();
  assert.match(page, /404/);
  assert.doesNotMatch(page, /html/);
  it.reply = () => answers(500, "x".repeat(5_000));
  assert.ok((await tried()).length < 400);
  it.reply = refused("TIMEOUT");
  assert.match(await tried(), /^callback_failed: .*8 seconds/);
  it.reply = refused("UNAVAILABLE");
  assert.match(await tried(), /^callback_failed: /);

  const left = sent.length;
  assert.match(await tried({ callback_url: null }), /^callback_missing: /);
  assert.match(
    await tried({ disabled_at: "2026-12-26T10:00:00.000Z" }),
    /^integration_disabled: /,
  );
  host.deplo.destinations.clear();
  assert.match(await tried(), /^callback_not_approved: /);
  assert.equal(sent.length, left);
});

test("a test that works ends the pause of the billing", async () => {
  const failed = new Date(START).toISOString();
  const { host, sent } = await world([
    anIntegration({ callback_failed_at: failed }),
  ]);
  await queue(host);
  await run(host);
  assert.equal(sent.length, 0);
  await host.inside(async () =>
    testCallback((await one("integrations", { id: "int_1" }))!),
  );
  await run(host);
  assert.equal(sent.length, 2);
  assert.equal((await rows(host))[0].state, "delivered");
});
