import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import "reflect-metadata";
import * as x509 from "@peculiar/x509";
import { eq } from "drizzle-orm";

import nextConfig from "../../../next.config";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { servers } from "../../db/schema/control-plane/servers";
import { seedServerRow, TRUNCATE_INFRA } from "../../data/infra-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../../data/identity-test-helpers";
import { completeBootstrap } from "../../data/servers/agent-handshake";
import { __setCopyAlertForTest } from "../../data/servers/agent-identity";
import { removeServer } from "../../data/servers/removal";
import { runWithIdentity } from "../../auth/request-context";
import type { HelloResponse } from "../../agent/gen/index.deplo.agent.v1";
import { mintBootstrap } from "../../agent/bootstrap";
import {
  __resetCopyLockoutForTest,
  renewAgentCertIfDue,
} from "../../agent/cert-renewal";
import { certFingerprint, issueAgentServerCert } from "../../agent/pki";
import { AGENT_VERSION } from "../../version";
import {
  __setAgentConnectorForTest,
  connectAgent,
  openAgent,
} from "../agent-client/connect";
import type { AgentConnection } from "../agent-client/connection";
import {
  HOST_GUARD_CAPABILITY,
  SMTP_BLOCK_CAPABILITY,
  USERNS_REMAP_CAPABILITY,
} from "../agent-client/hello-capabilities";
import { dropAgentChannel } from "../agent-client/channel-pool";
import {
  AgentTooOldError,
  AgentUnreachableError,
} from "../agent-client/errors";
import {
  eventually,
  knock,
  startFakeAgent,
  type FakeAgent,
  type FakeLink,
} from "../agent-client/fake-agent-test-helpers";
import { HEALTH_MESSAGES, unreachableMessage } from "../server-health";
import { startAgentLinkListener, stopAgentLinkListener } from "./listener";
import { LINK_CLOSE, LINK_RATE_LIMIT } from "./protocol";
import { onAgentLink } from "./registry";

const SERVER = "srv_linked";

type SentAlert = { serverId: string; key: string; title: string; body: string };

function captureAlerts(): SentAlert[] {
  const sent: SentAlert[] = [];
  __setCopyAlertForTest((serverId, a) => void sent.push({ serverId, ...a }));
  return sent;
}

let db: TestDb;
let pg: PGlite;
let agent: FakeAgent;
let door: number;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE_INFRA);
  await pg.exec("truncate table rate_limits");
  agent = await startFakeAgent();
  await seedServerRow(db, {
    id: SERVER,
    ip: "127.0.0.1",
    host: "127.0.0.1",
    agent: {
      certFingerprint: agent.fingerprint,
      certPem: agent.certPem,
      version: AGENT_VERSION,
    },
  });
  door = (await startAgentLinkListener({ port: 0, host: "127.0.0.1" })).port;
});

afterEach(async () => {
  __setCopyAlertForTest();
  __resetCopyLockoutForTest();
  await stopAgentLinkListener();
  dropAgentChannel(SERVER);
  await agent.stop();
});

function linkUp(serverId = SERVER): Promise<HelloResponse> {
  return new Promise((resolve) => {
    const off = onAgentLink((e) => {
      if (e.serverId !== serverId || e.type !== "up") return;
      off();
      resolve(e.hello);
    });
  });
}

async function makeCsr(): Promise<string> {
  const keys = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  const csr = await x509.Pkcs10CertificateRequestGenerator.create({
    name: "CN=deplo-agent",
    keys,
    signingAlgorithm: { name: "Ed25519" },
  });
  return csr.toString("pem");
}

// A certificate inside the renewal window, so the sweep renews it now.
async function expiringSoonPem(): Promise<string> {
  const keys = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: "01",
    name: "CN=deplo-agent",
    notBefore: new Date(Date.now() - 3_600_000),
    notAfter: new Date(Date.now() + 24 * 3_600_000),
    keys,
    signingAlgorithm: { name: "Ed25519" },
  });
  return cert.toString("pem");
}

