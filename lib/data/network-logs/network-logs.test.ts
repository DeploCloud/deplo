import { mock, test } from "node:test";
import assert from "node:assert/strict";

import {
  activities,
  activityParams,
} from "../../db/schema/control-plane/activity";
import { AgentTooOldError } from "../../infra/agent-client/errors";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
  HOST_ADDRESSES_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { runWithIdentity } from "../../auth/request-context";
import { seedApp, seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { listActivity } from "../activity";
import {
  assigned,
  AT,
  bench,
  conn,
  IP,
  MEMBER_B,
  MINUTE,
  pooled,
  search,
  setProfile,
  STAFF,
  T,
  setUpBench,
  type Page,
} from "./network-logs-test-helpers";
import {
  MAX_PAGES,
  MAX_ROWS,
  runNetworkLogSearch,
  SEARCH_MS,
  type NetworkLogResult,
} from "./search";
import type { ConnectionRow } from "../../agent/gen/server_logs";
import { HEALTH_HELLO_TIMEOUT_MS } from "../../infra/agent-client/deadlines";
import { LINK_SETTLE_MS } from "../../infra/agent-link/protocol";
import { doorClosed, doorOpened } from "../../infra/agent-link/registry";

setUpBench();

const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;

test("asks only servers that held the IP in the window", async () => {
  for (const id of ["srv_3", "srv_4", "srv_5"])
    await seedServer(bench.db, id, { provisioned: true });
  await pooled(SERVER_1);
  await pooled("srv_2", "shared", "203.0.113.99");
  // Moved away since, but after the window.
  await assigned({ serverId: "srv_3", releasedAt: "2026-12-20T10:30:00Z" });
  // Gone before the window, and given only after it.
  await assigned({ serverId: "srv_4", releasedAt: "2026-12-20T09:00:00Z" });
  await assigned({ serverId: "srv_5", assignedAt: "2026-12-20T10:30:00Z" });
  const res = await search();
  assert.deepEqual(bench.connected.sort(), [SERVER_1, "srv_3"].sort());
  assert.equal(res.searched, 2);
});

test("a search no server can answer says it asked none", async () => {
  assert.equal((await search()).searched, 0);
  assert.deepEqual(bench.connected, []);
});

test("an address not in the pool is searched on the servers that have it now", async () => {
  bench.has = (id) => (id === "srv_2" ? [IP] : ["198.51.100.1"]);
  bench.connections = () => ({ rows: [conn()] });
  const res = await search();
  assert.deepEqual(bench.connected, ["srv_2"]);
  assert.equal(res.searched, 1);
  assert.equal(res.matches[0]!.teamId, TEAM_A);
  assert.equal(res.matches[0]!.rows.length, 1);
  assert.deepEqual(res.unreachable, []);
});

test("an address held on one server then and on another now is read on both", async () => {
  await assigned({ releasedAt: "2026-12-20T10:05:00Z" });
  bench.has = (id) => (id === "srv_2" ? [IP] : []);
  assert.equal((await search()).searched, 2);
  assert.deepEqual(bench.connected.sort(), [SERVER_1, "srv_2"]);
});

test("a server known by its own address is searched though its agent is not asked", async () => {
  bench.has = () => {
    throw new Error("asked");
  };
  const res = await search({ ip: "10.0.0.1" });
  assert.equal(res.searched, 2);
});

test("with no server found, those that could not say are named", async () => {
  bench.has = (id) => (id === "srv_2" ? null : []);
  const res = await search();
  assert.equal(res.searched, 0);
  assert.deepEqual(res.unreachable, [
    { serverId: "srv_2", serverName: "srv_2", reason: "offline" },
  ]);
  // Once a server is known to have it, the others' silence says nothing.
  await pooled(SERVER_1);
  assert.deepEqual((await search()).unreachable, []);
});

test("a server with no agent yet has no log to miss", async () => {
  await seedServer(bench.db, "srv_new");
  bench.has = (id) => (id === "srv_new" ? null : []);
  assert.deepEqual((await search()).unreachable, []);
});

test("a server that is off is not even asked what it has", async () => {
  const asked: string[] = [];
  bench.has = (id) => {
    asked.push(id);
    return [];
  };
  doorOpened(Date.now() - LINK_SETTLE_MS);
  try {
    const res = await search();
    assert.deepEqual(asked, []);
    assert.equal(res.searched, 0);
    assert.equal(res.unreachable.length, 2);
  } finally {
    doorClosed();
  }
});

test(
  "a server slow to say what it has holds the search 3 seconds at most",
  { timeout: 30_000 },
  async () => {
    await pooled(SERVER_1);
    bench.connections = () => ({ rows: [conn()] });
    let silent = () => {};
    const asked = new Promise<void>((r) => (silent = r));
    bench.has = () => {
      silent();
      return new Promise(() => {});
    };
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const running = search();
      await Promise.race([
        asked,
        running.then(() => assert.fail("nobody was asked")),
      ]);
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      mock.timers.tick(HEALTH_HELLO_TIMEOUT_MS);
      const res = await running;
      assert.equal(res.searched, 1);
      assert.equal(res.truncated, false);
      assert.equal(res.matches[0]!.rows.length, 1);
    } finally {
      mock.timers.reset();
    }
  },
);

