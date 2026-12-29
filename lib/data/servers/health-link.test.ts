import { test, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import {
  serverAgentCapabilities,
  servers,
} from "../../db/schema/control-plane/servers";
import { runWithIdentity } from "../../auth/request-context";
import { nowIso } from "../../ids";
import { invalidateFrozen } from "../deplo-move/freeze";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { TRUNCATE_INFRA, seedServerRow } from "../infra-test-helpers";
import { __forgetAgentHellos } from "./agent-capabilities";
import { getServerById } from "./roster";
import {
  checkServerHealth,
  recordServerHealth,
  startServerLinkStatus,
  stopServerLinkStatus,
} from "./health";
import { HEALTH_MESSAGES } from "../../infra/server-health";
import { AGENT_REINSTALL_MESSAGE } from "../../agent-reachability";
import { dropAgentChannel } from "../../infra/agent-client/channel-pool";
import { AGENT_LINK_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { CERT_RENEWAL_CAPABILITY } from "../../agent/cert-renewal";
import {
  startFakeAgent,
  type FakeAgent,
  type FakeLink,
} from "../../infra/agent-client/fake-agent-test-helpers";
import {
  startAgentLinkListener,
  stopAgentLinkListener,
} from "../../infra/agent-link/listener";
import { LINK_SETTLE_MS } from "../../infra/agent-link/protocol";
import { onAgentLink } from "../../infra/agent-link/registry";
import { AGENT_VERSION } from "../../version";

const SERVER = "srv_linked";

let db: TestDb;
let pg: PGlite;
let agent: FakeAgent;
let door: number;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

beforeEach(() => {
  // A port in the panel's address never reaches what a server is told to check.
  process.env.DEPLO_PUBLIC_URL = "https://panel.example.com:8443";
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });
  __forgetAgentHellos();
  agent = await startFakeAgent();
  await seedAgentServer(SERVER, agent);
  door = (await startAgentLinkListener({ port: 0, host: "127.0.0.1" })).port;
});

afterEach(async () => {
  stopServerLinkStatus();
  await stopAgentLinkListener();
  dropAgentChannel(SERVER);
  await agent.stop();
});

async function seedAgentServer(id: string, a: FakeAgent): Promise<void> {
  await seedServerRow(db, {
    id,
    ip: "127.0.0.1",
    host: "127.0.0.1",
    status: "online",
    agent: {
      certFingerprint: a.fingerprint,
      certPem: a.certPem,
      version: AGENT_VERSION,
    },
  });
}

function linkEvent(type: "up" | "down", serverId = SERVER): Promise<void> {
  return new Promise((resolve) => {
    const off = onAgentLink((e) => {
      if (e.serverId !== serverId || e.type !== type) return;
      off();
      resolve();
    });
  });
}

async function linkIn(a = agent, serverId = SERVER): Promise<FakeLink> {
  const up = linkEvent("up", serverId);
  const link = await a.link(door);
  assert.equal(link.status, 101);
  await up;
  return link;
}

async function cut(link: FakeLink, serverId = SERVER): Promise<void> {
  const down = linkEvent("down", serverId);
  link.drop();
  await down;
}

async function shown(serverId = SERVER) {
  const s = (await getServerById(serverId))!;
  return {
    status: s.status,
    message: s.statusMessage ?? null,
    checkedAt: s.statusCheckedAt ?? null,
  };
}

// What was written: an alert follows it, and it waits out the grace that the screen does not.
async function stored(serverId = SERVER) {
  const [row] = await db.select().from(servers).where(eq(servers.id, serverId));
  return {
    status: row!.status,
    message: row!.statusMessage ?? null,
    checkedAt: row!.statusCheckedAt ?? null,
  };
}

