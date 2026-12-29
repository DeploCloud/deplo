import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { apps } from "../../db/schema/control-plane/apps";
import { databases } from "../../db/schema/control-plane/databases";
import { domains } from "../../db/schema/control-plane/domains";
import { teams } from "../../db/schema/control-plane/identity";
import { workloadTransfers } from "../../db/schema/control-plane/network";
import { environments, projects } from "../../db/schema/control-plane/projects";
import { domainRouterKey } from "../../deploy/compose-stack/domain-routers";
import { seedApp, seedPreview, SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import {
  assigned,
  AT,
  bench,
  conn,
  MINUTE,
  pooled,
  search,
  T,
  setUpBench,
  visit,
} from "./network-logs-test-helpers";
import { sweepWorkloadTransfers } from "../workload-transfers";
import type { NetworkLogMatch } from "./search";

setUpBench();

const OLD = "2026-01-01T00:00:00.000Z";
const A_NET = `deplo-team-${TEAM_A}`;

const seedDb = (teamId = TEAM_A) =>
  bench.db.insert(databases).values({
    id: "db_1",
    teamId,
    name: "orders",
    type: "postgres",
    version: "18",
    username: "u",
    dbName: "d",
    status: "active",
    serverId: SERVER_1,
    host: "db-orders",
    port: 5432,
    connectionStringEnc: "x",
    exposedPublicly: false,
    sizeMb: 0,
    createdAt: OLD,
  });
const domain = (
  appId: string,
  over: Partial<typeof domains.$inferInsert> = {},
) =>
  bench.db.insert(domains).values({
    id: `dom_${Math.random()}`,
    appId,
    name: "shop.acme.com",
    status: "valid",
    isPrimary: false,
    ssl: true,
    createdAt: OLD,
    ...over,
  });
/** Moves to another team, a day after the time asked unless told. */
const moved = (
  workloadId: string,
  toTeamId: string,
  at = "2026-12-21T10:00:00.000Z",
  fromTeamId = TEAM_A,
) =>
  bench.db.insert(workloadTransfers).values({
    id: `wtr_${Math.random()}`,
    kind: workloadId.startsWith("db_") ? "database" : "app",
    workloadId,
    fromTeamId,
    toTeamId,
    at,
  });
const moveApp = async (id: string, teamId: string, at?: string) => {
  await bench.db.update(apps).set({ teamId }).where(eq(apps.id, id));
  await moved(id, teamId, at);
};
const who = (m: NetworkLogMatch | undefined) =>
  m && {
    team: m.teamId,
    now: m.nowTeamId,
    app: m.appId,
    name: m.name,
    today: m.ownerToday,
    address: m.address,
    rows: m.rows.length,
  };
const connections = async (
  ...rows: Partial<Parameters<typeof conn>[0] & object>[]
) => {
  bench.connections = () => ({ rows: rows.map(conn) });
  return (await search()).matches;
};
const visits = async (...rows: NonNullable<Parameters<typeof visit>[0]>[]) => {
  bench.access = () => ({ rows: rows.map(visit) });
  return (await search({ host: "shop.acme.com" })).matches;
};

test("an App transferred since is still its team's of that time, and says whose it is now", async () => {
  await pooled();
  await moveApp("prj_web", TEAM_B);
  const matches = await connections({ network: A_NET });
  assert.equal(matches.length, 1);
  assert.deepEqual(who(matches[0]), {
    team: TEAM_A,
    now: TEAM_B,
    app: "prj_web",
    name: "prj_web",
    today: false,
    address: "shared",
    rows: 1,
  });
  assert.equal(matches[0]!.teamName, "alpha");
  assert.equal(matches[0]!.nowTeamName, "beta");
});

test("on its team's own IP a transferred App keeps the period of that team", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  await moveApp("prj_web", TEAM_B);
  const matches = await connections({ network: A_NET });
  assert.equal(matches.length, 1);
  assert.equal(matches[0]!.teamId, TEAM_A);
  assert.equal(matches[0]!.address, "own");
  assert.ok(matches[0]!.since);
});