test("a server offline is listed in unreachable, not an error", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  for (const id of ["srv_3", "srv_4"]) {
    await seedServer(bench.db, id, { provisioned: true });
    await pooled(id);
  }
  await assigned({ serverId: "srv_gone" });
  bench.down["srv_2"] = new Error("offline");
  bench.caps["srv_3"] = [ACCESS_LOG_CAPABILITY];
  bench.down["srv_4"] = new AgentTooOldError("0.5.0");
  bench.connections = () => ({ rows: [conn()] });
  const res = await search();
  assert.deepEqual(
    Object.fromEntries(res.unreachable.map((u) => [u.serverId, u.reason])),
    {
      srv_2: "offline",
      srv_3: "outdated",
      srv_4: "outdated",
      srv_gone: "removed",
    },
  );
  assert.equal(res.matches.find((m) => m.rows.length)!.rows.length, 1);
});

test("a server that stops answering midway keeps what it already said", async () => {
  await pooled();
  bench.connections = (req) => {
    if (req.cursor) throw new Error("deadline");
    return { rows: [conn()], nextCursor: "20261220:1", windowEnd: false };
  };
  const res = await search();
  assert.equal(res.matches[0]!.rows.length, 1);
  assert.equal(res.unreachable[0]!.reason, "stopped");
});

test("maps the IP and time to the team and App that held it", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  bench.connections = () => ({ rows: [conn()] });
  const [match, ...rest] = (await search()).matches;
  assert.deepEqual(rest, []);
  assert.equal(match!.teamId, TEAM_A);
  assert.equal(match!.appId, "prj_web");
  assert.equal(match!.name, "prj_web");
  assert.equal(
    Date.parse(match!.since!),
    Date.parse("2026-12-01T00:00:00.000Z"),
  );
  assert.deepEqual(match!.rows[0], {
    at: AT,
    serverName: SERVER_1,
    protocol: "tcp",
    sourceIp: "172.18.0.2",
    sourcePort: 40000,
    egressIp: IP,
    destinationIp: "198.51.100.9",
    destinationPort: 25,
    container: "web-1",
    network: "",
  });
});

test("on a shared IP each row goes to its own team, with no since", async () => {
  await pooled();
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  bench.connections = () => ({
    rows: [
      conn(),
      conn({ appId: "prj_b" }),
      // Its App was deleted: the network still names the team.
      conn({ appId: "prj_x", slug: "x", network: `deplo-team-${TEAM_B}` }),
      conn({ appId: "", slug: "" }),
    ],
  });
  const { matches } = await search();
  assert.deepEqual(
    matches
      .map((m) => [m.teamId, m.appId, m.name, m.since])
      .sort((a, b) => String(a[2]).localeCompare(String(b[2]))),
    [
      [null, null, null, null],
      [TEAM_B, "prj_b", "prj_b", null],
      [TEAM_A, "prj_web", "prj_web", null],
      [TEAM_B, "prj_x", "x", null],
    ],
  );
});