function linkDown(serverId = SERVER): Promise<string> {
  return new Promise((resolve) => {
    const off = onAgentLink((e) => {
      if (e.serverId !== serverId || e.type !== "down") return;
      off();
      resolve(e.reason);
    });
  });
}

async function helloOver(serverId = SERVER): Promise<string> {
  const conn = await connectAgent(serverId);
  try {
    return (await conn.hello()).agentVersion;
  } finally {
    conn.close();
  }
}

test("a linked agent below the minimum is refused at the gate, and still reachable past it", async (t) => {
  const old = await startFakeAgent({ version: "0.1.0" });
  t.after(async () => {
    dropAgentChannel("srv_old");
    await old.stop();
  });
  await seedServerRow(db, {
    id: "srv_old",
    ip: "127.0.0.1",
    host: "127.0.0.1",
    agent: {
      certFingerprint: old.fingerprint,
      certPem: old.certPem,
      version: AGENT_VERSION,
    },
  });
  const up = linkUp("srv_old");
  await old.link(door);
  await up;

  await assert.rejects(connectAgent("srv_old"), AgentTooOldError);
  const conn = await openAgent("srv_old");
  assert.equal((await conn.hello()).agentVersion, "0.1.0");
  conn.close();
  assert.equal(old.connections().opened, 0, "it never dialed the agent");
});

test("the door turns away what it cannot trust before any handshake", async () => {
  const stranger = await issueAgentServerCert(["127.0.0.1"]);
  const unknown = await certFingerprint(stranger.certPem);
  assert.equal((await knock(door, { claim: unknown })).status, 404);
  assert.equal((await knock(door, { claim: "not-a-fingerprint" })).status, 400);
  assert.equal((await knock(door, { claim: null })).status, 400);
  const claim = agent.fingerprint;
  assert.equal((await knock(door, { claim, protocol: null })).status, 400);
  assert.equal((await knock(door, { claim, protocol: "v0" })).status, 400);
  assert.equal((await knock(door, { claim, path: "/api/x" })).status, 404);

  await db
    .update(servers)
    .set({ agentCertFingerprint: null })
    .where(eq(servers.id, SERVER));
  assert.equal((await agent.link(door)).status, 404, "never called home");
  await db
    .update(servers)
    .set({ agentCertFingerprint: "" })
    .where(eq(servers.id, SERVER));
  assert.equal((await agent.link(door)).status, 404, "pin withdrawn");
});

test("the door slows down one address that keeps knocking, and only that one", async () => {
  const claim = "0".repeat(64);
  const from = "203.0.113.7";
  for (let i = 0; i < LINK_RATE_LIMIT.limit; i++)
    assert.equal(
      (await knock(door, { claim, forwardedFor: from })).status,
      404,
    );

  const limited = await knock(door, { claim, forwardedFor: from });
  assert.equal(limited.status, 429);
  const wait = Number(limited.retryAfter);
  assert.ok(wait > 0 && wait <= 60, `Retry-After ${limited.retryAfter}`);
  const known = await agent.link(door);
  assert.equal(known.status, 101, "another address is not slowed down");
  assert.equal(
    (await knock(door, { claim: agent.fingerprint, forwardedFor: from }))
      .status,
    429,
  );
});

