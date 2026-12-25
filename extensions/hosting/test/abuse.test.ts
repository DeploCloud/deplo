import assert from "node:assert/strict";
import { test } from "node:test";
import type { AbuseResult, AbuseRow } from "@deplocloud/sdk/manifest";
import { DeploError } from "@deplocloud/sdk/test";
import type { Result } from "../src/shared/types";
import { proofOf } from "../src/pages/abuse";
import type { AbuseFound } from "../src/staff/abuse";
import { aService, hosting, type HostingHost, json } from "./host";
import {
  anApp,
  aTeam,
  refused,
  seed,
  staffActions,
  twoCustomers,
  value,
} from "./sold";

const IP = "203.0.113.11";
const AT = "2026-12-20T10:00:00.000Z";
const at = (time: string) => `2026-12-20T${time}.000Z`;

const search = (host: HostingHost, change: object = {}) =>
  host.call<Result<AbuseFound>>("abuse.search", {
    ip: IP,
    at: AT,
    windowMinutes: 15,
    ...change,
  });
const conn = (change: object = {}): AbuseRow => ({
  kind: "connection",
  at: AT,
  protocol: "tcp",
  sourceIp: "172.18.0.2",
  sourcePort: 40000,
  destinationIp: "198.51.100.9",
  destinationPort: 25,
  egressIp: IP,
  ...change,
});
const visit = (change: object = {}): AbuseRow => ({
  kind: "visit",
  at: AT,
  host: "shop.example.com",
  method: "GET",
  path: "/login",
  status: 200,
  clientIp: "192.0.2.7",
  ...change,
});
const answer = (host: HostingHost, change: Partial<AbuseResult>) =>
  Object.assign(host.deplo.abuse, change);
const match = (
  teamId: string | null,
  appId: string | null,
  rows: AbuseRow[],
  since: string | null = null,
) => ({ teamId, appId, rows, since });
let last = 0;
const gave = (
  host: HostingHost,
  teamId: string,
  assignedAt: string,
  releasedAt: string | null = null,
  appId: string | null = null,
) =>
  host.deplo.assignments.push({
    id: `ipa_${++last}`,
    serverId: "srv_1",
    address: IP,
    teamId,
    appId,
    billingClientRef: null,
    assignedAt,
    releasedAt,
  });
const names = (found: AbuseFound) =>
  found.lines.map((l) => [l.owner?.customer?.name ?? null, l.rows.length]);

test("abuse: match to our customer, team that is not ours, server that does not answer", async () => {
  const host = hosting();
  await twoCustomers(host);
  aTeam(host, "team_x", "Our own site");
  answer(host, {
    matches: [
      match("team_1", "app_1", [conn(), conn({ at: at("10:01:00") })]),
      match("team_x", "app_x", [conn({ at: at("10:02:00") })]),
      match(null, null, [conn({ at: at("10:03:00") })]),
    ],
    unreachable: ["srv_2", "srv_gone"],
    incomplete: ["srv_1"],
  });
  const found = value(await search(host));
  const [mario, own, nobody] = found.lines;
  assert.equal(mario.owner?.customer?.name, "Mario Rossi");
  assert.equal(mario.owner?.customer?.billing_id, "55");
  assert.equal(mario.owner?.service?.id, "svc_1");
  assert.equal(mario.rows.length, 2);
  assert.equal(own.owner?.customer, null);
  assert.equal(own.teamName, "Our own site");
  assert.equal(nobody.owner, null);
  assert.equal(nobody.teamId, null);
  assert.deepEqual(found.unreachable, ["server-2", "srv_gone"]);
  assert.deepEqual(found.incomplete, ["server-1"]);
  assert.deepEqual(found.holders, []);
  assert.equal(found.more, false);
});

test("who had the address is told from when to when, the one of that moment first", async () => {
  const host = hosting();
  await twoCustomers(host);
  gave(host, "team_1", "2026-12-01T00:00:00.000Z", at("09:55:00"), "app_1");
  gave(host, "team_2", at("09:58:00"));
  gave(host, "team_2", "2026-11-01T00:00:00.000Z", "2026-11-30T00:00:00.000Z");
  gave(host, "team_1", at("10:15:01"));
  const { holders } = value(await search(host));
  assert.deepEqual(
    holders.map((h) => [h.owner.customer?.name, h.from, h.to, h.then]),
    [
      ["Anna Verdi", at("09:58:00"), null, true],
      ["Mario Rossi", "2026-12-01T00:00:00.000Z", at("09:55:00"), false],
    ],
  );
  assert.equal(holders[1].owner.service?.id, "svc_1");
});

test("nobody had it at that moment: each holder of the window says so", async () => {
  const host = hosting();
  await twoCustomers(host);
  gave(host, "team_1", at("08:00:00"), at("09:59:59"));
  gave(host, "team_2", at("10:00:01"));
  const { holders } = value(await search(host));
  assert.deepEqual(
    holders.map((h) => h.then),
    [false, false],
  );
});