test("the team that held the IP is named even with no row to show", async () => {
  await assigned({ serverId: "srv_gone" });
  const { matches } = await search();
  assert.equal(matches.length, 1);
  assert.equal(matches[0]!.teamId, TEAM_A);
  assert.ok(matches[0]!.since);
  assert.deepEqual(matches[0]!.rows, []);
});

test("every search writes an Activity row", async () => {
  await search({ port: 25 });
  await search({ host: "Shop.acme.com." });
  const rows = await bench.db.select().from(activities);
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.type, "instance");
    assert.equal(r.actorUserId, STAFF);
  }
  const text = rows.map((r) => r.message).join("\n");
  assert.match(text, /203\.0\.113\.20 · 25/);
  assert.match(text, /203\.0\.113\.20 · shop\.acme\.com/);
  assert.match(text, /2026-12-20 09:45/);
  assert.match(text, /2026-12-20 10:15/);
});

test("a visitor's address is never written in Activity", async () => {
  await search({ visitor: "198.51.100.7", host: "a.acme.com" });
  const [row] = await bench.db.select().from(activities);
  assert.match(
    row!.message,
    /203\.0\.113\.20 · a\.acme\.com · a visitor, from/,
  );
  assert.doesNotMatch(row!.message, /198\.51/);
  const params = await bench.db.select().from(activityParams);
  assert.ok(params.every((p) => !p.value.includes("198.51")));
});

test("no team reads in its Activity that a search was made", async () => {
  await search({ host: "suspect.com" });
  const [row] = await bench.db.select().from(activities);
  assert.equal(row!.teamId, null);
  const read = (userId: string, teamId: string) =>
    runWithIdentity({ userId, teamId }, () => listActivity());
  const about = (list: { message: string }[]) =>
    list.filter((a) => a.message.includes("suspect.com")).length;
  // A member of the very team the admin searched from.
  assert.equal(about(await read(MEMBER_B, TEAM_B)), 0);
  assert.equal(about(await read(STAFF, TEAM_B)), 1);
});

test("the hosting engine searches with nobody on the request, and it is recorded", async () => {
  await pooled();
  bench.connections = () => ({ rows: [conn()] });
  const res = await runNetworkLogSearch(
    { ip: IP, at: AT, windowMinutes: 15 },
    { actor: "Hosting", teamId: TEAM_A },
  );
  assert.equal(res.matches[0]!.appId, "prj_web");
  const [entry] = await bench.db.select().from(activities);
  assert.equal(entry!.actor, "Hosting");
  assert.equal(entry!.teamId, null);
});

test("pages until window_end, across empty pages", async () => {
  await pooled();
  const pages: Page<ConnectionRow>[] = [
    { rows: [conn()], nextCursor: "20261220:1", windowEnd: false },
    { rows: [], nextCursor: "20261220:2", windowEnd: false },
    { rows: [conn()], nextCursor: "20261220:3", windowEnd: true },
  ];
  bench.connections = () => pages[bench.asked.length - 1]!;
  const res = await search({ windowMinutes: 1 });
  assert.deepEqual(
    bench.asked.map((a) => a.req.cursor),
    ["", "20261220:1", "20261220:2"],
  );
  assert.equal(res.matches[0]!.rows.length, 2);
  assert.equal(res.truncated, false);
});

const many = (n: number, unixMs = T) =>
  Array.from({ length: n }, () => conn({ unixMs }));

test("stops at the row cap and says so, but not at exactly the cap", async () => {
  await pooled();
  bench.connections = () => ({ rows: many(MAX_ROWS + 1) });
  const cut = await search({ windowMinutes: 1 });
  assert.equal(cut.truncated, true);
  assert.equal(cut.matches[0]!.rows.length, MAX_ROWS);
  bench.connections = () => ({ rows: many(MAX_ROWS) });
  const whole = await search({ windowMinutes: 1 });
  assert.equal(whole.truncated, false);
  assert.equal(whole.matches[0]!.rows.length, MAX_ROWS);
});

