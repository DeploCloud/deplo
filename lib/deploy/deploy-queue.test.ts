import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-queue-"));

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import {
  seedIdentity,
  TEAM_A,
  USER_1,
  TEAM_B,
} from "../data/identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import {
  enqueueDeployment,
  startDeployQueue,
  __setRunnerForTest,
  __resetQueueForTest,
} from "./deploy-queue";
import { startDeployment } from "./build/deploy-start";
import { stopAcquiringLeases } from "../scheduler/lease";
import { LINK_WAIT_MS } from "../infra/agent-link/protocol";
import { linkWaitMs, withLinkWait } from "../infra/agent-client/channel-pool";

let db: TestDb;
let pg: PGlite;

const SRV_A = "srv_a";
const SRV_B = "srv_b";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  __resetQueueForTest();
  await pg.close();
});

beforeEach(async () => {
  __resetQueueForTest();
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
});

function makeFakeRunner() {
  const started: string[] = [];
  const resolvers = new Map<string, () => void>();
  const runner = async (depId: string): Promise<void> => {
    started.push(depId);
    await db
      .update(deploymentsTable)
      .set({ status: "building" })
      .where(
        and(
          eq(deploymentsTable.id, depId),
          eq(deploymentsTable.status, "queued"),
        ),
      );
    await new Promise<void>((resolve) => resolvers.set(depId, resolve));
  };
  const finish = async (depId: string): Promise<void> => {
    await db
      .update(deploymentsTable)
      .set({ status: "ready" })
      .where(eq(deploymentsTable.id, depId));
    resolvers.get(depId)?.();
    resolvers.delete(depId);
  };
  return { runner, started, finish };
}

