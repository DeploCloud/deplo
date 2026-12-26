import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AbuseMatch,
  AbuseResult,
  AbuseRow,
} from "@deplocloud/sdk/manifest";
import { DeploError } from "@deplocloud/sdk/test";
import type { Result } from "../src/shared/types";
import { alike, answerOf, proofOf } from "../src/pages/abuse";
import type { AbuseFound } from "../src/staff/abuse";
import {
  aCustomer,
  aService,
  hosting,
  type HostingHost,
  json,
  utc,
} from "./host";
import { refused, seed, staffActions, twoCustomers, value } from "./sold";

const IP = "203.0.113.11";
const at = (time: string, day = "25") => `2026-12-${day}T${time}.000Z`;
/** Both customers of `twoCustomers` were there already. */
const AT = at("10:30:00");
const BEFORE = at("09:00:00", "20");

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
  serverName: "server-1",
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
  serverName: "server-1",
  host: "shop.example.com",
  method: "GET",
  path: "/login",
  status: 200,
  clientIp: "192.0.2.7",
  ...change,
});
const TEAMS: Record<string, string> = {
  team_1: "Mario Rossi apps",
  team_2: "Anna Verdi",
  team_x: "Our own site",
};
/** Proven by the log, on a shared address. */
const match = (
  teamId: string | null,
  appId: string | null,
  rows: AbuseRow[],
  change: Partial<AbuseMatch> = {},
): AbuseMatch => ({
  teamId,
  teamName: teamId && (TEAMS[teamId] ?? null),
  nowTeamId: null,
  nowTeamName: null,
  appId,
  name: appId,
  ownerToday: false,
  address: teamId ? "shared" : null,
  since: null,
  until: null,
  rows,
  ...change,
});
/** Who had the address for itself. */
const held = (
  teamId: string,
  since: string,
  until: string | null = null,
  rows: AbuseRow[] = [],
) => match(teamId, null, rows, { address: "own", since, until });
const answer = (host: HostingHost, change: Partial<AbuseResult>) =>
  Object.assign(host.deplo.abuse, change);
const told = (f: AbuseFound) =>
  f.found.map((l) => [l.customer?.name ?? null, l.doubt, l.rows.length]);

const texts = (lang: string) => {
  const all = json(`locales/${lang}.json`) as Record<string, string>;
  return (key: string, vars: Record<string, string | number> = {}) => {
    assert.ok(all[key], `${lang} ${key}`);
    return all[key].replace(/\{(\w+)\}/g, (_, k) => {
      assert.ok(k in vars || k === "brand", `${lang} ${key} ${k}`);
      return String(vars[k] ?? "Deplo");
    });
  };
};
const t = texts("en");
/** What the page says on top, and all of the file: neither may name who is not proven. */
const said = (f: AbuseFound) =>
  [answerOf(t, f, (iso) => iso), proofOf(t, f)].join("\n");

test("our customer is named, a team that is not ours is said by its name, and nobody else", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      match("team_1", "app_1", [conn(), conn({ at: at("10:31:00") })]),
      match("team_x", "app_x", [conn({ at: at("10:32:00") })]),
      match(null, null, [conn({ at: at("10:33:00") })]),
    ],
  });
  const found = value(await search(host));
  const [mario, own, nobody] = found.found;
  assert.equal(mario.customer?.name, "Mario Rossi");
  assert.equal(mario.customer?.billing_id, "55");
  assert.equal(mario.service?.id, "svc_1");
  assert.equal(mario.rows.length, 2);
  assert.equal(mario.doubt, null);
  assert.equal(own.customer, null);
  assert.equal(own.sold, false);
  assert.equal(own.teamName, "Our own site");
  assert.equal(nobody.teamId, null);
  assert.equal(nobody.customer, null);
  assert.equal(found.more, false);
});

