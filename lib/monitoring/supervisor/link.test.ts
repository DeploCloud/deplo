import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import { seedServerRow } from "../../data/infra-test-helpers";
import { getServerById } from "../../data/servers/roster";
import {
  startServerLinkStatus,
  stopServerLinkStatus,
} from "../../data/servers/health";
import {
  dropAgentChannel,
  onAgentHello,
} from "../../infra/agent-client/channel-pool";
import {
  startFakeAgent,
  type FakeAgent,
  type FakeLink,
} from "../../infra/agent-client/fake-agent-test-helpers";
import { AgentOfflineError } from "../../infra/agent-client/errors";
import { METRICS_STREAM_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import {
  startAgentLinkListener,
  stopAgentLinkListener,
} from "../../infra/agent-link/listener";
import { LINK_SETTLE_MS } from "../../infra/agent-link/protocol";
import { connectMetricsStreamAgent } from "../../infra/agent-client/preflight";
import { currentLink, onAgentLink } from "../../infra/agent-link/registry";
import { HEALTH_MESSAGES } from "../../infra/server-health";
import { AGENT_VERSION } from "../../version";
import { getMetricsHistory } from "../history";
import {
  __setMetricsConnectorForTest,
  reconcileMetricsStreams,
  startMetricsStreams,
} from "../supervisor";
import { frame, setupSupervisor, waitFor } from "./supervisor-test-helpers";

const SERVER = "srv_linked";

let agent: FakeAgent;
let door: number;

// Before the supervisor's own teardown: closing the door ends any wait for a link it is in.
afterEach(async () => {
  stopServerLinkStatus();
  await stopAgentLinkListener();
  dropAgentChannel(SERVER);
  await agent.stop();
});

const h = setupSupervisor();

async function seedLinked(): Promise<void> {
  await seedServerRow(h.db, {
    id: SERVER,
    ip: "127.0.0.1",
    host: "127.0.0.1",
    status: "online",
    agent: {
      certFingerprint: agent.fingerprint,
      certPem: agent.certPem,
      version: AGENT_VERSION,
    },
    // Linked before the panel started, as every server past the first update stop has.
    firstLinkedAt: "2026-10-29T00:00:00.000Z",
  });
}

beforeEach(async () => {
  agent = await startFakeAgent({ capabilities: [METRICS_STREAM_CAPABILITY] });
  await seedLinked();
  door = (await startAgentLinkListener({ port: 0, host: "127.0.0.1" })).port;
});

function linkEvent(type: "up" | "down"): Promise<void> {
  return new Promise((resolve) => {
    const off = onAgentLink((e) => {
      if (e.serverId !== SERVER || e.type !== type) return;
      off();
      resolve();
    });
  });
}

async function linkIn(): Promise<FakeLink> {
  const up = linkEvent("up");
  const link = await agent.link(door);
  await up;
  return link;
}

// Until the stream has reached the agent, a frame goes nowhere.
async function streamed(frames: number): Promise<void> {
  await waitFor(() => {
    agent.sample(frame());
    return getMetricsHistory(SERVER).length >= frames;
  }, `${frames} frame(s) recorded`);
}

async function shown(serverId = SERVER) {
  const s = (await getServerById(serverId))!;
  return {
    status: s.status,
    message: s.statusMessage ?? null,
    checkedAt: s.statusCheckedAt ?? null,
  };
}

/** Every status the server shows until `stop`. */
function watchStatus(serverId = SERVER): {
  seen: string[];
  stop: () => Promise<void>;
} {
  const seen: string[] = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      seen.push((await shown(serverId)).status);
      await new Promise((r) => setTimeout(r, 20));
    }
  })();
  return {
    seen,
    stop: async () => {
      on = false;
      await loop;
    },
  };
}