async function waitFor(
  cond: () => boolean,
  label: string,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs)
      throw new Error(`waitFor timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 40));
}

async function setConcurrency(serverId: string, n: number): Promise<void> {
  await db
    .update(serversTable)
    .set({ deployConcurrency: n })
    .where(eq(serversTable.id, serverId));
}

async function statusOf(depId: string): Promise<string | undefined> {
  const rows = await db
    .select({ status: deploymentsTable.status })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, depId))
    .limit(1);
  return rows[0]?.status;
}

test("concurrency 1: one deploy at a time per server, FIFO", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "d_x",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "d_y",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  enqueueDeployment({ depId: "d_x", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "d_y", serverId: SRV_A, appId: "svc_y" });

  await waitFor(() => started.length === 1, "first deploy started");
  await settle();
  assert.deepEqual(
    started,
    ["d_x"],
    "only the oldest runs; the second waits for the slot",
  );
  assert.equal(await statusOf("d_y"), "queued", "second deploy still queued");

  await finish("d_x");
  await waitFor(
    () => started.length === 2,
    "second deploy started after first finished",
  );
  assert.deepEqual(started, ["d_x", "d_y"]);
});

test("deploys on different servers run in parallel", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedServer(db, SRV_B);
  await seedApp(db, { id: "svc_a", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_b", serverId: SRV_B, status: "queued" });
  await seedDeployment(db, {
    id: "d_a",
    appId: "svc_a",
    serverId: SRV_A,
    status: "queued",
  });
  await seedDeployment(db, {
    id: "d_b",
    appId: "svc_b",
    serverId: SRV_B,
    status: "queued",
  });

  enqueueDeployment({ depId: "d_a", serverId: SRV_A, appId: "svc_a" });
  enqueueDeployment({ depId: "d_b", serverId: SRV_B, appId: "svc_b" });

  await waitFor(() => started.length === 2, "both deploys started");
  assert.deepEqual(
    [...started].sort(),
    ["d_a", "d_b"],
    "one on each server, concurrently",
  );
  await finish("d_a");
  await finish("d_b");
});

test("two deploys of one app never overlap, even in different lanes", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedServer(db, SRV_B);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "b1",
    appId: "svc_x",
    serverId: SRV_A,
    buildServerId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "b2",
    appId: "svc_x",
    serverId: SRV_A,
    buildServerId: SRV_B,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  enqueueDeployment({
    depId: "b1",
    serverId: SRV_A,
    appId: "svc_x",
    buildServerId: SRV_A,
  });
  enqueueDeployment({
    depId: "b2",
    serverId: SRV_A,
    appId: "svc_x",
    buildServerId: SRV_B,
  });

  await waitFor(() => started.length === 1, "the first one starts");
  await settle();
  assert.deepEqual(
    started,
    ["b1"],
    "only the older deploy runs; the newer waits its turn",
  );
  assert.equal(
    await statusOf("b2"),
    "queued",
    "held back despite a free lane on the other builder",
  );

  await finish("b1");
  await waitFor(
    () => started.includes("b2"),
    "b2 runs once b1 releases the stack",
  );
  assert.deepEqual(
    started,
    ["b1", "b2"],
    "strict order preserved across lanes",
  );
  await finish("b2");
});

test("a preview and a production deploy of one app do run in parallel", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await setConcurrency(SRV_A, 2);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "prod",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "prev",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    deployKey: "svc_x__pr-7",
    environment: "preview",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  enqueueDeployment({ depId: "prod", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "prev", serverId: SRV_A, appId: "svc_x" });

  await waitFor(() => started.length === 2, "both run: different stacks");
  assert.deepEqual([...started].sort(), ["prev", "prod"]);
  await finish("prod");
  await finish("prev");
});

test("concurrency 2: two distinct services run, but never two of the same service", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await setConcurrency(SRV_A, 2);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "x1",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "x2",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });
  await seedDeployment(db, {
    id: "y1",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:03.000Z",
  });

  enqueueDeployment({ depId: "x1", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "x2", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "y1", serverId: SRV_A, appId: "svc_y" });

  await waitFor(() => started.length === 2, "two slots filled");
  await settle();
  assert.deepEqual(
    started,
    ["x1", "y1"],
    "x1 + y1 run; x2 waits though a slot rule would allow it (same service as x1)",
  );
  assert.equal(
    await statusOf("x2"),
    "queued",
    "the second same-service deploy is held back",
  );

  await finish("x1");
  await waitFor(
    () => started.includes("x2"),
    "x2 runs once x1 (its service) frees",
  );
  assert.deepEqual(started, ["x1", "y1", "x2"]);
  await finish("y1");
  await finish("x2");
});

test("a canceled queued deploy is skipped by the drain", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "d1",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "d2",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  enqueueDeployment({ depId: "d1", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "d2", serverId: SRV_A, appId: "svc_y" });
  await waitFor(() => started.length === 1, "d1 started");

  await db
    .update(deploymentsTable)
    .set({ status: "canceled" })
    .where(eq(deploymentsTable.id, "d2"));

  await finish("d1");
  await settle();
  assert.deepEqual(started, ["d1"], "the canceled deploy is never dispatched");
  assert.equal(await statusOf("d2"), "canceled");
});

test("startDeployQueue re-drains an existing queued backlog on boot", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "b1",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "b2",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  await startDeployQueue();
  await waitFor(() => started.length === 1, "boot drain started the oldest");
  await settle();
  assert.deepEqual(started, ["b1"], "concurrency 1: only the oldest, in order");
  await finish("b1");
  await waitFor(
    () => started.length === 2,
    "second drained after the first finished",
  );
  assert.deepEqual(started, ["b1", "b2"]);
});

test("startDeployQueue backfills a queued row missing its serverId", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, { id: "old", appId: "svc_x", status: "queued" });
  assert.equal(
    (
      await db
        .select({ s: deploymentsTable.serverId })
        .from(deploymentsTable)
        .where(eq(deploymentsTable.id, "old"))
    )[0]?.s,
    null,
  );

  await startDeployQueue();
  await waitFor(() => started.length === 1, "backfilled row got drained");
  assert.deepEqual(started, ["old"]);
  const backfilled = (
    await db
      .select({ s: deploymentsTable.serverId })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, "old"))
  )[0]?.s;
  assert.equal(backfilled, SRV_A, "server_id resolved from the owning service");
  await finish("old");
});

test("startDeployment supersedes an older still-queued deploy of the same service", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "old",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });

  const fresh = await startDeployment("svc_x", {
    creator: "Owner",
    commitMessage: "newer",
  });

  assert.equal(
    await statusOf("old"),
    "canceled",
    "the older queued deploy is superseded",
  );
  assert.notEqual(fresh, "old");
  await waitFor(() => started.includes(fresh), "the new deploy runs");
  assert.deepEqual(
    started,
    [fresh],
    "only the fresh deploy is dispatched, not the superseded one",
  );
  await finish(fresh);
});

test("two deploys started at once leave the newest one to run", async () => {
  const { runner, started, finish } = makeFakeRunner();
  await seedServer(db, SRV_A);
  await setConcurrency(SRV_A, 1);
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "building" });
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "active" });
  await seedDeployment(db, {
    id: "busy",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  __setRunnerForTest(runner);
  enqueueDeployment({ depId: "busy", serverId: SRV_A, appId: "svc_y" });
  await waitFor(() => started.length === 1, "the lane is taken");

  await Promise.all(
    [1, 2, 3].map(() => startDeployment("svc_x", { creator: "Owner" })),
  );
  const rows = await db
    .select()
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, "svc_x"))
    .orderBy(deploymentsTable.seq);
  assert.deepEqual(
    rows.map((r) => r.status),
    ["canceled", "canceled", "queued"],
  );
  const [app] = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "svc_x"));
  assert.equal(app.latestDeploymentId, rows[2]!.id);
  await finish("busy");
  await waitFor(() => started.length === 2, "the newest one runs");
  await finish(rows[2]!.id);
});

test("deploy_concurrency is clamped to at least 1", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await setConcurrency(SRV_A, 0);
  await seedApp(db, { id: "svc_x", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_y", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "c1",
    appId: "svc_x",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "c2",
    appId: "svc_y",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });

  enqueueDeployment({ depId: "c1", serverId: SRV_A, appId: "svc_x" });
  enqueueDeployment({ depId: "c2", serverId: SRV_A, appId: "svc_y" });
  await waitFor(() => started.length === 1, "clamp to 1 still dispatches");
  await settle();
  assert.deepEqual(started, ["c1"], "0 clamped to 1 - serialized, not stalled");
  await finish("c1");
  await waitFor(() => started.length === 2, "drains after finish");
});

test("a lane is shared: the team with nothing running goes before a team's second build", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await setConcurrency(SRV_A, 2);
  await seedApp(db, { id: "svc_a1", serverId: SRV_A, status: "queued" });
  await seedApp(db, { id: "svc_a2", serverId: SRV_A, status: "queued" });
  await seedApp(db, {
    id: "svc_b",
    teamId: TEAM_B,
    serverId: SRV_A,
    status: "queued",
  });
  await seedDeployment(db, {
    id: "d_a1",
    appId: "svc_a1",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:01.000Z",
  });
  await seedDeployment(db, {
    id: "d_a2",
    appId: "svc_a2",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:02.000Z",
  });
  await seedDeployment(db, {
    id: "d_b",
    appId: "svc_b",
    serverId: SRV_A,
    status: "queued",
    createdAt: "2026-01-01T00:00:03.000Z",
  });
  enqueueDeployment({ depId: "d_a1", serverId: SRV_A, appId: "svc_a1" });
  enqueueDeployment({ depId: "d_a2", serverId: SRV_A, appId: "svc_a2" });
  enqueueDeployment({ depId: "d_b", serverId: SRV_A, appId: "svc_b" });
  await waitFor(() => started.length === 2, "two slots filled");
  await settle();
  assert.deepEqual(
    started,
    ["d_a1", "d_b"],
    "the second slot went to the team with nothing running",
  );
  await finish("d_a1");
  await waitFor(() => started.length === 3, "the third build started");
  assert.deepEqual(started, ["d_a1", "d_b", "d_a2"]);
});

// c47: lab-kit-b's start on eu-3 after its move queued behind lab-kit-a's deploy there, down 21.8 s.
test("a moved App's start never waits for another App's deploy; ordinary deploys keep the limit", async () => {
  const { runner, started } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedServer(db, SRV_B);
  await setConcurrency(SRV_A, 1);
  await queueOn(SRV_A, "busy", 0);
  enqueueDeployment({ depId: "d_busy", serverId: SRV_A, appId: "svc_busy" });
  await waitFor(() => started.length === 1, "the ordinary deploy started");
  await queueOn(SRV_A, "plain", 1);
  await queueOn(SRV_A, "m1", 2, SRV_B);
  await queueOn(SRV_A, "m2", 3, SRV_B);
  enqueueDeployment({ depId: "d_m2", serverId: SRV_A, appId: "svc_m2" });
  await waitFor(() => started.length === 3, "both moves started");
  await settle();
  assert.deepEqual([...started].sort(), ["d_busy", "d_m1", "d_m2"]);
  assert.equal(await statusOf("d_plain"), "queued");
});

// c48: two moves onto eu-3 (one core) started together and were down 17.2 s each, one alone 5 s.
test("moved Apps' starts take one lane per CPU core, ahead of every ordinary deploy", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedServer(db, SRV_B);
  await setConcurrency(SRV_A, 1);
  await db
    .update(serversTable)
    .set({ cpuCores: 1 })
    .where(eq(serversTable.id, SRV_A));
  await queueOn(SRV_A, "busy", 0);
  enqueueDeployment({ depId: "d_busy", serverId: SRV_A, appId: "svc_busy" });
  await waitFor(() => started.length === 1, "the ordinary deploy started");
  await queueOn(SRV_A, "plain", 1);
  await queueOn(SRV_A, "m1", 2, SRV_B);
  await queueOn(SRV_A, "m2", 3, SRV_B);
  enqueueDeployment({ depId: "d_m1", serverId: SRV_A, appId: "svc_m1" });
  await waitFor(() => started.length >= 2, "the first move started");
  await settle();
  assert.deepEqual(started, ["d_busy", "d_m1"], "one move per core");
  await finish("d_busy");
  await settle();
  assert.deepEqual(started, ["d_busy", "d_m1"], "a waiting move goes first");
  await finish("d_m1");
  await waitFor(() => started.length >= 3, "the second move started");
  await settle();
  assert.equal(started[2], "d_m2");
  assert.equal(await statusOf("d_plain"), "queued");
  await finish("d_m2");
  await waitFor(() => started.length === 4, "the ordinary deploy started");
  assert.equal(started[3], "d_plain");
});

/** svc_<name>'s deploy d_<name> queued on `serverId`; `from` makes it a move's start from that server. */
async function queueOn(
  serverId: string,
  name: string,
  second: number,
  from?: string,
): Promise<void> {
  await seedApp(db, { id: `svc_${name}`, serverId, status: "queued" });
  if (from)
    await db
      .update(appsTable)
      .set({ migrateFromServerId: from })
      .where(eq(appsTable.id, `svc_${name}`));
  await seedDeployment(db, {
    id: `d_${name}`,
    appId: `svc_${name}`,
    serverId,
    status: "queued",
    createdAt: `2026-01-01T00:00:0${second}.000Z`,
  });
}

test("a deploy waiting for GitHub is skipped, and starts by itself when the wait ends", async () => {
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "svc_w", serverId: SRV_A, status: "queued" });
  await seedDeployment(db, {
    id: "d_w",
    appId: "svc_w",
    serverId: SRV_A,
    status: "queued",
  });
  await db
    .update(deploymentsTable)
    .set({ waitUntil: new Date(Date.now() + 300).toISOString() })
    .where(eq(deploymentsTable.id, "d_w"));

  enqueueDeployment({ depId: "d_w", serverId: SRV_A, appId: "svc_w" });
  await settle();
  assert.deepEqual(started, [], "nothing starts while it waits");

  await waitFor(() => started.length === 1, "started after the wait", 3000);
  await finish("d_w");
  await settle();
});

test("a deploy waits for its server as long as any other, whoever queued it", async () => {
  const waits: Record<string, number> = {};
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest((depId) => {
    waits[depId] = linkWaitMs();
    return runner(depId);
  });
  await seedServer(db, SRV_A);
  for (const n of [1, 2]) {
    await seedApp(db, { id: `svc_${n}`, serverId: SRV_A, status: "queued" });
    await seedDeployment(db, {
      id: `d_${n}`,
      appId: `svc_${n}`,
      serverId: SRV_A,
      status: "queued",
      createdAt: `2026-01-01T00:00:0${n}.000Z`,
    });
  }
  await withLinkWait(2_000, async () =>
    enqueueDeployment({ depId: "d_1", serverId: SRV_A, appId: "svc_1" }),
  );
  await waitFor(() => started.length === 1, "the first");
  await finish("d_1");
  await waitFor(() => started.length === 2, "the second");
  await finish("d_2");
  assert.deepEqual(waits, { d_1: LINK_WAIT_MS, d_2: LINK_WAIT_MS });
});

test("on its way out, Deplo starts no queued deploy: the next start takes it", async (t) => {
  await seedServer(db, SRV_A);
  await seedApp(db, { id: "prj_1", serverId: SRV_A });
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_1",
    status: "queued",
    serverId: SRV_A,
  });
  const { runner, started, finish } = makeFakeRunner();
  __setRunnerForTest(runner);
  const stopping = Symbol.for("deplo.scheduler.lease.stopping");
  const g = globalThis as unknown as Record<symbol, unknown>;
  t.after(() => delete g[stopping]);
  stopAcquiringLeases();
  await startDeployQueue();
  await settle();
  assert.deepEqual(started, []);
  delete g[stopping];
  await startDeployQueue();
  await waitFor(() => started.length === 1, "the next start runs it");
  await finish("dpl_1");
});