async function until(
  check: () => Promise<boolean>,
  what: string,
  ms = 3_000,
): Promise<void> {
  const deadline = performance.now() + ms;
  while (!(await check())) {
    if (performance.now() > deadline) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

test(
  "a linked server shows offline once it has been silent for 8 s, and is stored offline after about 10 s",
  { timeout: 20_000 },
  async () => {
    startServerLinkStatus();
    const link = await linkIn();

    await cut(link);
    const started = performance.now();
    assert.notEqual(
      (await shown()).status,
      "offline",
      "a reconnect is not an outage",
    );
    await until(
      async () => (await shown()).status === "offline",
      "shown offline",
      10_000,
    );
    const silent = performance.now() - started;
    assert.ok(
      silent > 7_500 && silent < 9_500,
      `shown offline after ${silent} ms`,
    );
    assert.equal((await shown()).message, HEALTH_MESSAGES.offline);
    await until(
      async () => (await stored()).status === "offline",
      "the server is stored offline",
      13_000,
    );
    const waited = performance.now() - started;
    assert.ok(waited > 9_500 && waited < 12_000, `offline after ${waited} ms`);
    assert.equal((await stored()).message, HEALTH_MESSAGES.offline);
    assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
  },
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("the grace counts from the latest drop: a link that flaps is not stored offline", async () => {
  const GRACE = 1_500;
  startServerLinkStatus({ graceMs: GRACE });
  let link = await linkIn();

  await cut(link);
  const firstDrop = performance.now();
  link = await linkIn();
  await sleep(800 - (performance.now() - firstDrop));
  // Read before the cut: the grace starts inside it, not when it returns.
  const secondDrop = performance.now();
  await cut(link);

  await sleep(GRACE + 200 - (performance.now() - firstDrop));
  assert.notEqual((await stored()).status, "offline", "offline too early");
  await until(
    async () => (await stored()).status === "offline",
    "offline once the second drop outlasts the grace",
  );
  assert.ok(performance.now() - secondDrop >= GRACE);
});

test("an offline server is back online as soon as it links again", async () => {
  startServerLinkStatus({ graceMs: 200 });
  await cut(await linkIn());
  await until(async () => (await shown()).status === "offline", "offline");
  const wentOffline = (await shown()).checkedAt!;

  await linkIn();
  await until(async () => (await shown()).status === "online", "online");
  const now = await shown();
  assert.equal(now.message, null);
  assert.ok(now.checkedAt! > wentOffline, "a newer observation");
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

test("a server that links in with Docker down shows the warning its Hello gives", async (t) => {
  const dockerless = await startFakeAgent({ dockerAvailable: false });
  t.after(async () => {
    dropAgentChannel("srv_dockerless");
    await dockerless.stop();
  });
  await seedAgentServer("srv_dockerless", dockerless);
  startServerLinkStatus();

  await linkIn(dockerless, "srv_dockerless");
  await until(
    async () => (await shown("srv_dockerless")).status === "warning",
    "warning",
  );
  assert.equal(
    (await shown("srv_dockerless")).message,
    HEALTH_MESSAGES.dockerDown,
  );
});

test("while a Deplo move has the instance frozen, a link coming and going changes no status", async (t) => {
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "copying",
    startedBy: USER_1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  invalidateFrozen();
  t.after(async () => {
    await db.delete(deploMoves);
    invalidateFrozen();
  });
  startServerLinkStatus({ graceMs: 100 });
  const before = await shown();

  await cut(await linkIn());
  await sleep(400);
  assert.deepEqual(await shown(), before);
});

const asAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const AGED = new Date(Date.now() - 120_000).toISOString();

// Two minutes pass with no news: the Servers page shows Unknown, and a check is due.
async function ageObservation(serverId = SERVER): Promise<void> {
  await db
    .update(servers)
    .set({ statusCheckedAt: AGED, statusProbedAt: AGED })
    .where(eq(servers.id, serverId));
}

async function check(serverId = SERVER) {
  const started = performance.now();
  const s = await asAdmin(() => checkServerHealth(serverId, { force: true }));
  return { ...s, took: performance.now() - started };
}

test("checking a linked server asks its Hello over the link and never dials it", async (t) => {
  const dockerless = await startFakeAgent({ dockerAvailable: false });
  t.after(async () => {
    dropAgentChannel("srv_dockerless");
    await dockerless.stop();
  });
  await seedAgentServer("srv_dockerless", dockerless);
  await linkIn(dockerless, "srv_dockerless");

  const s = await check("srv_dockerless");
  assert.equal(s.status, "warning");
  assert.equal(s.statusMessage, HEALTH_MESSAGES.dockerDown);
  assert.equal(dockerless.connections().opened, 0, "nothing dialed the agent");
});

test("checking a server whose link stayed away shows it offline at once, without dialing it", async () => {
  startServerLinkStatus({ graceMs: 200 });
  await cut(await linkIn());
  await until(async () => (await stored()).status === "offline", "offline");
  await ageObservation();

  const s = await check();
  assert.ok(s.took < 1_500, `the check took ${s.took} ms`);
  assert.equal(s.status, "offline");
  assert.equal(s.statusMessage, HEALTH_MESSAGES.offline);
  assert.ok(s.statusCheckedAt! > AGED, "a fresh observation");
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

test("checking a server whose link just dropped changes nothing while it was heard moments ago", async () => {
  startServerLinkStatus();
  const link = await linkIn();
  await until(async () => (await stored()).checkedAt !== null, "linked");
  await ageObservation();
  const before = await stored();

  await cut(link);
  const s = await check();
  assert.ok(s.took < 1_500, `the check took ${s.took} ms`);
  assert.notEqual(s.status, "offline");
  assert.deepEqual(await stored(), before);
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

// Enrolled, then blocked on its way to Deplo (a proxy, a firewall): never a machine that is off.
const CANT_REACH =
  "This server can't reach Deplo at panel.example.com. Check that it's connected to the internet.";
const LINK_DOWN = {
  status: "offline" as const,
  message: HEALTH_MESSAGES.offline,
};

test("once links have settled, a server that never linked is offline at once, says it can't reach Deplo, and is never dialed", async (t) => {
  startServerLinkStatus();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + LINK_SETTLE_MS });
  t.after(() => mock.timers.reset());
  await ageObservation();

  const s = await check();
  assert.ok(s.took < 1_500, `the check took ${s.took} ms`);
  assert.equal(s.status, "offline");
  assert.equal(s.statusMessage, CANT_REACH);
  assert.equal(agent.connections().opened, 0, "nothing dialed it");
});

// The metrics supervisor and the link watch write offline too: the recorder words it, not each writer.
test("an offline verdict from any writer names what brings the server back", async () => {
  const later = () => new Date(Date.now() + 60_000).toISOString();
  await recordServerHealth(SERVER, LINK_DOWN, later());
  assert.equal((await shown()).message, CANT_REACH);

  await db
    .update(servers)
    .set({ agentVersion: "0.4.0" })
    .where(eq(servers.id, SERVER));
  await recordServerHealth(SERVER, LINK_DOWN, later());
  assert.equal((await shown()).message, AGENT_REINSTALL_MESSAGE);

  await db
    .update(servers)
    .set({ agentVersion: AGENT_VERSION, firstLinkedAt: nowIso() })
    .where(eq(servers.id, SERVER));
  await recordServerHealth(SERVER, LINK_DOWN, later());
  assert.equal((await shown()).message, HEALTH_MESSAGES.offline);
});

test("a server only a reinstall brings back is offline, and says so", async (t) => {
  await db
    .update(servers)
    .set({ agentVersion: "0.4.0" })
    .where(eq(servers.id, SERVER));
  startServerLinkStatus();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + LINK_SETTLE_MS });
  t.after(() => mock.timers.reset());
  await ageObservation();

  const s = await check();
  assert.equal(s.status, "offline");
  assert.equal(s.statusMessage, AGENT_REINSTALL_MESSAGE);
});

test("right after the panel starts, a server that has not linked yet is not judged, and its link's Hello is", async () => {
  startServerLinkStatus();
  await ageObservation();
  const before = await shown();

  const s = await check();
  assert.ok(s.took < 1_500, `the check took ${s.took} ms`);
  assert.deepEqual(await shown(), before, "nothing judged without a link");

  await linkIn();
  await until(
    async () => (await shown()).checkedAt! > before.checkedAt!,
    "the link's Hello is recorded",
  );
  assert.equal((await shown()).status, "online");
  assert.equal(agent.connections().opened, 0, "nothing dialed it");
});

// The agent still holds the panel's address and answers on its port, as one that can't reach Deplo does.
test("a server that answers on its own port but never links is offline, never shown as reachable", async (t) => {
  delete process.env.DEPLO_PUBLIC_URL;
  const a = await startFakeAgent({
    capabilities: [AGENT_LINK_CAPABILITY],
    linkAddresses: { primary: "https://panel.example.com", fallback: "" },
  });
  t.after(async () => {
    dropAgentChannel("srv_cut_off");
    await a.stop();
  });
  await seedAgentServer("srv_cut_off", a);
  startServerLinkStatus();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + LINK_SETTLE_MS });
  t.after(() => mock.timers.reset());
  await ageObservation("srv_cut_off");

  const s = await check("srv_cut_off");
  assert.equal(s.status, "offline");
  // A panel with no public name yet: the message names none, and no port either.
  assert.equal(
    s.statusMessage,
    "This server can't reach Deplo. Check that it's connected to the internet.",
  );
  assert.equal(a.connections().opened, 0, "nothing dialed it");
});

test("after a restart, a check never dials a server that linked once: nothing changes while links settle, then it is offline", async (t) => {
  await linkIn();
  await stopAgentLinkListener();
  door = (await startAgentLinkListener({ port: 0, host: "127.0.0.1" })).port;
  await ageObservation();
  const before = await shown();

  const settling = await check();
  assert.ok(settling.took < 1_500, `the check took ${settling.took} ms`);
  assert.deepEqual(await shown(), before);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + LINK_SETTLE_MS });
  t.after(() => mock.timers.reset());
  const settled = await check();
  assert.ok(settled.took < 1_500, `the check took ${settled.took} ms`);
  assert.equal(settled.status, "offline");
  assert.equal(settled.statusMessage, HEALTH_MESSAGES.offline);
  assert.equal(agent.connections().opened, 0, "nothing dialed it");
});

test("every link that comes up stores what its Hello reported, so a render reads it without a dial", async () => {
  startServerLinkStatus({ graceMs: 200 });
  await cut(await linkIn());
  await until(
    async () =>
      (await db.select().from(serverAgentCapabilities)).some(
        (r) =>
          r.serverId === SERVER && r.capability === CERT_RENEWAL_CAPABILITY,
      ),
    "the reconnect's Hello is stored",
  );
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});