test("a linked server's telemetry streams over its link", async () => {
  await linkIn();
  startMetricsStreams();

  await streamed(1);
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

test("a server that has not linked yet streams once its link comes, and is never dialed meanwhile", async (t) => {
  let hellos = 0;
  t.after(onAgentHello((id) => void (id === SERVER && hellos++)));
  const watching = watchStatus();
  t.after(watching.stop);
  startMetricsStreams();
  await new Promise((r) => setTimeout(r, 1_500));
  assert.equal(hellos, 0, "nothing reached it without a link");
  assert.equal(agent.connections().opened, 0, "nothing dialed it");

  await linkIn();
  await streamed(1);
  await watching.stop();
  assert.ok(!watching.seen.includes("offline"), watching.seen.join(","));
});

test("a link that drops and comes back never shows the server offline, and its telemetry and health resume", async () => {
  const link = await linkIn();
  startMetricsStreams();
  await streamed(1);
  const watching = watchStatus();

  const down = linkEvent("down");
  link.drop();
  await down;
  const dropped = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 300));
  await linkIn();
  await streamed(getMetricsHistory(SERVER).length + 1);
  await watching.stop();

  assert.ok(!watching.seen.includes("offline"), watching.seen.join(","));
  const now = await shown();
  assert.equal(now.status, "online");
  assert.ok(now.checkedAt! > dropped, "the stream observed it again");
  assert.equal(agent.connections().opened, 0, "nothing dialed the agent");
});

test("a link that stays away shows the server offline with the link's own words", async () => {
  startServerLinkStatus({ graceMs: 300 });
  const link = await linkIn();
  startMetricsStreams();
  await streamed(1);

  link.drop();
  await waitFor(
    async () => (await shown()).status === "offline",
    "the server shows offline",
  );
  // The stream's reconnects keep failing meanwhile; none of them rewrites why.
  await new Promise((r) => setTimeout(r, 1_500));
  const now = await shown();
  assert.equal(now.status, "offline");
  assert.equal(now.message, HEALTH_MESSAGES.offline);
});

test("right after the panel starts, a server whose link has not come back is not shown offline until links settle", async (t) => {
  let tries = 0;
  // It linked before the panel restarted, and has not relinked since.
  __setMetricsConnectorForTest(async () => {
    tries++;
    throw new AgentOfflineError(SERVER);
  });
  const before = await shown();
  startMetricsStreams();
  await waitFor(() => tries >= 1, "the stream tried the server");
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(await shown(), before);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + LINK_SETTLE_MS });
  t.after(() => mock.timers.reset());
  await waitFor(
    async () => (await shown()).status === "offline",
    "offline once the panel has settled",
  );
  assert.equal((await shown()).message, HEALTH_MESSAGES.offline);
});

test("a server added after the panel started streams as soon as its agent links, not at the next round", async () => {
  await h.pg.exec(`delete from servers where id = '${SERVER}'`);
  startMetricsStreams();
  await reconcileMetricsStreams();
  await seedLinked();

  await linkIn();
  await streamed(1);
});

test("a server that links while its stream backs off streams at once, not after the backoff", async () => {
  let tries = 0;
  __setMetricsConnectorForTest(async (id) => {
    if (currentLink(id)) return connectMetricsStreamAgent(id);
    tries++;
    throw new Error("no route to the agent");
  });
  startMetricsStreams();
  // After four failures the stream sleeps at least 6.4 s.
  await waitFor(() => tries >= 4, "four failed tries", 600);

  await linkIn();
  await waitFor(
    () => {
      agent.sample(frame());
      return getMetricsHistory(SERVER).length >= 1;
    },
    "a frame within 2 s of the link",
    100,
  );
});

test("a stream waiting for its link says hello once when the link comes, not once per loop", async (t) => {
  let hellos = 0;
  t.after(onAgentHello((id) => void (id === SERVER && hellos++)));
  startMetricsStreams();
  await new Promise((r) => setTimeout(r, 300));

  await linkIn();
  await streamed(1);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(hellos, 1);
});