test("two servers together stay under the cap, nearest rows first", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  bench.connections = (_req, server) => ({
    rows: many(MAX_ROWS, server === SERVER_1 ? T - 1000 : T),
  });
  const res = await search({ windowMinutes: 1 });
  assert.equal(res.truncated, true);
  const rows = res.matches.flatMap((m) => m.rows);
  assert.equal(rows.length, MAX_ROWS);
  assert.ok(rows.every((r) => r.serverName === "srv_2"));
});

// A server agent's log: a row each `step` ms, read forward in pages like the real one.
const busyLog =
  (step: number, page = 500) =>
  (req: { cursor: string; sinceUnixMs: number; untilUnixMs: number }) => {
    const start = req.cursor ? Number(req.cursor) : req.sinceUnixMs;
    const rows: ConnectionRow[] = [];
    let at = Math.ceil(start / step) * step;
    for (; at <= req.untilUnixMs && rows.length < page; at += step)
      rows.push(conn({ unixMs: at }));
    return { rows, nextCursor: String(at), windowEnd: at > req.untilUnixMs };
  };

test("a cut search keeps the rows around the time asked, on both sides", async () => {
  await pooled();
  bench.connections = busyLog(100);
  const res = await search({ windowMinutes: 5 });
  assert.equal(res.truncated, true);
  const times = res.matches[0]!.rows.map((r) => Date.parse(r.at));
  assert.equal(times.length, MAX_ROWS);
  assert.ok(times.includes(T));
  assert.ok(times[0]! < T && times[0]! >= T - MINUTE);
  assert.ok(times.at(-1)! > T && times.at(-1)! <= T + MINUTE);
  assert.deepEqual(
    times,
    times.toSorted((a, b) => a - b),
  );
  // It stops once nothing nearer can come, instead of reading the whole window.
  assert.ok(bench.asked.length <= 4, String(bench.asked.length));
});

test("a sparse log is read on both sides of the time, whole", async () => {
  await pooled();
  bench.connections = busyLog(MINUTE);
  const res = await search({ windowMinutes: 60 });
  assert.equal(res.truncated, false);
  assert.equal(res.matches[0]!.rows.length, 121);
});

test("a destination is picked while reading, before the cap", async () => {
  await pooled();
  bench.connections = () => ({
    rows: [
      ...many(MAX_ROWS + 1),
      conn({ destinationIp: "2001:db8::9", unixMs: T + 1000 }),
    ],
  });
  const res = await search({
    destination: "2001:DB8:0::9",
    windowMinutes: 1,
  });
  assert.equal(res.truncated, false);
  assert.deepEqual(
    res.matches.flatMap((m) => m.rows.map((r) => r.destinationIp)),
    ["2001:db8::9"],
  );
});

test("an IPv4 address written as IPv6 is the same address", async () => {
  await pooled();
  await search({
    ip: `::ffff:${IP}`,
    visitor: "::ffff:198.51.100.7",
    port: 25,
  });
  assert.deepEqual([...new Set(bench.asked.map((a) => a.req.matchIp))].sort(), [
    "198.51.100.7",
    IP,
  ]);
});

test("rows a server agent could not keep are said, of either log", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  bench.connections = (_req, server) => ({
    lost: server === "srv_2" ? 5e6 : 0,
  });
  assert.deepEqual((await search()).lost, [
    { serverId: "srv_2", serverName: "srv_2" },
  ]);
  bench.connections = () => ({});
  bench.access = (_req, server) => ({ lost: server === SERVER_1 ? 1 : 0 });
  assert.deepEqual((await search({ host: "a.acme.com" })).lost, [
    { serverId: SERVER_1, serverName: SERVER_1 },
  ]);
  // A server agent from before the counter sends none.
  bench.access = () => ({ lost: undefined });
  assert.deepEqual((await search({ host: "a.acme.com" })).lost, []);
});