test("a database transferred since is still its team's of that time", async () => {
  await pooled();
  await seedDb(TEAM_B);
  await moved("db_1", TEAM_B);
  const [m] = await connections({
    appId: "db_1",
    slug: "db-orders",
    network: A_NET,
  });
  assert.deepEqual(who(m), {
    team: TEAM_A,
    now: TEAM_B,
    app: null,
    name: "orders",
    today: false,
    address: "shared",
    rows: 1,
  });
});

test("an Environment's network names its Project's team", async () => {
  await pooled();
  await bench.db.insert(projects).values({
    id: "prc_1",
    teamId: TEAM_A,
    name: "P",
    slug: "p",
    createdAt: OLD,
    updatedAt: OLD,
  });
  await bench.db.insert(environments).values({
    id: "environ_1",
    projectId: "prc_1",
    name: "production",
    slug: "production",
    kind: "production",
    position: 0,
    createdAt: OLD,
    updatedAt: OLD,
  });
  await moveApp("prj_web", TEAM_B);
  const [m] = await connections({ network: "deplo-env-environ_1" });
  assert.equal(m!.teamId, TEAM_A);
  assert.equal(m!.nowTeamId, TEAM_B);
  assert.equal(m!.ownerToday, false);
});

test("a stack's own network named like a team's proves nothing", async () => {
  await pooled();
  await seedApp(bench.db, {
    id: "prj_site",
    slug: "team-site",
    teamId: TEAM_B,
  });
  await seedApp(bench.db, {
    id: "prj_team",
    slug: "team-team",
    teamId: TEAM_B,
  });
  const matches = await connections(
    {
      appId: "prj_site",
      slug: "team-site",
      network: "deplo-team-site_backend",
    },
    // A network called `a` in this stack: Docker names it like alpha's.
    { appId: "prj_team", slug: "team-team", network: A_NET },
    { appId: "", slug: "", container: "", network: A_NET },
  );
  assert.deepEqual(
    matches.map((m) => [m.teamId, m.nowTeamId, m.ownerToday]),
    [
      [TEAM_B, null, false],
      [TEAM_B, null, false],
      [null, null, false],
    ],
  );
});

test("an App's rows go to the team that had it at their time, whatever the network says", async () => {
  await pooled();
  await moveApp("prj_web", TEAM_B, "2026-12-20T09:55:00Z");
  // Its server was off when it moved: the container is still on alpha's network.
  const matches = await connections(
    { network: A_NET, teamId: TEAM_A },
    { network: A_NET, teamId: TEAM_A, unixMs: T - 6 * MINUTE },
    { network: "deplo-web_default", unixMs: T - 7 * MINUTE },
  );
  assert.deepEqual(
    matches
      .map((m) => [m.teamId, m.nowTeamId, m.ownerToday, m.rows.length])
      .sort(),
    [
      [TEAM_A, TEAM_B, false, 2],
      [TEAM_B, null, false, 1],
    ],
  );
});

test("an App that went away and came back, and one deleted since, keep their team of that time", async () => {
  await pooled();
  await moved("prj_web", TEAM_B, "2026-12-20T09:50:00Z");
  await moved("prj_web", TEAM_A, "2026-12-20T09:58:00Z", TEAM_B);
  await moved("prj_x", TEAM_B, "2026-12-20T09:58:00Z");
  const net = { network: "deplo-x_default" };
  const gone = { ...net, appId: "prj_x", slug: "x" };
  const matches = await connections(
    { ...net, unixMs: T - 12 * MINUTE },
    { ...net, unixMs: T - 5 * MINUTE },
    net,
    { ...gone, unixMs: T - 5 * MINUTE },
    gone,
  );
  assert.deepEqual(
    matches.map((m) => [m.name, m.teamId, m.ownerToday, m.rows.length]).sort(),
    [
      ["prj_web", TEAM_A, false, 2],
      ["prj_web", TEAM_B, false, 1],
      ["x", TEAM_A, false, 1],
      ["x", TEAM_B, false, 1],
    ],
  );
});

