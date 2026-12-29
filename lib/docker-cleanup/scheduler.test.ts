import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { dockerCleanupRuns as runsTable } from "../db/schema/control-plane/docker-cleanup";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { seedApp, seedServer, SERVER_1 } from "../data/app-graph-test-helpers";
import type { DockerCleanupRequest } from "../agent/gen/index.deplo.agent.v1";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import {
  CLEANUP_KEEP_PER_SLUG_CAPABILITY,
  DOCKER_CLEANUP_CAPABILITY,
} from "../infra/agent-client/hello-capabilities";
import {
  seedCleanupRun,
  TRUNCATE_CLEANUP,
} from "../data/docker-cleanup/docker-cleanup-test-helpers";
import { runWithIdentity } from "../auth/request-context";

let db: TestDb;
let pg: PGlite;
let scheduler: typeof import("./scheduler");
let lease: typeof import("../scheduler/lease");

const SERVER_2 = "srv_2";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  scheduler = await import("./scheduler");
  lease = await import("../scheduler/lease");
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await scheduler.__stopDockerCleanupScheduler();
  await pg.exec(`${TRUNCATE_CLEANUP}
    truncate table activities, servers, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, SERVER_1, { provisioned: true });
  await seedServer(db, SERVER_2, { provisioned: true });
  lease.__resetLocalLeases();
});

const NOW = new Date("2026-06-23T12:00:00Z");
const NIGHTLY = new Date("2026-06-23T04:00:00Z");

const tick = (now: Date) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    scheduler.runCleanupSchedulerTick(now),
  );

const runsFor = (serverId: string) =>
  db.select().from(runsTable).where(eq(runsTable.serverId, serverId));

test("the nightly run sweeps every server", async () => {
  await tick(NIGHTLY);

  for (const id of [SERVER_1, SERVER_2]) {
    const runs = await runsFor(id);
    assert.equal(runs.length, 1, `one cleanup run recorded for ${id}`);
    assert.equal(runs[0]!.trigger, "scheduled");
    assert.equal(runs[0]!.actor, "Scheduler");
  }
});

test("dedup: two ticks in the same minute sweep a server only once", async () => {
  await tick(NIGHTLY);
  await tick(new Date(NIGHTLY.getTime() + 5_000));

  assert.equal(
    (await runsFor(SERVER_1)).length,
    1,
    "the second same-minute tick is deduped",
  );
});

test("catch-up: a server overdue by 26h sweeps even when the cron does not match", async () => {
  await seedCleanupRun(db, {
    id: "dcr_old",
    serverId: SERVER_1,
    status: "success",
    startedAt: new Date(NOW.getTime() - 26 * 60 * 60_000).toISOString(),
  });
  await seedCleanupRun(db, {
    id: "dcr_recent",
    serverId: SERVER_2,
    status: "success",
    startedAt: new Date(NOW.getTime() - 60 * 60_000).toISOString(),
  });

  await tick(NOW);

  const s1 = await runsFor(SERVER_1);
  assert.equal(
    s1.length,
    2,
    "the overdue host ran LATE rather than not at all",
  );
  assert.equal(
    s1.filter((r) => r.trigger === "scheduled").length,
    1,
    "exactly one new scheduled run",
  );
  assert.equal(
    (await runsFor(SERVER_2)).length,
    1,
    "the recently-swept host waited for its cron minute",
  );
});

test("a run orphaned by a crash is failed and stops holding its server", async () => {
  await seedCleanupRun(db, {
    id: "dcr_orphan",
    serverId: SERVER_1,
    status: "running",
    startedAt: new Date(NIGHTLY.getTime() - 2 * 3_600_000).toISOString(),
  });

  await tick(NIGHTLY);

  const s1 = await runsFor(SERVER_1);
  assert.equal(s1.find((r) => r.id === "dcr_orphan")!.status, "failed");
  assert.equal(s1.length, 2, "the freed server is swept again");
});

test("a server with a run already in flight does not stack a second one", async () => {
  await seedCleanupRun(db, {
    id: "dcr_inflight",
    serverId: SERVER_1,
    status: "running",
    startedAt: NIGHTLY.toISOString(),
  });

  await tick(NIGHTLY);

  const s1 = await runsFor(SERVER_1);
  assert.equal(s1.length, 1, "no second run stacked on the busy host");
  assert.equal(s1[0]!.id, "dcr_inflight");
  assert.equal(s1[0]!.status, "running", "and the in-flight run is left alone");
  assert.equal(
    (await runsFor(SERVER_2)).length,
    1,
    "the idle host still swept",
  );
});

test("the cleanup lease and the backup lease are independent", async () => {
  assert.equal(
    await lease.acquireLease(
      lease.DOCKER_CLEANUP_LEASE,
      "another-instance",
      NIGHTLY,
    ),
    true,
  );

  await tick(NIGHTLY);
  assert.equal(
    (await runsFor(SERVER_1)).length,
    0,
    "no sweep while the cleanup lease is held elsewhere",
  );

  await lease.releaseLease(lease.DOCKER_CLEANUP_LEASE, "another-instance");
  assert.equal(
    await lease.acquireLease(
      lease.BACKUP_SCHEDULER_LEASE,
      "another-instance",
      NIGHTLY,
    ),
    true,
  );

  await tick(new Date(NIGHTLY.getTime() + 60_000));
  assert.equal(
    (await runsFor(SERVER_1)).length,
    1,
    "a foreign BACKUP lease does not block the cleanup tick",
  );
});

test("a full disk is swept before the nightly run, at most once an hour", async () => {
  for (const id of [SERVER_1, SERVER_2])
    await seedCleanupRun(db, {
      id: `dcr_${id}`,
      serverId: id,
      startedAt: new Date(NOW.getTime() - 2 * 60 * 60_000).toISOString(),
    });
  scheduler.noteDiskPressure(
    SERVER_1,
    scheduler.DISK_PRESSURE_PCT + 5,
    NOW.getTime(),
  );
  scheduler.noteDiskPressure(SERVER_2, 50, NOW.getTime());

  await tick(NOW);
  assert.equal((await runsFor(SERVER_1)).length, 2, "the full disk swept now");
  assert.equal((await runsFor(SERVER_2)).length, 1, "the roomy one waited");

  const later = new Date(NOW.getTime() + 10 * 60_000);
  scheduler.noteDiskPressure(SERVER_1, 95, later.getTime());
  await tick(later);
  assert.equal(
    (await runsFor(SERVER_1)).length,
    2,
    "not again within the hour",
  );
});

test("a full disk caps the rollbacks it keeps, a roomy one does not", async (t) => {
  t.after(() => __setAgentConnectorForTest());
  const kept = new Map<string, DockerCleanupRequest["keepPerSlug"]>();
  __setAgentConnectorForTest(async (serverId) => {
    const conn = {
      hello: async () => ({
        capabilities: [
          DOCKER_CLEANUP_CAPABILITY,
          CLEANUP_KEEP_PER_SLUG_CAPABILITY,
        ],
      }),
      dockerCleanup: async (req: DockerCleanupRequest) => {
        kept.set(serverId, req.keepPerSlug);
        return { ok: true, error: "", results: [], reclaimedBytes: 0 };
      },
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
  await seedApp(db, { id: "prj_1", slug: "full", rollbackKeep: 5 });
  await seedApp(db, {
    id: "prj_2",
    slug: "roomy",
    rollbackKeep: 5,
    serverId: SERVER_2,
  });
  scheduler.noteDiskPressure(SERVER_1, 95, NIGHTLY.getTime());
  scheduler.noteDiskPressure(SERVER_2, 50, NIGHTLY.getTime());

  await tick(NIGHTLY);

  assert.deepEqual(kept.get(SERVER_1), { full: 2 });
  assert.deepEqual(kept.get(SERVER_2), { roomy: 6 });
});

test("a stale disk reading triggers nothing", async () => {
  await seedCleanupRun(db, {
    id: "dcr_s1",
    serverId: SERVER_1,
    startedAt: new Date(NOW.getTime() - 2 * 60 * 60_000).toISOString(),
  });
  scheduler.noteDiskPressure(SERVER_1, 99, NOW.getTime() - 10 * 60_000);

  await tick(NOW);
  assert.equal((await runsFor(SERVER_1)).length, 1);
});
