import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import type {
  AccessRow,
  ConnectionRow,
  ReadServerLogRequest,
} from "../../agent/gen/server_logs";
import { runWithIdentity } from "../../auth/request-context";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { domains } from "../../db/schema/control-plane/domains";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentTooOldError } from "../../infra/agent-client/errors";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  MAX_PAGES,
  MAX_ROWS,
  runNetworkLogSearch,
  searchNetworkLogs,
  type NetworkLogSearch,
} from "./search";

const STAFF = "user_staff";
const PROFILE = Symbol.for("deplo.instance-profile");
const IP = "203.0.113.20";
const AT = "2026-12-20T10:00:00.000Z";
const T = Date.parse(AT);
const BOTH = [EGRESS_LOG_CAPABILITY, ACCESS_LOG_CAPABILITY];

interface Page<R> {
  rows?: R[];
  nextCursor?: string;
  gap?: boolean;
  windowEnd?: boolean;
}
type Read<R> = (req: ReadServerLogRequest, server: string) => Page<R>;

let db: TestDb;
let pg: PGlite;
let asked: { server: string; rpc: string; req: ReadServerLogRequest }[] = [];
let connected: string[] = [];
let caps: Record<string, string[]> = {};
let down: Record<string, Error> = {};
let connections: Read<ConnectionRow>;
let access: Read<AccessRow>;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(async (server) => {
    connected.push(server);
    if (down[server]) throw down[server];
    const answer =
      (rpc: string, read: () => Read<unknown>) =>
      async (req: ReadServerLogRequest) => {
        asked.push({ server, rpc, req });
        const page = read()(req, server);
        return {
          rows: [],
          nextCursor: "",
          gap: false,
          windowEnd: true,
          ...page,
        };
      };
    return {
      hello: async () => ({ capabilities: caps[server] ?? BOTH }),
      readConnectionLog: answer("connections", () => connections),
      readAccessLog: answer("access", () => access),
      close() {},
    } as unknown as AgentConnection;
  });
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

const setProfile = (profile: "standard" | "hosting") => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = profile;
};

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table server_ip_addresses, ip_assignments, domains, instance_settings, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  setProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await pg.exec(
    `update users set two_factor_enabled = true where id = '${STAFF}'`,
  );
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedServer(db, "srv_2", { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web" });
  asked = [];
  connected = [];
  caps = {};
  down = {};
  connections = () => ({});
  access = () => ({});
});

const search = (over: Partial<NetworkLogSearch> = {}, userId = STAFF) =>
  runWithIdentity({ userId, teamId: userId === STAFF ? TEAM_B : TEAM_A }, () =>
    searchNetworkLogs({ ip: IP, at: AT, windowMinutes: 15, ...over }),
  );
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const pooled = (
  serverId = SERVER_1,
  kind: "shared" | "dedicated" = "shared",
  address = IP,
) =>
  db
    .insert(serverIpAddresses)
    .values({ serverId, address, kind, createdAt: AT });
const assigned = (over: Partial<typeof ipAssignments.$inferInsert> = {}) =>
  db.insert(ipAssignments).values({
    id: `ipa_${Math.random()}`,
    serverId: SERVER_1,
    address: IP,
    teamId: TEAM_A,
    teamName: "Team A",
    assignedBy: "staff",
    assignedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  });
const conn = (over: Partial<ConnectionRow> = {}): ConnectionRow => ({
  unixMs: T,
  protocol: "tcp",
  sourceIp: "172.18.0.2",
  sourcePort: 40000,
  destinationIp: "198.51.100.9",
  destinationPort: 25,
  egressIp: IP,
  network: "",
  container: "web-1",
  appId: "prj_web",
  slug: "web",
  teamId: "",
  ...over,
});
const visit = (over: Partial<AccessRow> = {}): AccessRow => ({
  unixMs: T,
  host: "shop.acme.com",
  method: "GET",
  path: "/",
  status: 200,
  clientIp: "198.51.100.7",
  bytes: 10,
  durationMs: 3,
  router: "deplo-web@docker",
  service: "deplo-web@docker",
  ...over,
});

test("asks only servers that held the IP in the window", async () => {
  for (const id of ["srv_3", "srv_4", "srv_5"])
    await seedServer(db, id, { provisioned: true });
  await pooled(SERVER_1);
  await pooled("srv_2", "shared", "203.0.113.99");
  // Moved away since, but after the window.
  await assigned({ serverId: "srv_3", releasedAt: "2026-12-20T10:30:00Z" });
  // Gone before the window, and given only after it.
  await assigned({ serverId: "srv_4", releasedAt: "2026-12-20T09:00:00Z" });
  await assigned({ serverId: "srv_5", assignedAt: "2026-12-20T10:30:00Z" });
  const res = await search();
  assert.deepEqual(connected.sort(), [SERVER_1, "srv_3"].sort());
  assert.equal(res.searched, 2);
});

test("a search no server can answer says it asked none", async () => {
  assert.equal((await search()).searched, 0);
  assert.deepEqual(connected, []);
});

test("a server offline is listed in unreachable, not an error", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  for (const id of ["srv_3", "srv_4"]) {
    await seedServer(db, id, { provisioned: true });
    await pooled(id);
  }
  await assigned({ serverId: "srv_gone" });
  down["srv_2"] = new Error("offline");
  caps["srv_3"] = [ACCESS_LOG_CAPABILITY];
  down["srv_4"] = new AgentTooOldError("0.5.0");
  connections = () => ({ rows: [conn()] });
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
  assert.equal(res.matches[0]!.rows.length, 1);
});