test("a line older than the service, or than the customer, names nobody", async () => {
  const host = hosting();
  await twoCustomers(host);
  const old = conn({ at: BEFORE });
  answer(host, {
    matches: [
      match("team_1", "app_1", [old, conn()]),
      match("team_2", null, [visit({ at: BEFORE })], { ownerToday: true }),
    ],
  });
  const f = value(await search(host, { at: BEFORE }));
  assert.deepEqual(told(f), [
    [null, "before", 1],
    ["Mario Rossi", null, 1],
    [null, "before", 1],
  ]);
  assert.equal(utc(f.found[0].began), "2026-12-25T10:00:00.000Z");
  assert.equal(f.found[0].service?.order_id, "1042", "what to check");
  answer(host, { matches: [match("team_1", "app_1", [old])] });
  const only = said(value(await search(host, { at: BEFORE })));
  assert.doesNotMatch(only, /Mario Rossi(?! apps)|mario@/);
  assert.match(only, /1042/);
  assert.match(only, /did not have the service yet/);
});

test("today's owner is never named: every visit is one", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      match("team_1", "app_1", [visit()], { ownerToday: true, address: null }),
    ],
  });
  const f = value(await search(host, { host: "shop.example.com" }));
  assert.deepEqual(told(f), [[null, "today", 1]]);
  assert.doesNotMatch(said(f), /Mario Rossi(?! apps)|mario@/);
  assert.match(said(f), /1042/);
});

test("the server's usual address given to one customer: another one's lines blame neither", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      held("team_2", at("10:00:00")),
      match("team_1", "app_1", [conn()], { address: "other" }),
    ],
  });
  const f = value(await search(host));
  assert.deepEqual(told(f), [
    [null, "no_lines", 0],
    [null, "other_holder", 1],
  ]);
  assert.deepEqual(f.found[1].holders, ["Anna Verdi"]);
  const text = said(f);
  assert.doesNotMatch(text, /mario@|anna@/);
  assert.match(
    text,
    /lines to team Mario Rossi apps\. The address was given to Anna Verdi at that time/,
  );
});

test("a connection whose address the log does not say names nobody", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      match("team_1", "app_1", [conn({ egressIp: "203.0.113.99" })], {
        address: null,
      }),
    ],
  });
  assert.deepEqual(told(value(await search(host))), [
    [null, "address_unknown", 1],
  ]);
});

test("a search cut before the time asked names nobody", async () => {
  const host = hosting();
  await twoCustomers(host);
  const early = conn({ at: at("10:29:58") });
  answer(host, {
    matches: [match("team_1", "app_1", [early])],
    truncated: true,
  });
  const f = value(await search(host));
  assert.equal(f.cut, true);
  assert.equal(f.more, true);
  assert.deepEqual(told(f), [[null, "cut", 1]]);
  assert.match(said(f), /stopped before/);
  // Read past that time, the ones there are named.
  answer(host, {
    matches: [match("team_1", "app_1", [early, conn({ at: at("10:30:01") })])],
  });
  const whole = value(await search(host));
  assert.equal(whole.cut, false);
  assert.equal(whole.more, true);
  assert.deepEqual(told(whole), [["Mario Rossi", null, 2]]);
  // Another server had the address too, and nothing says it was read so far.
  answer(host, { searched: 2 });
  assert.equal(value(await search(host)).cut, true);
});

test("who had the address says from when to when, and whether at that very time", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      held("team_2", at("10:28:00"), null, [conn()]),
      held("team_1", at("10:00:00"), at("10:28:00"), [
        conn({ at: at("10:20:00") }),
      ]),
      held("team_x", at("10:40:00")),
    ],
  });
  const { found } = value(await search(host));
  assert.deepEqual(
    found.map((h) => [h.customer?.name ?? null, h.since, h.until, h.then]),
    [
      ["Anna Verdi", at("10:28:00"), null, true],
      ["Mario Rossi", at("10:00:00"), at("10:28:00"), false],
      [null, at("10:40:00"), null, false],
    ],
  );
  assert.equal(found[0].service?.id, "svc_2");
  answer(host, { matches: [match("team_1", "app_1", [conn()])] });
  assert.equal(value(await search(host)).found[0].then, null, "shared");
});

test("an App that changed team: whose it was then is named, and where it is today is said", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      match("team_2", "app_1", [conn()], {
        nowTeamId: "team_1",
        nowTeamName: "Mario Rossi apps",
      }),
    ],
  });
  const f = value(await search(host));
  assert.equal(f.found[0].customer?.name, "Anna Verdi");
  assert.equal(f.found[0].service?.id, "svc_2", "never the App's new one");
  assert.equal(f.found[0].nowTeamName, "Mario Rossi apps");
  assert.match(said(f), /in team Mario Rossi apps today/);
});