test("a call to a server whose agent links in rides the link", async () => {
  const up = linkUp();
  assert.equal((await agent.link(door)).status, 101);
  assert.equal((await up).agentVersion, AGENT_VERSION);

  assert.equal(await helloOver(), AGENT_VERSION);
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

test("a link sets the server up on a Deplo with Origin, and only there", async (t) => {
  const profile = Symbol.for("deplo.instance-profile");
  const slot = globalThis as unknown as Record<symbol, unknown>;
  const firewalls: unknown[] = [];
  let reached = 0;
  __setAgentConnectorForTest(async () => {
    reached++;
    return {
      applyHostFirewall: async (req: unknown) => void firewalls.push(req),
      close() {},
    } as unknown as AgentConnection;
  });
  const guarded = await startFakeAgent({
    capabilities: [
      HOST_GUARD_CAPABILITY,
      SMTP_BLOCK_CAPABILITY,
      USERNS_REMAP_CAPABILITY,
    ],
  });
  t.after(async () => {
    __setAgentConnectorForTest();
    delete slot[profile];
    dropAgentChannel("srv_guarded");
    await guarded.stop();
  });
  await seedServerRow(db, {
    id: "srv_guarded",
    ip: "127.0.0.1",
    host: "127.0.0.1",
    agent: {
      certFingerprint: guarded.fingerprint,
      certPem: guarded.certPem,
      version: AGENT_VERSION,
    },
  });
  slot[profile] = "standard";
  let up = linkUp("srv_guarded");
  const first = await guarded.link(door);
  await up;
  const down = linkDown("srv_guarded");
  first.drop();
  await down;
  assert.equal(reached, 0);

  slot[profile] = "origin";
  up = linkUp("srv_guarded");
  await guarded.link(door);
  await up;
  await eventually(() => firewalls.length === 1);
  assert.deepEqual(firewalls, [{ blockSmtp: true, guardHost: true }]);
});

test("two links with one identity arriving together: one is admitted, the other refused as a copy", async () => {
  captureAlerts();
  const old = agent.fingerprint;
  const [a, b] = await Promise.all([agent.link(door), agent.link(door)]);
  assert.equal(await Promise.race([a.closed, b.closed]), LINK_CLOSE.copied);
  const states = [await stillOpen(a), await stillOpen(b)];
  assert.equal(states.filter((s) => s === "open").length, 1);
  // The copy's rotation ends here, or the next test would ride it.
  await eventually(() => agent.fingerprint !== old, 5_000);
});

test("a second link with the same identity is refused while the first answers, and the alert fires", async () => {
  const alerts = captureAlerts();
  let up = linkUp();
  const first = await agent.link(door);
  await up;
  assert.equal(await helloOver(), AGENT_VERSION);
  const old = agent.fingerprint;

  const second = await agent.link(door);
  assert.equal(second.status, 101, "only the handshake can tell");
  assert.equal(await second.closed, LINK_CLOSE.copied);
  assert.equal(await stillOpen(first), "open");
  assert.equal(await helloOver(), AGENT_VERSION);
  await eventually(() => alerts.length > 0);
  assert.equal(alerts[0].key, "server_identity_copied");
  assert.match(alerts[0].title, /^Two machines are using the identity of /);
  // The one that kept its link gets a new key over it, so the copy is locked out for good.
  await eventually(() => agent.fingerprint !== old, 5_000);
  assert.equal(await stillOpen(first), "open");

  // A link that stopped answering was the same machine before it went quiet: the new one replaces it.
  first.freeze();
  up = linkUp();
  const third = await agent.link(door);
  await up;
  assert.equal(await stillOpen(third), "open");
  assert.equal(await helloOver(), AGENT_VERSION);
  first.drop();
});

test("a call waits for a link that is momentarily missing", async () => {
  let up = linkUp();
  const first = await agent.link(door);
  await up;
  const down = linkDown();
  first.drop();
  await down;

  const call = helloOver();
  await new Promise((r) => setTimeout(r, 300));
  up = linkUp();
  await agent.link(door);
  await up;
  assert.equal(await call, AGENT_VERSION);
  assert.equal(agent.connections().opened, 0, "it never dialed the agent");
});

test("a call fails as offline when the link stays away for about 10 s", async () => {
  const up = linkUp();
  const link = await agent.link(door);
  await up;
  const down = linkDown();
  link.drop();
  await down;

  const started = performance.now();
  await assert.rejects(connectAgent(SERVER), (e) => {
    assert.ok(e instanceof AgentUnreachableError);
    assert.equal(
      unreachableMessage(e),
      `This server is offline. ${HEALTH_MESSAGES.offline}`,
    );
    return true;
  });
  const waited = performance.now() - started;
  assert.ok(waited > 9_500 && waited < 12_000, `waited ${waited} ms`);
  assert.equal(agent.connections().opened, 0, "it never dialed the agent");
});

async function followLogs() {
  const conn = await connectAgent(SERVER);
  const logs = conn.followLogs("app_1", "web", 0);
  const seen: string[] = [];
  logs.onData((chunk) => seen.push(chunk.toString()));
  const ended = new Promise<string | undefined>((r) => logs.onExit(r));
  // Until the stream has reached the agent, a line goes nowhere.
  await eventually(() => {
    agent.log("streaming");
    return seen.length > 0;
  });
  return {
    ended,
    close() {
      logs.close();
      conn.close();
    },
  };
}

test(
  "a link that drops mid-stream ends the stream as unreachable",
  { timeout: 15_000 },
  async () => {
    const up = linkUp();
    const link = await agent.link(door);
    await up;
    const stream = await followLogs();

    link.drop();
    assert.equal(await stream.ended, "unreachable");
    stream.close();
  },
);

test(
  "a link that goes silent is cut, and the stream on it ends as unreachable",
  { timeout: 15_000 },
  async () => {
    await stopAgentLinkListener();
    door = (
      await startAgentLinkListener({
        port: 0,
        host: "127.0.0.1",
        watchdogMs: 1_000,
      })
    ).port;
    const up = linkUp();
    const link = await agent.link(door, { pingEveryMs: 100 });
    await up;
    const stream = await followLogs();

    link.freeze();
    assert.equal(await stream.ended, "unreachable");
    stream.close();
  },
);

test(
  "an agent that never pings stays linked while it answers the panel's pings",
  { timeout: 15_000 },
  async () => {
    await stopAgentLinkListener();
    door = (
      await startAgentLinkListener({
        port: 0,
        host: "127.0.0.1",
        watchdogMs: 600,
      })
    ).port;
    const up = linkUp();
    const link = await agent.link(door);
    await up;
    let cut = false;
    const down = new Promise<void>((resolve) => {
      const off = onAgentLink((e) => {
        if (e.serverId !== SERVER || e.type !== "down") return;
        cut = true;
        off();
        resolve();
      });
    });
    await new Promise((r) => setTimeout(r, 1_500));
    assert.equal(cut, false);
    link.freeze();
    await down;
  },
);

test("removing a server closes its link and turns its agent away", async () => {
  process.env.DEPLO_PUBLIC_URL = "https://deplo.test";
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  const up = linkUp();
  const link = await agent.link(door);
  await up;

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    removeServer(SERVER),
  );
  assert.equal(await link.closed, LINK_CLOSE.revoked);
  assert.equal((await agent.link(door)).status, 404);
  await assert.rejects(connectAgent(SERVER), AgentUnreachableError);
});

test("a renewed key keeps the link it ran over, and the next link proves the new one", async () => {
  let up = linkUp();
  const link = await agent.link(door);
  await up;
  const old = agent.fingerprint;
  await db
    .update(servers)
    .set({ agentCertPem: await expiringSoonPem() })
    .where(eq(servers.id, SERVER));

  assert.equal((await renewAgentCertIfDue(SERVER)).renewed, true);
  assert.ok(old !== agent.fingerprint, "a renewal is a new key");
  assert.equal(await stillOpen(link), "open", "no call on it is cut");
  assert.equal(await helloOver(), AGENT_VERSION);
  const down = linkDown();
  link.drop();
  await down;
  up = linkUp();
  assert.equal((await agent.link(door)).status, 101);
  await up;
  assert.equal(await helloOver(), AGENT_VERSION);
  assert.equal(agent.connections().opened, 0, "it never dialed the agent");
});

test("a staged key the agent may hold is never replaced, and a link on the current key clears it", async () => {
  let up = linkUp();
  const link = await agent.link(door);
  await up;
  await db
    .update(servers)
    .set({ agentNextCertPem: "staged", agentNextCertFingerprint: "fp-staged" })
    .where(eq(servers.id, SERVER));
  const staged = async () =>
    (
      await db
        .select({ next: servers.agentNextCertFingerprint })
        .from(servers)
        .where(eq(servers.id, SERVER))
    )[0]?.next;

  const r = await renewAgentCertIfDue(SERVER, { now: true });
  assert.equal(r.renewed, false);
  assert.match(r.reason, /^waiting for/);
  assert.equal(await staged(), "fp-staged");

  const down = linkDown();
  link.drop();
  await down;
  up = linkUp();
  assert.equal((await agent.link(door)).status, 101);
  await up;
  assert.equal(await staged(), null);
});

test("enrolling a server again closes the link of the agent it replaces", async () => {
  const up = linkUp();
  const link = await agent.link(door);
  await up;
  const { rawToken, stored } = mintBootstrap();
  await db
    .update(servers)
    .set({
      bootstrapTokenHash: stored.tokenHash,
      bootstrapExpiresAt: stored.expiresAt,
      bootstrapUsedAt: null,
    })
    .where(eq(servers.id, SERVER));

  await completeBootstrap({ token: rawToken, csrPem: await makeCsr() });
  assert.equal(await link.closed, LINK_CLOSE.revoked);
  // The machine it replaced still holds the old key: refused as a copy, not trusted again.
  const again = await agent.link(door);
  assert.equal(again.status, 101);
  assert.equal(await again.closed, LINK_CLOSE.copied);
});

test("stopping the listener closes every link and the door", async () => {
  const up = linkUp();
  const link = await agent.link(door);
  await up;

  await stopAgentLinkListener();
  assert.equal(await link.closed, LINK_CLOSE.stopping);
  await assert.rejects(knock(door), { code: "ECONNREFUSED" });
});

test("server status hears a link come up and go down, and nothing for a replacement", async (t) => {
  const events: string[] = [];
  t.after(onAgentLink((e) => events.push(`${e.type} ${e.serverId}`)));
  let up = linkUp();
  const first = await agent.link(door);
  await up;
  first.freeze();
  up = linkUp();
  const second = await agent.link(door);
  await up;
  first.drop();

  const down = linkDown();
  second.drop();
  await down;
  assert.deepEqual(events, [`up ${SERVER}`, `up ${SERVER}`, `down ${SERVER}`]);
});

test("right after the panel starts, a server whose agent is relinking is waited for, never dialed", async () => {
  const call = helloOver();
  await new Promise((r) => setTimeout(r, 300));
  const up = linkUp();
  await agent.link(door);
  await up;
  assert.equal(await call, AGENT_VERSION);
  assert.equal(agent.connections().opened, 0);
});

const stillOpen = (link: FakeLink) =>
  Promise.race([link.closed, new Promise((r) => setTimeout(r, 100, "open"))]);

test("an impostor is closed and never displaces the verified link", async (t) => {
  const up = linkUp();
  const real = await agent.link(door);
  await up;
  // Another server's certificate: issued by the same CA, but not the one this server pins.
  const impostor = await startFakeAgent({ version: "9.9.9" });
  t.after(() => impostor.stop());

  const fake = await impostor.link(door, { claim: agent.fingerprint });
  assert.equal(fake.status, 101, "only the handshake can tell");
  assert.equal(await fake.closed, LINK_CLOSE.refused);
  assert.equal(await stillOpen(real), "open");
  assert.equal(await helloOver(), AGENT_VERSION);
  assert.equal(impostor.connections().opened, 0);
});

// The link's client crosses bundles, and grpc-js checks `instanceof Metadata` on every call.
test("grpc-js stays one copy per process, outside the server bundle", () => {
  assert.ok(nextConfig.serverExternalPackages?.includes("@grpc/grpc-js"));
});