test("a line of a moment when somebody else had the address accuses nobody", async () => {
  const host = hosting();
  await twoCustomers(host);
  // The App was Anna's then: today's owner is not the one who sent.
  gave(host, "team_2", "2026-12-01T00:00:00.000Z", at("10:00:30"));
  answer(host, {
    matches: [match("team_1", "app_1", [conn(), conn({ at: at("10:01:00") })])],
  });
  const { lines } = value(await search(host));
  assert.deepEqual(
    lines.map((l) => [l.doubt, l.owner?.customer?.name ?? null, l.rows[0].at]),
    [
      ["other_holder", null, AT],
      [null, "Mario Rossi", at("10:01:00")],
    ],
  );
});

test("an App whose team is not the one we sold it to accuses nobody", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, { matches: [match("team_2", "app_1", [conn()])] });
  const [line] = value(await search(host)).lines;
  assert.equal(line.doubt, "moved");
  assert.equal(line.owner?.customer, null);
  assert.equal(line.owner?.service, null);
});

test("a customer whose team is gone is still found, with the service that was deleted", async () => {
  const host = hosting();
  await seed(host, {
    customers: [
      (await import("./host")).aCustomer({ team_id: null, user_id: null }),
    ],
    services: [aService({ state: "deleted" })],
  });
  gave(host, "team_1", "2026-12-01T00:00:00.000Z", at("12:00:00"), "app_1");
  answer(host, {
    matches: [match("team_1", null, [conn()], "2026-12-01T00:00:00.000Z")],
  });
  const found = value(await search(host));
  assert.equal(found.holders[0].owner.customer?.name, "Mario Rossi");
  assert.equal(found.holders[0].owner.service?.state, "deleted");
  assert.equal(found.lines[0].owner?.customer?.name, "Mario Rossi");
  assert.equal(found.lines[0].owner?.service, null, "which App is not known");
});

test("two billings with the same customer number are never mixed up", async () => {
  const host = hosting();
  await twoCustomers(host);
  aTeam(host, "team_3", "Mario Rossi apps");
  anApp(host, "app_3", "team_3");
  const { aCustomer } = await import("./host");
  await seed(host, {
    customers: [
      aCustomer({
        integration_id: "int_2",
        id: "cus_3",
        team_id: "team_3",
        email: "other@example.com",
      }),
    ],
    services: [
      aService({
        integration_id: "int_2",
        id: "svc_3",
        customer_id: "cus_3",
        team_id: "team_3",
        app_id: "app_3",
      }),
    ],
  });
  answer(host, { matches: [match("team_3", "app_3", [conn()])] });
  const [line] = value(await search(host)).lines;
  assert.equal(line.owner?.customer?.email, "other@example.com");
  assert.equal(line.owner?.service?.id, "svc_3");
});

test("visits say nothing of who had the address", async () => {
  const host = hosting();
  await twoCustomers(host);
  gave(host, "team_2", "2026-12-01T00:00:00.000Z");
  answer(host, { matches: [match("team_1", "app_1", [visit()])] });
  const only = value(await search(host, { host: "shop.example.com" }));
  assert.deepEqual(only.holders, []);
  assert.deepEqual(names(only), [["Mario Rossi", 1]]);
  assert.equal(only.lines[0].doubt, null);
  const both = value(
    await search(host, { host: "shop.example.com", port: 25 }),
  );
  assert.equal(both.holders.length, 1);
});

test("a holder with no line is not listed as if it had one", async () => {
  const host = hosting();
  await twoCustomers(host);
  gave(host, "team_1", "2026-12-01T00:00:00.000Z");
  answer(host, {
    matches: [match("team_1", null, [], "2026-12-01T00:00:00.000Z")],
  });
  const found = value(await search(host));
  assert.deepEqual(found.lines, []);
  assert.equal(found.holders.length, 1);
});

test("a search that is cut and a history that is cut say so", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      match(
        "team_1",
        "app_1",
        Array.from({ length: 1000 }, () => visit({ path: "/x".repeat(4000) })),
      ),
    ],
  });
  const found = value(await search(host, { host: "shop.example.com" }));
  assert.equal(found.more, true);
  assert.ok(JSON.stringify(found).length < 1_000_000, "over 1 MB is refused");

  const held = { ...host.deplo.assignments[0] };
  const young = {
    ...held,
    id: "ipa_y",
    serverId: "srv_1",
    address: IP,
    teamId: "team_1",
    teamName: "",
    appId: null,
    appName: null,
    billingClientRef: null,
    assignedAt: "2026-12-21T00:00:00.000Z",
    assignedBy: "",
    releasedAt: "2026-12-21T01:00:00.000Z",
    releasedBy: "",
  };
  host.answers["ip.history"] = Array.from({ length: 200 }, () => young);
  assert.equal(value(await search(host)).holdersKnown, false);
  host.answers["ip.history"] = [young];
  assert.equal(value(await search(host)).holdersKnown, true);
  host.answers["ip.history"] = () => {
    throw new DeploError("UNAVAILABLE", "no");
  };
  assert.equal(value(await search(host)).holdersKnown, false);
});