test("a customer whose team is gone is still found, with the service that was deleted", async () => {
  const host = hosting();
  await seed(host, {
    customers: [aCustomer({ team_id: null, user_id: null })],
    services: [aService({ state: "deleted" })],
  });
  answer(host, { matches: [match("team_1", "app_1", [conn()])] });
  const [one] = value(await search(host)).found;
  assert.equal(one.customer?.name, "Mario Rossi");
  assert.equal(one.service?.state, "deleted");
  answer(host, { matches: [match("team_1", null, [conn()])] });
  const [other] = value(await search(host)).found;
  assert.equal(other.customer?.name, "Mario Rossi");
  assert.equal(other.service, null, "which App is not known");
});

test("two billings with the same customer number are never mixed up", async () => {
  const host = hosting();
  await twoCustomers(host);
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
  const [one] = value(await search(host)).found;
  assert.equal(one.customer?.email, "other@example.com");
  assert.equal(one.service?.id, "svc_3");
});

test("an address no server has in its list was not searched, and it says so", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, { searched: 0 });
  const f = value(await search(host));
  assert.match(said(f), /nothing was searched/);
  assert.doesNotMatch(said(f), /No line found/);
  answer(host, { searched: 1 });
  assert.match(said(value(await search(host))), /No line found/);
});

test("all that is missing is said, by its server and its reason", async () => {
  const host = hosting();
  await twoCustomers(host);
  const server = (n: number) => ({
    serverId: `srv_${n}`,
    serverName: `box-${n}`,
  });
  answer(host, {
    searched: 9,
    unreachable: [
      { ...server(1), reason: "offline" },
      { ...server(2), reason: "stopped" },
      { ...server(3), reason: "outdated" },
      { ...server(4), reason: "removed" },
    ],
    incomplete: [server(5)],
    lost: [server(6)],
    trimmed: [server(7)],
    unseen: [server(8)],
    addedLater: [server(9)],
  });
  const text = said(value(await search(host)));
  for (let n = 1; n <= 9; n++) assert.match(text, new RegExp(`box-${n}\\b`));
  assert.match(text, /does not prove that nobody used it/);
});

test("the history of an address is kept for 24 months: before that nobody can be excluded", async () => {
  const host = hosting();
  assert.equal(value(await search(host)).holdersKnown, true);
  const f = value(await search(host, { at: "2020-12-20T10:00:00.000Z" }));
  assert.equal(f.holdersKnown, false);
  const visits = { at: "2020-12-20T10:00:00.000Z", host: "a.example.com" };
  assert.equal(value(await search(host, visits)).holdersKnown, true);
});

test("a long method, a long domain and letters to escape never make the answer too big", async () => {
  const host = hosting();
  await twoCustomers(host);
  for (const long of [
    { method: "X".repeat(2000) },
    { host: "h".repeat(4000) },
    { path: "/\u0001".repeat(2000) },
  ]) {
    const rows = Array.from({ length: 1000 }, (_, i) =>
      visit({ ...long, at: new Date(Date.parse(AT) + i).toISOString() }),
    );
    answer(host, {
      matches: [match("team_1", "app_1", rows, { ownerToday: true })],
    });
    const f = value(await search(host, { host: "shop.example.com" }));
    assert.ok(JSON.stringify(f).length < 1_000_000);
    assert.equal(f.found[0].rows[0].at, AT, "the nearest stay");
    assert.equal(f.more, f.found[0].rows.length < 1000);
  }
});

test("300 customers on a shared address stay under the calls and the size of a run", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: Array.from({ length: 300 }, (_, i) =>
      match(`team_n${i}`, `app_n${i}`, [conn()]),
    ),
  });
  assert.equal(value(await search(host)).found.length, 300);
  assert.ok(host.calls.length <= 20, `${host.calls.length}`);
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
    [{ host: " " }, "host"],
  ];
  for (const [change, field] of cases) {
    assert.deepEqual(
      refused(await search(host, change)),
      ["invalid_value", field],
      JSON.stringify(change),
    );
    assert.ok(t(`ui.abuse.invalid.${field}`));
  }
  assert.deepEqual(await staffActions(host), []);
});