test("a log that lost days to its ceiling is said", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  bench.connections = (_req, server) => ({ trimmed: server === "srv_2" });
  assert.deepEqual(
    (await search()).trimmed.map((s) => s.serverId),
    ["srv_2"],
  );
});

test("a server that does not see the IP on itself is said, when it can tell", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  const caps = [EGRESS_LOG_CAPABILITY, HOST_ADDRESSES_CAPABILITY];
  bench.caps = { [SERVER_1]: caps, srv_2: caps };
  bench.addresses = { [SERVER_1]: ["198.51.100.1"], srv_2: [IP] };
  assert.deepEqual(
    (await search()).unseen.map((s) => s.serverId),
    [SERVER_1],
  );
  bench.caps = {};
  assert.deepEqual((await search()).unseen, []);
});

test("an IP that joined the pool after the time asked is said", async () => {
  await pooled(SERVER_1, "shared", IP, "2026-12-22T00:00:00.000Z");
  await pooled("srv_2", "dedicated", IP, "2026-12-22T00:00:00.000Z");
  await assigned({ serverId: "srv_2" });
  assert.deepEqual(
    (await search()).addedLater.map((s) => s.serverId),
    [SERVER_1],
  );
});

test(
  "a caller with less time gets what was read by then, truncated",
  { timeout: 30_000 },
  async () => {
    await pooled();
    let silent = () => {};
    let answer: (p: Page<ConnectionRow>) => void = () => {};
    const asked = new Promise<void>((r) => (silent = r));
    bench.connections = (req) => {
      if (!req.cursor)
        return { rows: [conn()], nextCursor: "20261220:1", windowEnd: false };
      silent();
      return new Promise<Page<ConnectionRow>>((r) => (answer = r));
    };
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      let res: NetworkLogResult | null = null;
      const running = runNetworkLogSearch(
        { ip: IP, at: AT, windowMinutes: 1 },
        { actor: "Hosting", ms: 7000 },
      ).then((r) => (res = r));
      await asked;
      mock.timers.tick(6999);
      await new Promise((r) => setImmediate(r));
      assert.equal(res, null);
      mock.timers.tick(1);
      await Promise.race([
        running,
        (async () => {
          for (let i = 0; i < 500; i++)
            await new Promise((r) => setImmediate(r));
        })(),
      ]);
      assert.equal(res!.truncated, true);
      assert.equal(res!.matches[0]!.rows.length, 1);
      assert.deepEqual(res!.unreachable, []);
    } finally {
      answer({});
      mock.timers.reset();
    }
  },
);

test(
  "a search ends after its time with what it has, even while a server is silent",
  { timeout: 30_000 },
  async () => {
    await pooled(SERVER_1);
    await pooled("srv_2");
    let silent = () => {};
    const asked = new Promise<void>((r) => (silent = r));
    let answer: (p: Page<ConnectionRow>) => void = () => {};
    bench.connections = (req, server) => {
      if (server === "srv_2") return { rows: [conn()] };
      if (!req.cursor)
        return { rows: [conn()], nextCursor: "20261220:1", windowEnd: false };
      silent();
      return new Promise<Page<ConnectionRow>>((r) => (answer = r));
    };
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const running = search({ windowMinutes: 1 });
      await asked;
      // The other server's rows are in by now.
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      mock.timers.tick(SEARCH_MS);
      const res = await running;
      assert.equal(res.truncated, true);
      assert.equal(res.matches[0]!.rows.length, 2);
      const before = bench.asked.length;
      answer({ rows: [conn()], nextCursor: "20261220:2", windowEnd: false });
      await new Promise((r) => setImmediate(r));
      assert.equal(bench.asked.length, before);
      assert.equal(res.matches[0]!.rows.length, 2);
    } finally {
      mock.timers.reset();
    }
  },
);