test("an IP of one team alone never accuses it of another team's App", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  const [alpha, m] = await connections({
    appId: "prj_b",
    slug: "b",
    network: "deplo-b_backend",
  });
  assert.deepEqual([alpha!.teamId, alpha!.rows.length], [TEAM_A, 0]);
  assert.deepEqual(who(m), {
    team: TEAM_B,
    now: null,
    app: "prj_b",
    name: "prj_b",
    today: false,
    address: "other",
    rows: 1,
  });
});

test("an IP proves the team of its own App, and of the App it was given for", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ appId: "prj_web", appName: "Web" });
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  const net = { network: "deplo-web_default" };
  const [own] = await connections(net);
  assert.deepEqual(
    [own!.teamId, own!.ownerToday, own!.address],
    [TEAM_A, false, "own"],
  );
  await moveApp("prj_web", TEAM_B);
  const [moved] = await connections(net);
  assert.deepEqual(
    [moved!.teamId, moved!.nowTeamId, moved!.ownerToday, moved!.address],
    [TEAM_A, TEAM_B, false, "own"],
  );
});

test("a preview's connections go to its App, also once the preview is gone", async () => {
  await pooled();
  await seedPreview(bench.db, { id: "pre_1", appId: "prj_web", prNumber: 4 });
  const net = "deplo-preview-web__pr-4";
  const matches = await connections(
    { appId: "pre_1", slug: "web__pr-4", network: net, teamId: TEAM_A },
    { appId: "pre_gone", slug: "web__pr-5", network: net, teamId: TEAM_A },
  );
  for (const m of matches)
    assert.deepEqual([m.appId, m.teamId], ["prj_web", TEAM_A]);
});

test("an IP handed over inside the window: each row goes to who had it at its time", async () => {
  await pooled(SERVER_1, "dedicated");
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await assigned({ releasedAt: "2026-12-20T09:55:00Z" });
  await assigned({
    teamId: TEAM_B,
    teamName: "Team B",
    assignedAt: "2026-12-20T09:58:00Z",
  });
  const matches = await connections(
    { unixMs: T - 7 * MINUTE, network: A_NET },
    { unixMs: T - 6 * MINUTE, network: A_NET },
    { unixMs: T, appId: "prj_b", network: `deplo-team-${TEAM_B}` },
  );
  assert.deepEqual(
    matches.map((m) => [
      m.teamId,
      m.until && Date.parse(m.until),
      m.rows.length,
    ]),
    [
      [TEAM_B, null, 1],
      [TEAM_A, T - 5 * MINUTE, 2],
    ],
  );
});

test("with the server off, who had the IP at that time comes first", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ releasedAt: "2026-12-20T09:55:00Z" });
  await assigned({ teamId: TEAM_B, assignedAt: "2026-12-20T09:58:00Z" });
  bench.down[SERVER_1] = new Error("offline");
  const { matches } = await search();
  assert.deepEqual(
    matches.map((m) => m.teamId),
    [TEAM_B, TEAM_A],
  );
  assert.equal(Date.parse(matches[1]!.until!), T - 5 * MINUTE);
});

test("the period is the one of the row's time and server, not another of the same team", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ releasedAt: "2026-12-20T09:50:00Z" });
  await assigned({ assignedAt: "2026-12-20T09:55:00Z" });
  await assigned({ serverId: "srv_2", assignedAt: "2026-12-20T09:59:00Z" });
  bench.connections = (_req, server) =>
    server === SERVER_1 ? { rows: [conn({ network: A_NET })] } : {};
  const { matches } = await search();
  const withRows = matches.filter((m) => m.rows.length);
  assert.equal(withRows.length, 1);
  assert.equal(Date.parse(withRows[0]!.since!), T - 5 * MINUTE);
});

