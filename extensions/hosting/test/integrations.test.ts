import assert from "node:assert/strict";
import { test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { sha256 } from "../src/shared/crypto";
import { all, insert, one, update } from "../src/shared/store";
import type {
  BillingRequestRow,
  IntegrationRow,
  Page,
  Result,
} from "../src/shared/types";
import type {
  IntegrationList,
  IntegrationView,
  SaveIntegration,
} from "../src/staff/integrations";
import { callbackOf, siteOf } from "../src/pages/integrations";
import { type HostingHost, hosting } from "./host";

const WHMCS = "https://billing.example.com/modules/servers/deplo/callback.php";
const form = (change: Partial<SaveIntegration> = {}): SaveIntegration => ({
  name: "Main billing",
  type: "whmcs",
  allowedIps: [],
  perMinute: 120,
  callbackUrl: WHMCS,
  allowPrivate: false,
  activationBy: "deplo",
  ...change,
});

async function value<T>(answer: Promise<Result<T>>): Promise<T> {
  const r = await answer;
  assert.ok(r.ok, r.ok ? "" : `${r.error.code}: ${r.error.message}`);
  return r.value;
}
const refused = async (answer: Promise<Result<unknown>>) => {
  const r = await answer;
  assert.ok(!r.ok, "it was not refused");
  return [r.error.code, r.error.field];
};
const save = (host: HostingHost, change?: Partial<SaveIntegration>) =>
  host.call<Result<IntegrationView>>("integrations.save", form(change));
const act = <T>(host: HostingHost, name: string, id: string) =>
  host.call<Result<T>>(`integrations.${name}`, { id });
const row = (host: HostingHost, id: string) =>
  host.inside(() => one("integrations", { id })) as Promise<IntegrationRow>;
const origins = (host: HostingHost) => [...host.deplo.destinations.keys()];

test("a key is answered once, stored as a hash, and absent from every other answer", async () => {
  const host = hosting();
  const answers: unknown[] = [];
  const saved = await value(save(host));
  answers.push(saved);
  const { key } = await value(act<{ key: string }>(host, "new_key", saved.id));
  const { secret } = await value(
    act<{ secret: string }>(host, "new_secret", saved.id),
  );
  assert.match(key, /^dhk_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);

  const stored = await row(host, saved.id);
  assert.equal(stored.key_hash, await sha256(key));
  assert.equal(stored.key_prefix, key.slice(0, 12));
  assert.equal(stored.callback_secret, secret);

  answers.push(
    await value(save(host, { id: saved.id, name: "Renamed" })),
    await value(host.call<Result<IntegrationList>>("integrations.list")),
    await value(act(host, "test", saved.id)),
    await value(
      host.call<Result<unknown>>("integrations.requests", {
        id: saved.id,
        page: 0,
      }),
    ),
    await value(
      host.call<Result<unknown>>("settings.staff_actions", { page: 0 }),
    ),
    await value(host.call<Result<unknown>>("overview.read")),
    await value(act(host, "disable", saved.id)),
  );
  const said = JSON.stringify(answers);
  for (const hidden of [key, key.slice(13), secret, stored.key_hash])
    assert.ok(!said.includes(hidden));
  assert.ok(!/key_hash|callback_secret/.test(said));
});

test("an integration that has no key yet says so", async () => {
  const host = hosting();
  const saved = await value(save(host));
  assert.equal(saved.key_prefix, "");
  assert.equal((await row(host, saved.id)).key_hash, "");
  assert.ok((await row(host, saved.id)).callback_secret.length === 43);
});

test("a new key stops the old one", async () => {
  const host = hosting();
  const { id } = await value(save(host));
  const { key: old } = await value(act<{ key: string }>(host, "new_key", id));
  await host.inside(() =>
    update("integrations", { id }, { last_seen_at: "2026-12-25T10:00:00Z" }),
  );
  const { key } = await value(act<{ key: string }>(host, "new_key", id));
  assert.notEqual(key, old);
  const stored = await row(host, id);
  assert.equal(stored.key_hash, await sha256(key));
  assert.notEqual(stored.key_prefix, old.slice(0, 12));
  assert.equal(stored.last_seen_at, null, "nobody has used the new one");
});

test("a new secret leaves the key as it is", async () => {
  const host = hosting();
  const { id } = await value(save(host));
  await value(act(host, "new_key", id));
  const before = await row(host, id);
  await value(act(host, "new_secret", id));
  const after = await row(host, id);
  assert.notEqual(after.callback_secret, before.callback_secret);
  assert.deepEqual(
    { ...after, callback_secret: "" },
    { ...before, callback_secret: "" },
  );
});

test("a callback origin is approved with the click and removed with its last integration", async () => {
  const host = hosting();
  const a = await value(save(host));
  assert.deepEqual(origins(host), ["https://billing.example.com"]);
  const b = await value(
    save(host, {
      name: "Second",
      callbackUrl: "https://billing.example.com/b",
    }),
  );
  await value(
    save(host, { id: a.id, callbackUrl: "https://new.example.com:8443/cb" }),
  );
  assert.deepEqual(
    origins(host).sort(),
    ["https://billing.example.com", "https://new.example.com:8443"],
    "the second still uses the old one",
  );
  await value(
    save(host, {
      id: b.id,
      name: "Second",
      type: "custom",
      callbackUrl: null,
    }),
  );
  assert.deepEqual(origins(host), ["https://new.example.com:8443"]);
  await value(act(host, "disable", a.id));
  assert.deepEqual(origins(host), []);
});

test("a save that did not end leaves nothing approved that nobody uses", async () => {
  const host = hosting();
  const { id } = await value(save(host));
  host.loseAnswer("destinations.approve");
  await refused(save(host, { id, callbackUrl: "https://lost.example.com/" }));
  assert.equal((await row(host, id)).callback_url, WHMCS);
  await value(save(host, { id }));
  assert.deepEqual(origins(host), ["https://billing.example.com"]);
});

test("an origin that Deplo does not approve is refused on its field, and nothing is saved", async () => {
  const host = hosting({
    "destinations.approve": ({ op }: { op: string }) => {
      if (op === "approve") throw new DeploError("BAD_INPUT", "private");
      return [];
    },
  });
  assert.deepEqual(await refused(save(host)), ["invalid_value", "callbackUrl"]);
  assert.deepEqual(await host.inside(() => all("integrations")), []);
});

/** As Deplo does it: an approved origin never changes, and a private one takes an instance admin. */
function approvals(inside: string[] = []) {
  const approved = new Map<string, boolean>();
  const state = {
    approved,
    admin: false,
    /** Called before each approval; what it throws is the refusal. */
    before: undefined as ((origin: string) => void) | undefined,
    /** Which of the next calls does its work and never answers, counted from 0. */
    loseAt: -1,
  };
  const host = hosting({
    "destinations.approve": (i: {
      op: string;
      origin: string;
      allowPrivate?: boolean;
    }) => {
      if (i.op === "remove") approved.delete(i.origin);
      if (i.op === "approve" && !approved.has(i.origin)) {
        state.before?.(i.origin);
        if (i.allowPrivate && !state.admin)
          throw new DeploError("FORBIDDEN", "Only an instance admin.");
        if (!i.allowPrivate && inside.includes(i.origin))
          throw new DeploError("BAD_INPUT", "A private address.");
        approved.set(i.origin, i.allowPrivate ?? false);
      }
      if (state.loseAt-- === 0)
        throw new DeploError("UNAVAILABLE", "The answer is lost.");
      return [...approved].map(([origin, isPrivate]) => ({
        origin,
        private: isPrivate,
        approvedAt: "2026-12-26T00:00:00.000Z",
      }));
    },
  });
  return Object.assign(state, { host });
}
const BILLING = "https://billing.example.com";
const listed = async (host: HostingHost) =>
  (await value(host.call<Result<IntegrationList>>("integrations.list")))
    .integrations;

test("a private address takes an instance admin, and the page says it is one", async () => {
  const d = approvals([BILLING]);
  assert.deepEqual(await refused(save(d.host)), [
    "invalid_value",
    "callbackUrl",
  ]);
  assert.deepEqual(await refused(save(d.host, { allowPrivate: true })), [
    "admin_only",
    "allowPrivate",
  ]);
  assert.deepEqual(await listed(d.host), []);
  assert.equal(d.approved.size, 0);

  d.admin = true;
  const saved = await value(save(d.host, { allowPrivate: true }));
  assert.equal(saved.private, true);
  assert.deepEqual([...d.approved], [[BILLING, true]]);
  assert.equal((await listed(d.host))[0].private, true);

  d.admin = false;
  const again = await value(
    save(d.host, { id: saved.id, name: "Renamed", allowPrivate: true }),
  );
  assert.equal(again.private, true, "what is approved already asks nobody");
});

test("a public address becomes private and back, and only for an instance admin", async () => {
  const d = approvals();
  const { id } = await value(save(d.host));
  assert.equal((await listed(d.host))[0].private, false);
  assert.deepEqual(await refused(save(d.host, { id, allowPrivate: true })), [
    "admin_only",
    "allowPrivate",
  ]);
  assert.deepEqual([...d.approved], [[BILLING, false]]);

  d.admin = true;
  assert.equal(
    (await value(save(d.host, { id, allowPrivate: true }))).private,
    true,
  );
  assert.deepEqual([...d.approved], [[BILLING, true]]);

  d.admin = false;
  assert.deepEqual(await refused(save(d.host, { id })), [
    "admin_only",
    "allowPrivate",
  ]);
  assert.deepEqual([...d.approved], [[BILLING, true]], "it could not go back");

  d.admin = true;
  assert.equal((await value(save(d.host, { id }))).private, false);
  assert.deepEqual([...d.approved], [[BILLING, false]]);
});

test("an approval that cannot change stays as it was", async () => {
  const d = approvals([BILLING]);
  d.admin = true;
  const { id } = await value(save(d.host, { allowPrivate: true }));
  assert.deepEqual(await refused(save(d.host, { id })), [
    "invalid_value",
    "callbackUrl",
  ]);
  assert.deepEqual([...d.approved], [[BILLING, true]]);

  let fails = 1;
  d.before = (origin) => {
    if (origin === BILLING && fails-- > 0)
      throw new DeploError("UNAVAILABLE", "Try again.");
  };
  const { host, approved } = d;
  assert.equal((await refused(save(host, { id })))[0], "unavailable");
  assert.deepEqual([...approved], [[BILLING, true]]);

  fails = 2;
  assert.equal(
    (await refused(save(host, { id })))[0],
    "callback_not_approved",
    "nothing could be put back: staff must know",
  );
  await value(save(host, { id, allowPrivate: true }));
  assert.deepEqual([...approved], [[BILLING, true]]);
});

test("a lost answer in the middle of a change never leaves the address out", async () => {
  for (let n = 0; n < 8; n++) {
    const d = approvals();
    d.admin = true;
    const { id } = await value(save(d.host));
    d.loseAt = n;
    await d.host
      .call("integrations.save", form({ id, allowPrivate: true }))
      .catch(() => {});
    assert.ok(d.approved.has(BILLING), `call ${n}`);
    d.loseAt = -1;
    await value(save(d.host, { id, allowPrivate: true }));
    assert.deepEqual([...d.approved], [[BILLING, true]], `call ${n}`);
  }
});

test("the address for notices is a plain https one, kept in one form", async () => {
  const host = hosting();
  for (const callbackUrl of [
    "http://billing.example.com/",
    "https://user:pass@billing.example.com/",
    "https://billing.example.com/a b",
    "https://billing.example.com/#part",
    "https://",
    "billing.example.com",
    "https://billing.example.com:99999/",
    "https://billing.example.com\\@evil.example/",
    `https://billing.example.com/${"a".repeat(2048)}`,
  ])
    assert.deepEqual(
      await refused(save(host, { callbackUrl })),
      ["invalid_value", "callbackUrl"],
      callbackUrl,
    );
  const kept = await value(
    save(host, {
      callbackUrl: " HTTPS://Billing.Example.com:443/Notices?a=B ",
    }),
  );
  assert.equal(kept.callback_url, "https://billing.example.com/Notices?a=B");
  assert.deepEqual(origins(host), ["https://billing.example.com"]);
  assert.equal(
    (await value(save(host, { id: kept.id, type: "custom", callbackUrl: "" })))
      .callback_url,
    null,
  );
  assert.deepEqual(
    await refused(save(host, { name: "Other", callbackUrl: null })),
    ["invalid_value", "callbackUrl"],
    "WHMCS learns that an order is ready only from a notice",
  );
});

test("the accepted addresses are IPs, each once and in the form a request arrives with", async () => {
  const host = hosting();
  const saved = await value(
    save(host, {
      allowedIps: [
        " 192.0.2.50 ",
        "2001:0DB8:0:0:0:0:0:1",
        "2001:db8::1",
        "::ffff:192.0.2.51",
        "",
        "2001:db8:0:1:1:1:1:1",
        "::",
      ],
    }),
  );
  assert.deepEqual(JSON.parse(saved.allowed_ips_json), [
    "192.0.2.50",
    "2001:db8::1",
    "192.0.2.51",
    "2001:db8:0:1:1:1:1:1",
    "::",
  ]);
  for (const ip of [
    "192.0.2.256",
    "192.0.2",
    "192.0.2.0/24",
    "01.2.3.4",
    "2001:db8::1::2",
    "2001:db8:1",
    "1:2:3:4:5:6:7:8:9",
    "fe80::1%eth0",
    "12345::",
    "billing.example.com",
  ])
    assert.deepEqual(
      await refused(save(host, { allowedIps: [ip] })),
      ["invalid_value", "allowedIps"],
      ip,
    );
});

test("name, kind, sender and requests a minute are checked", async () => {
  const host = hosting();
  const first = await value(save(host, { name: "  Main  " }));
  assert.equal(first.name, "Main");
  const cases: [Partial<SaveIntegration>, string, string][] = [
    [{ name: " " }, "invalid_value", "name"],
    [{ name: "a".repeat(101) }, "invalid_value", "name"],
    [{ name: "main" }, "already_exists", "name"],
    [{ type: "blesta" as never }, "invalid_value", "type"],
    [{ activationBy: "nobody" as never }, "invalid_value", "activationBy"],
    ...[0, 1201, 1.5, Number.NaN].map(
      (perMinute): [Partial<SaveIntegration>, string, string] => [
        { name: "Other", perMinute },
        "invalid_value",
        "perMinute",
      ],
    ),
    [
      { name: "Other", allowedIps: null as never },
      "invalid_value",
      "allowedIps",
    ],
  ];
  for (const [change, code, field] of cases)
    assert.deepEqual(await refused(save(host, change)), [code, field]);
  await value(save(host, { id: first.id, name: "Main" }));
  assert.equal(
    (await value(host.call<Result<IntegrationList>>("integrations.list")))
      .integrations.length,
    1,
  );
});

test("a disabled integration keeps its data and refuses the rest", async () => {
  const host = hosting();
  const { id } = await value(save(host));
  await value(act(host, "new_key", id));
  await value(act(host, "disable", id));
  const off = await row(host, id);
  assert.ok(off.disabled_at);
  await value(act(host, "disable", id));
  assert.equal((await row(host, id)).disabled_at, off.disabled_at);
  for (const name of ["new_key", "new_secret", "test"])
    assert.equal(
      (await refused(act(host, name, id)))[0],
      "integration_disabled",
    );
  assert.equal((await refused(save(host, { id })))[0], "integration_disabled");
  assert.deepEqual(await row(host, id), off);
  await value(save(host));
});

test("what does not exist is refused in words, and an id that is a condition is no id", async () => {
  const host = hosting();
  await value(save(host, { name: "Another" }));
  for (const name of ["new_key", "new_secret", "test", "disable"])
    for (const id of ["int_none", undefined, { ne: "" }])
      assert.equal(
        (await refused(act(host, name, id as string)))[0],
        "integration_not_found",
      );
  assert.equal(
    (await refused(save(host, { id: "int_none" })))[0],
    "integration_not_found",
  );
});

test("a test needs an address for notices", async () => {
  const host = hosting();
  const { id } = await value(save(host, { type: "custom", callbackUrl: null }));
  assert.equal((await refused(act(host, "test", id)))[0], "callback_missing");
});

test("the page makes the address of the module out of the one of WHMCS", () => {
  for (const typed of [
    "https://billing.example.com",
    " https://billing.example.com/ ",
    "billing.example.com",
    WHMCS,
  ])
    assert.equal(callbackOf("whmcs", typed), WHMCS, typed);
  assert.equal(
    callbackOf("whmcs", "https://example.com/whmcs"),
    "https://example.com/whmcs/modules/servers/deplo/callback.php",
  );
  assert.equal(callbackOf("whmcs", " "), "");
  assert.equal(
    callbackOf("whmcs", "http://a.example"),
    "http://a.example/modules/servers/deplo/callback.php",
  );
  assert.equal(
    callbackOf("custom", "https://a.example/x"),
    "https://a.example/x",
  );
  assert.equal(siteOf("whmcs", WHMCS), "https://billing.example.com");
  assert.equal(siteOf("custom", WHMCS), WHMCS);
  assert.equal(siteOf("whmcs", null), "");
});

test("the log of requests is of one integration, newest first, 50 a page", async () => {
  const host = hosting();
  await host.inside(async () => {
    for (let i = 0; i < 60; i++)
      await insert("billing_requests", {
        id: `req_${i}`,
        at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        integration_id: i < 55 ? "int_1" : "int_2",
        method: "POST",
        path: "/services",
        status: 202,
      });
  });
  const read = (page: number) =>
    value(
      host.call<Result<Page<BillingRequestRow>>>("integrations.requests", {
        id: "int_1",
        page,
      }),
    );
  const first = await read(0);
  assert.equal(first.rows.length, 50);
  assert.equal(first.rows[0].id, "req_54");
  assert.equal(first.more, true);
  const last = await read(1);
  assert.deepEqual(
    last.rows.map((r) => r.id),
    ["req_4", "req_3", "req_2", "req_1", "req_0"],
  );
  assert.equal(last.more, false);
});

test("each write leaves a staff action with who did it, and never a key", async () => {
  const host = hosting();
  const who = { userId: "usr_9", name: "Anna" };
  const { id } = await value(
    host.call<Result<IntegrationView>>("integrations.save", form(), who),
  );
  const said: string[] = [];
  for (const name of ["new_key", "new_secret", "disable"])
    said.push(
      JSON.stringify(
        await value(
          host.call<Result<unknown>>(`integrations.${name}`, { id }, who),
        ),
      ),
    );
  const log = await host.inside(() => all("staff_actions"));
  assert.deepEqual(
    log.map((l) => l.action),
    [
      "integrations.save",
      "integrations.new_key",
      "integrations.new_secret",
      "integrations.disable",
    ],
  );
  for (const l of log) {
    assert.equal(l.user_name, "Anna");
    assert.equal(l.target, "Main billing");
  }
  const { key } = JSON.parse(said[0]);
  assert.ok(!JSON.stringify(log).includes(key.slice(13)));
});