test(
  "a server the time ran out on before any page is named, not called cut",
  { timeout: 30_000 },
  async () => {
    await pooled(SERVER_1);
    await pooled("srv_2");
    let silent = () => {};
    const asked = new Promise<void>((r) => (silent = r));
    let answer: (p: Page<ConnectionRow>) => void = () => {};
    bench.connections = (_req, server) => {
      if (server === "srv_2") return { rows: [conn()] };
      silent();
      return new Promise<Page<ConnectionRow>>((r) => (answer = r));
    };
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const running = search({ windowMinutes: 1 });
      await asked;
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      mock.timers.tick(SEARCH_MS);
      const res = await running;
      assert.deepEqual(
        res.unread.map((s) => s.serverId),
        [SERVER_1],
      );
      assert.equal(res.truncated, false);
      assert.equal(res.matches[0]!.rows.length, 1);
    } finally {
      answer({});
      mock.timers.reset();
    }
  },
);

test("one search at a time reads a server", async () => {
  await pooled();
  let now = 0;
  let most = 0;
  bench.connections = async () => {
    most = Math.max(most, ++now);
    await new Promise((r) => setImmediate(r));
    now--;
    return {};
  };
  await Promise.all([search(), search(), search()]);
  assert.equal(most, 1);
});

test("a log that never ends stops at the page cap and says so", async () => {
  await pooled();
  bench.connections = () => ({ nextCursor: "20261220:1", windowEnd: false });
  assert.equal((await search()).truncated, true);
  assert.equal(bench.asked.length, MAX_PAGES);
});

test("a server answering gap is listed in incomplete", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  bench.connections = (req, server) =>
    server === "srv_2"
      ? {}
      : req.cursor
        ? { gap: false }
        : { gap: true, nextCursor: "20261220:1", windowEnd: false };
  const res = await search();
  assert.deepEqual(
    res.incomplete.map((s) => s.serverId),
    [SERVER_1],
  );
});

test("connections get match_ip, access logs get match_host", async () => {
  await pooled();
  const window = {
    cursor: "",
    sinceUnixMs: T - MINUTE,
    untilUnixMs: T + MINUTE,
    limit: 5000,
  };
  const windowMinutes = 1;
  await search({ windowMinutes, port: 25, host: "shop.acme.com" });
  await search({ windowMinutes, visitor: "198.51.100.7" });
  await search({ windowMinutes });
  assert.deepEqual(
    bench.asked.map(({ rpc, req }) => ({ rpc, ...req })),
    [
      {
        rpc: "connections",
        ...window,
        matchIp: IP,
        matchHost: "",
        matchPort: 25,
      },
      {
        rpc: "access",
        ...window,
        matchIp: "",
        matchHost: "shop.acme.com",
        matchPort: 0,
      },
      {
        rpc: "access",
        ...window,
        matchIp: "198.51.100.7",
        matchHost: "",
        matchPort: 0,
      },
      {
        rpc: "connections",
        ...window,
        matchIp: IP,
        matchHost: "",
        matchPort: 0,
      },
    ],
  );
});

test("only an instance admin of a hosting Deplo searches", async () => {
  await pooled();
  await assert.rejects(search({}, USER_1), refusal("access.instanceAdminOnly"));
  setProfile("standard");
  await assert.rejects(search(), refusal("servers.networkLogs.hostingOnly"));
  assert.deepEqual(bench.connected, []);
  assert.deepEqual(await bench.db.select().from(activities), []);
});

test("a search that makes no sense is refused before any server is asked", async () => {
  await pooled();
  for (const [over, key] of [
    [{ ip: "acme" }, "servers.ipPool.notAnAddress"],
    [{ visitor: "acme" }, "servers.ipPool.notAnAddress"],
    [{ destination: "acme" }, "servers.ipPool.notAnAddress"],
    [{ host: "https://acme.com/x" }, "servers.networkLogs.host"],
    [{ at: "yesterday" }, "servers.networkLogs.time"],
    [{ windowMinutes: 0 }, "servers.networkLogs.window"],
    [{ windowMinutes: 1441 }, "servers.networkLogs.window"],
    [{ port: 70000 }, "servers.networkLogs.port"],
  ] as const)
    await assert.rejects(search(over), refusal(key), JSON.stringify(over));
  assert.deepEqual(bench.connected, []);
});