test("a server that stops answering midway keeps what it already said", async () => {
  await pooled();
  connections = (req) => {
    if (req.cursor) throw new Error("deadline");
    return { rows: [conn()], nextCursor: "20261220:1", windowEnd: false };
  };
  const res = await search();
  assert.equal(res.matches[0]!.rows.length, 1);
  assert.equal(res.unreachable[0]!.reason, "offline");
});

test("maps the IP and time to the team and App that held it", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  connections = () => ({ rows: [conn()] });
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
  });
});

test("on a shared IP each row goes to its own team, with no since", async () => {
  await pooled();
  await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  connections = () => ({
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
      [TEAM_B, null, "x", null],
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
  const rows = await db.select().from(activities);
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

test("the hosting engine searches with nobody on the request, and it is recorded", async () => {
  await pooled();
  connections = () => ({ rows: [conn()] });
  const res = await runNetworkLogSearch(
    { ip: IP, at: AT, windowMinutes: 15 },
    { actor: "Hosting" },
  );
  assert.equal(res.matches[0]!.appId, "prj_web");
  const [entry] = await db.select().from(activities);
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
  connections = () => pages[asked.length - 1]!;
  const res = await search();
  assert.deepEqual(
    asked.map((a) => a.req.cursor),
    ["", "20261220:1", "20261220:2"],
  );
  assert.equal(res.matches[0]!.rows.length, 2);
  assert.equal(res.truncated, false);
});

test("stops at the row cap and says so, but not at exactly the cap", async () => {
  await pooled();
  const many = (n: number) => Array.from({ length: n }, () => conn());
  connections = (req) => ({ rows: many(req.limit), windowEnd: false });
  const cut = await search();
  assert.equal(cut.truncated, true);
  assert.equal(cut.matches[0]!.rows.length, MAX_ROWS);
  connections = () => ({ rows: many(MAX_ROWS), windowEnd: true });
  const whole = await search();
  assert.equal(whole.truncated, false);
  assert.equal(whole.matches[0]!.rows.length, MAX_ROWS);
});

test("two servers together stay under the cap, oldest rows first", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  connections = (_req, server) => ({
    rows: Array.from({ length: MAX_ROWS }, () =>
      conn({ unixMs: server === SERVER_1 ? T + 1000 : T }),
    ),
  });
  const res = await search();
  assert.equal(res.truncated, true);
  const rows = res.matches.flatMap((m) => m.rows);
  assert.equal(rows.length, MAX_ROWS);
  assert.ok(rows.every((r) => r.serverName === "srv_2"));
});

test("a log that never ends stops at the page cap and says so", async () => {
  await pooled();
  connections = () => ({ nextCursor: "20261220:1", windowEnd: false });
  assert.equal((await search()).truncated, true);
  assert.equal(asked.length, MAX_PAGES);
});

test("a server answering gap is listed in incomplete", async () => {
  await pooled(SERVER_1);
  await pooled("srv_2");
  connections = (req, server) =>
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
    sinceUnixMs: T - 15 * 60_000,
    untilUnixMs: T + 15 * 60_000,
    limit: MAX_ROWS + 1,
  };
  await search({ port: 25, host: "shop.acme.com" });
  await search({ visitor: "198.51.100.7" });
  await search();
  assert.deepEqual(
    asked.map(({ rpc, req }) => ({ rpc, ...req })),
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

test("a visit goes to the App its domain and path belong to", async () => {
  await pooled();
  await seedApp(db, { id: "prj_api", slug: "api" });
  const domain = (id: string, appId: string, pathPrefix: string | null) => ({
    id,
    appId,
    name: "shop.acme.com",
    pathPrefix,
    status: "valid",
    isPrimary: true,
    ssl: true,
    createdAt: AT,
  });
  await db
    .insert(domains)
    .values([
      domain("dom_1", "prj_web", null),
      domain("dom_2", "prj_api", "/api"),
    ]);
  access = () => ({
    rows: [
      visit({ path: "/apis" }),
      visit({ path: "/api/x", host: "SHOP.acme.com" }),
      visit({ host: "gone.acme.com" }),
    ],
  });
  const { matches } = await search({ host: "shop.acme.com" });
  assert.deepEqual(
    Object.fromEntries(matches.map((m) => [m.appId, m.rows[0]!.path])),
    { prj_web: "/apis", prj_api: "/api/x", null: "/" },
  );
});

test("only an instance admin of a hosting Deplo searches", async () => {
  await pooled();
  await assert.rejects(search({}, USER_1), refusal("access.instanceAdminOnly"));
  setProfile("standard");
  await assert.rejects(search(), refusal("servers.networkLogs.hostingOnly"));
  assert.deepEqual(connected, []);
  assert.deepEqual(await db.select().from(activities), []);
});

test("a search that makes no sense is refused before any server is asked", async () => {
  await pooled();
  for (const [over, key] of [
    [{ ip: "acme" }, "servers.ipPool.notAnAddress"],
    [{ visitor: "acme" }, "servers.ipPool.notAnAddress"],
    [{ host: "https://acme.com/x" }, "servers.networkLogs.host"],
    [{ at: "yesterday" }, "servers.networkLogs.time"],
    [{ windowMinutes: 0 }, "servers.networkLogs.window"],
    [{ windowMinutes: 1441 }, "servers.networkLogs.window"],
    [{ port: 70000 }, "servers.networkLogs.port"],
  ] as const)
    await assert.rejects(search(over), refusal(key), JSON.stringify(over));
  assert.deepEqual(connected, []);
});