test("what does not hold is refused under its field, before any search", async () => {
  const host = hosting();
  const cases: [object, string][] = [
    [{ ip: "" }, "ip"],
    [{ ip: "example.com" }, "ip"],
    [{ ip: "999.1.1.1" }, "ip"],
    [{ at: "yesterday" }, "at"],
    [{ at: new Date(Date.now() + 3_600_000).toISOString() }, "at"],
    [{ windowMinutes: 0 }, "windowMinutes"],
    [{ windowMinutes: 1441 }, "windowMinutes"],
    [{ windowMinutes: 1.5 }, "windowMinutes"],
    [{ port: 0 }, "port"],
    [{ port: 65536 }, "port"],
    [{ host: "a b" }, "host"],
  ];
  for (const [change, field] of cases)
    assert.deepEqual(
      refused(await search(host, change)),
      ["invalid_value", field],
      JSON.stringify(change),
    );
});

test("an address and a domain are read as people paste them", async () => {
  const host = hosting();
  const sent = () =>
    host.calls.find((c) => c.action === "abuse.search")?.input as {
      ip: string;
      host?: string;
      at: string;
    };
  value(await search(host, { ip: " ::ffff:203.0.113.11 " }));
  assert.equal(sent().ip, IP);
  value(await search(host, { ip: "2001:DB8::1" }));
  assert.equal(sent().ip, "2001:DB8::1");
  for (const pasted of [
    "https://Shop.Example.com/login?a=1",
    "shop.example.com:8443",
    " shop.example.com. ",
  ]) {
    value(await search(host, { host: pasted }));
    assert.equal(sent().host, "shop.example.com", pasted);
  }
  value(await search(host, { at: "2026-12-20T11:00:00+01:00", host: "" }));
  assert.equal(sent().at, AT);
  assert.equal(sent().host, undefined);
});

test("a search and a history each leave a staff action", async () => {
  const host = hosting();
  value(await search(host, { port: 25, host: "shop.example.com" }));
  value(await host.call("ips.history", { address: IP }));
  assert.deepEqual(
    (await staffActions(host))
      .map((r) => [r.action, r.target, r.detail, r.user_id])
      .sort(),
    [
      [
        "abuse.search",
        IP,
        `${AT}, 15 minutes around, port 25, shop.example.com`,
        "user_1",
      ],
      ["ips.history", IP, null, "user_1"],
    ],
  );
});

test("a search that never ends is written all the same", async () => {
  const host = hosting();
  // Panel, log, then the search itself.
  host.dieAfter(3);
  await assert.rejects(search(host).then(value));
  assert.equal((await staffActions(host)).length, 1);
});

test("a shared address with many customers stays under the calls of a run", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: Array.from({ length: 300 }, (_, i) =>
      match(`team_n${i}`, `app_n${i}`, [conn()]),
    ),
  });
  assert.equal(value(await search(host)).lines.length, 300);
  assert.ok(host.calls.length <= 100);
});

test("the proof holds the ids, both dates and what is missing, and nobody can forge a line", async () => {
  const host = hosting();
  await twoCustomers(host);
  gave(host, "team_1", "2026-12-01T00:00:00.000Z", at("12:00:00"), "app_1");
  answer(host, {
    matches: [
      match("team_1", "app_1", [conn()]),
      match(null, null, [visit({ path: "/a\n2026-12-20 forged" })]),
    ],
    unreachable: ["srv_2"],
  });
  const en = json("locales/en.json") as Record<string, string>;
  const t = (key: string, vars: Record<string, string | number> = {}) => {
    assert.ok(en[key], key);
    return en[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]));
  };
  const text = proofOf(
    t,
    value(await search(host, { host: "shop.example.com", port: 25 })),
  );
  for (const part of [
    IP,
    "2026-12-20 09:45:00 UTC",
    "2026-12-20 10:15:00 UTC",
    "2026-12-01 00:00:00 UTC",
    "2026-12-20 12:00:00 UTC",
    "Mario Rossi",
    "mario@example.com",
    "55",
    "1042",
    "team_1",
    "app_1",
    "172.18.0.2:40000",
    "198.51.100.9:25",
    "server-2",
  ])
    assert.ok(text.includes(part), part);
  assert.ok(!text.split("\n").some((l) => l.startsWith("2026-12-20 forged")));
  assert.ok(!/undefined|null|NaN/.test(text), text);
});