test("a deleted App keeps the IP that was its own, and its name", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ appId: "prj_x", appName: "Shop" });
  const matches = await connections({
    appId: "prj_x",
    slug: "shop",
    network: A_NET,
  });
  assert.equal(matches.length, 1);
  assert.deepEqual(who(matches[0]), {
    team: TEAM_A,
    now: null,
    app: "prj_x",
    name: "Shop",
    today: false,
    address: "own",
    rows: 1,
  });
});

test("a deleted team keeps the name it had when the IP was its own", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ teamId: "team_gone", teamName: "Gone Srl" });
  const [m] = await connections({
    appId: "prj_x",
    slug: "x",
    network: "deplo-team-team_gone",
  });
  assert.equal(m!.teamName, "Gone Srl");
  assert.equal(m!.teamSlug, null);
  assert.equal(m!.address, "own");
});

test("a row with no App on an IP of one team alone is never called shared", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  const [m] = await connections({
    appId: "",
    slug: "",
    container: "",
    network: "deplo-web_default",
  });
  assert.deepEqual(who(m), {
    team: TEAM_A,
    now: null,
    app: null,
    name: null,
    today: true,
    address: "own",
    rows: 1,
  });
  assert.equal(m!.rows[0]!.network, "deplo-web_default");
});

test("a row the server agent is not sure of proves no team and names no App", async () => {
  // Its address changed hands around then: App, container and team are empty, the network not always.
  const unsure = { appId: "", slug: "", container: "", teamId: "" };
  const all = (matches: NetworkLogMatch[]) =>
    matches.map((m) => [m.teamId, m.name, m.appId, m.ownerToday, m.address]);
  await pooled();
  await domain("prj_web");
  for (const network of ["", "deplo-web_default"])
    assert.deepEqual(all(await connections({ ...unsure, network })), [
      [null, null, null, false, "shared"],
    ]);
  // Only that team's containers are ever on its network: the team is proven, the App is not.
  assert.deepEqual(all(await connections({ ...unsure, network: A_NET })), [
    [TEAM_A, null, null, false, "shared"],
  ]);
  // On the address given to an App: who had it is said as a guess, and the App is not named.
  await assigned({ appId: "prj_web", appName: "web" });
  assert.deepEqual(all(await connections({ ...unsure, network: "" })), [
    [TEAM_A, null, null, true, "own"],
  ]);
});

test("an address of nobody's at that time is called shared only when the pool says so", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ releasedAt: "2026-12-20T09:55:00.000Z" });
  const matches = await connections({ network: A_NET });
  assert.deepEqual(matches.map((m) => [m.address, m.rows.length]).sort(), [
    ["none", 1],
    ["own", 0],
  ]);
});

test("an IP that was someone else's at that time says so", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned({ teamId: TEAM_B, teamName: "Team B" });
  const matches = await connections({ network: A_NET });
  const a = matches.find((m) => m.teamId === TEAM_A)!;
  assert.deepEqual([a.address, a.since], ["other", null]);
  // Who held it is still named, without rows.
  assert.equal(matches.find((m) => m.teamId === TEAM_B)!.rows.length, 0);
});

test("a domain that changed hands: the visit is the App's its router names", async () => {
  await pooled();
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await domain("prj_b", { createdAt: "2026-12-21T00:00:00Z" });
  const matches = await visits({ router: "deplo-web@docker" });
  assert.equal(matches.length, 1);
  assert.deepEqual(who(matches[0]), {
    team: TEAM_A,
    now: null,
    app: "prj_web",
    name: "prj_web",
    today: false,
    address: null,
    rows: 1,
  });
});