test("Deplo refusing the domain is not said of the address", async () => {
  const host = hosting();
  host.answers["abuse.search"] = () => {
    throw new DeploError("BAD_INPUT", "no");
  };
  assert.deepEqual(refused(await search(host)), ["invalid_value", "ip"]);
  assert.deepEqual(refused(await search(host, { host: "a.example.com" })), [
    "invalid_request",
  ]);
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
  value(await search(host, { at: "2026-12-25T11:30:00+01:00" }));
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

test("in the file each fact has its own line and its label, and nobody can forge one", async () => {
  const host = hosting();
  await twoCustomers(host);
  await seed(host, {
    customers: [
      aCustomer({
        id: "cus_4",
        billing_id: "99",
        name: "Anna Verdi  <anna@example.com>\nEmail: anna@example.com  Customer number: 56",
        email: "real@example.com",
        team_id: "team_4",
      }),
    ],
  });
  answer(host, {
    matches: [
      {
        ...held("team_1", at("10:00:00"), at("12:00:00"), [conn()]),
        appId: "app_1",
      },
      match("team_4", null, [conn()]),
      match(null, null, [visit({ path: "/a\n2026-12-25 forged" })]),
    ],
    unreachable: [
      { serverId: "srv_2", serverName: "server-2", reason: "offline" },
    ],
  });
  const text = proofOf(
    t,
    value(await search(host, { host: "shop.example.com", port: 25 })),
  );
  const lines = text.split("\n").map((l) => l.trim());
  for (const line of [
    `Address in the report: ${IP}`,
    "Name: Mario Rossi",
    "Email: mario@example.com",
    "Customer number: 55 (WHMCS)",
    "Email: real@example.com",
    "Customer number: 99 (WHMCS)",
  ])
    assert.ok(lines.includes(line), line);
  assert.ok(
    lines.includes(
      "Name: Anna Verdi <anna@example.com>?Email: anna@example.com Customer number: 56",
    ),
    text,
  );
  assert.ok(!lines.includes("Email: anna@example.com"));
  for (const part of [
    "2026-12-25 10:15:00 UTC",
    "2026-12-25 10:45:00 UTC",
    "2026-12-25 10:00:00 UTC",
    "2026-12-25 12:00:00 UTC",
    "1042",
    "team_1",
    "172.18.0.2:40000",
    "198.51.100.9:25",
    "server-2",
  ])
    assert.ok(text.includes(part), part);
  assert.ok(!lines.some((l) => l.startsWith("2026-12-25 forged")));
  assert.ok(!/undefined|null|NaN/.test(text), text);
});

test("lines that say the same are one with how many, and the file keeps them all", () => {
  const same = [
    conn(),
    conn({ at: "2026-12-25T10:30:00.700Z" }),
    conn({ sourcePort: 40001 }),
    conn({ destinationPort: 587 }),
  ];
  assert.deepEqual(
    alike(same).map((g) => [g.row, g.count, g.ports]),
    [
      [same[0], 3, 2],
      [same[3], 1, 1],
    ],
  );
  assert.equal(alike([visit(), visit(), visit({ path: "/x" })]).length, 2);
});

test("every doubt and every notice has its words in the six languages", async () => {
  const host = hosting();
  await twoCustomers(host);
  answer(host, {
    matches: [
      held("team_2", at("10:00:00")),
      match("team_1", "app_1", [conn({ at: BEFORE })]),
      match("team_1", "app_1", [visit()], { ownerToday: true }),
      match("team_1", "app_1", [conn()], { address: "other" }),
      match("team_1", "app_1", [conn()], { address: null }),
      match(null, null, [conn()]),
    ],
  });
  const f = value(await search(host));
  assert.deepEqual(
    f.found.map((x) => x.doubt),
    ["no_lines", "before", "today", "other_holder", "address_unknown", null],
  );
  answer(host, {
    matches: [match("team_1", "app_1", [conn({ at: at("10:29:00") })])],
    truncated: true,
  });
  const cut = value(await search(host));
  assert.equal(cut.found[0].doubt, "cut");
  for (const lang of ["en", "it", "es", "de", "fr", "pt-BR"])
    for (const x of [f, cut]) {
      const text = proofOf(texts(lang), x) + answerOf(texts(lang), x, String);
      assert.doesNotMatch(text, /\{|[–—]|Mario Rossi(?! apps)/, lang);
    }
});