test("a router and a domain of two teams name both, and prove neither", async () => {
  await pooled();
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await seedApp(bench.db, { id: "prj_a2", slug: "a2" });
  await domain("prj_b");
  await domain("prj_a2", { name: "api.acme.com" });
  const matches = await visits(
    { router: "deplo-web__1@docker" },
    { router: "deplo-web__1@docker", host: "api.acme.com" },
  );
  assert.deepEqual(
    matches.map((m) => [m.appId, m.teamId, m.nowTeamId, m.ownerToday]).sort(),
    [
      ["prj_web", TEAM_A, null, false],
      ["prj_web", TEAM_A, TEAM_B, true],
    ],
  );
});

test("before the transfers were kept, a team is only today's guess", async () => {
  await pooled();
  await domain("prj_web");
  const since = "2026-12-20T09:55:00.000Z";
  await moved("prj_web", TEAM_A, since);
  const before = { unixMs: T - 6 * MINUTE };
  const visited = await visits({}, before);
  assert.deepEqual(
    visited.map((m) => [m.teamId, m.ownerToday, m.rows.length]).sort(),
    [
      [TEAM_A, false, 1],
      [TEAM_A, true, 1],
    ],
  );
  const net = "deplo-web_default";
  const [guess] = await connections({ ...before, network: net });
  assert.equal(guess!.ownerToday, true);
  const [proven] = await connections({ ...before, network: A_NET });
  assert.equal(proven!.ownerToday, false);
  // Moved after that: the first move says whose it was only since the start.
  await moveApp("prj_web", TEAM_B);
  const later = await visits({}, before);
  assert.deepEqual(
    later.map((m) => [m.teamId, m.nowTeamId, m.ownerToday]).sort(),
    [
      [TEAM_A, TEAM_B, false],
      [TEAM_B, null, true],
    ],
  );
});

test("a visit goes to the team that had the App at its time", async () => {
  await pooled();
  await domain("prj_web");
  await moveApp("prj_web", TEAM_B, "2026-12-20T09:55:00Z");
  for (const router of ["deplo-web@docker", "deplo-offline@file"]) {
    const matches = await visits(
      { router },
      { router, unixMs: T - 6 * MINUTE },
    );
    const by = Object.fromEntries(matches.map((m) => [m.teamId, m]));
    assert.equal(by[TEAM_A]!.nowTeamId, TEAM_B);
    assert.equal(by[TEAM_A]!.ownerToday, false);
    assert.equal(by[TEAM_B]!.nowTeamId, null);
    // Only the router proves the App; a domain is its App's today.
    assert.equal(by[TEAM_B]!.ownerToday, router === "deplo-offline@file");
  }
});

test("the router names the App with a suffix, a preview, and one already deleted", async () => {
  await pooled();
  const matches = await visits(
    { router: "deplo-web__8080-http@docker" },
    { router: "deplo-web__pr-42@docker" },
    { router: "deplo-web__pr-42__3000-path--api-abc123@docker" },
    { router: "deplo-gone@docker" },
  );
  assert.deepEqual(
    matches.map((m) => [m.appId, m.teamId, m.name, m.rows.length]),
    [
      ["prj_web", TEAM_A, "prj_web", 3],
      [null, null, "gone", 1],
    ],
  );
});

test("what was born after the visit is never accused of it", async () => {
  await pooled();
  await bench.db
    .update(apps)
    .set({ createdAt: "2026-12-21T00:00:00Z" })
    .where(eq(apps.id, "prj_web"));
  await domain("prj_web", { createdAt: "2026-12-21T00:00:00Z" });
  const matches = await visits({}, { router: "by-hand@docker" });
  for (const m of matches) assert.deepEqual([m.appId, m.teamId], [null, null]);
});

test("a stack's router names its App only when the service is one of its own", async () => {
  await pooled();
  const compose = "services:\n  app:\n    image: x\n  api_v2:\n    image: x\n";
  await bench.db.update(apps).set({ compose }).where(eq(apps.id, "prj_web"));
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await domain("prj_b");
  const router = (slug: string, service: string, path = "") =>
    `${domainRouterKey(`deplo-${slug}`, service, `shop.acme.com${path}`)}@docker`;
  const matches = await visits(
    { router: router("web", "app") },
    { router: router("web", "api_v2", "/v2"), path: "/v2/x" },
    { router: router("web__pr-7", "app") },
    // `web-shop` was deleted: `web` has no service called `shop-app`.
    { router: router("web-shop", "app") },
  );
  assert.deepEqual(
    matches.map((m) => [m.appId, m.teamId, m.rows.length]),
    [
      ["prj_web", TEAM_A, 3],
      [null, null, 1],
    ],
  );
  assert.match(matches[1]!.rows[0]!.router!, /^deplo-web-shop-app-/);
});

test("without a router of Deplo's the domain and its path name the App, as a plain prefix", async () => {
  await pooled();
  await seedApp(bench.db, { id: "prj_api", slug: "api" });
  await domain("prj_web");
  await domain("prj_api", { pathPrefix: "/api" });
  const router = "deplo-offline@file";
  const matches = await visits(
    { router, path: "/apis" },
    { router, path: "/api/x", host: "SHOP.acme.com" },
    { router, path: "/" },
    { router, host: "gone.acme.com" },
  );
  assert.deepEqual(
    Object.fromEntries(matches.map((m) => [m.appId, m.rows.length])),
    { prj_web: 1, prj_api: 2, null: 1 },
  );
});

test("the visits log names no address: no period, and nobody without a visit", async () => {
  await pooled(SERVER_1, "dedicated");
  await assigned();
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  const matches = await visits({ router: "deplo-b@docker" });
  assert.equal(matches.length, 1);
  assert.deepEqual(
    [matches[0]!.teamId, matches[0]!.address, matches[0]!.since],
    [TEAM_B, null, null],
  );
});

test("two teams of one name are told apart by their address and id", async () => {
  await pooled();
  await bench.db.update(teams).set({ name: "Acme" });
  await seedApp(bench.db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  const matches = await connections(
    { network: A_NET },
    { appId: "prj_b", network: `deplo-team-${TEAM_B}` },
  );
  assert.deepEqual(
    matches.map((m) => [m.teamName, m.teamSlug, m.teamId]).sort(),
    [
      ["Acme", "alpha", TEAM_A],
      ["Acme", "beta", TEAM_B],
    ],
  );
});

test("a router of the platform's own names no App: the domain does", async () => {
  await pooled();
  await domain("prj_web");
  await seedApp(bench.db, { id: "prj_link", slug: "link", teamId: TEAM_B });
  const matches = await visits(
    { router: "deplo-suspended-websecure-letsencrypt@docker" },
    { router: "deplo-suspended-web-path-0a1b2c@docker" },
    { router: "deplo-link@docker", host: "deplo.acme.com" },
  );
  assert.deepEqual(
    matches.map((m) => [m.appId, m.teamId, m.name, m.rows.length]).sort(),
    [
      [null, null, null, 1],
      ["prj_web", TEAM_A, "prj_web", 2],
    ],
  );
});

test("a visit to the panel never shows a token", async () => {
  await pooled();
  const at = { router: "deplo-panel@file", host: "deplo.acme.com" };
  const [m] = await visits({ ...at, path: "/register/s3cret" });
  assert.equal(m!.rows[0]!.path, "/register/…");
  const [app] = await visits({ path: "/register/s3cret" });
  assert.equal(app!.rows[0]!.path, "/register/s3cret");
  assert.equal(app!.rows[0]!.at, AT);
});

test("a transfer is forgotten after 24 months", async () => {
  await moved("prj_web", TEAM_B);
  const day = 86_400_000;
  await sweepWorkloadTransfers(new Date(T + 700 * day));
  assert.equal((await bench.db.select().from(workloadTransfers)).length, 1);
  await sweepWorkloadTransfers(new Date(T + 740 * day));
  assert.equal((await bench.db.select().from(workloadTransfers)).length, 0);
});
