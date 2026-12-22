import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { dockerCleanupRuns as runsTable } from "../db/schema/control-plane/docker-cleanup";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import type { DockerCleanupRequest } from "../agent/gen/index.deplo.agent.v1";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import {
  CLEANUP_KEEP_PER_SLUG_CAPABILITY,
  DOCKER_CLEANUP_CAPABILITY,
} from "../infra/agent-client/hello-capabilities";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
  seedServer,
  SERVER_1,
} from "./app-graph-test-helpers";
import { seedDatabase } from "./backup-test-helpers";
import {
  seedCleanupRun,
  TRUNCATE_CLEANUP,
} from "./docker-cleanup-test-helpers";
import {
  serversWithDeploySweepInFlight,
  sweepSupersededAppImages,
} from "./docker-cleanup/deploy-sweep";
import {
  liveNetworkNames,
  liveStackSlugs,
} from "./docker-cleanup/live-inventory";
import {
  pruneCleanupRunHistory,
  reconcileInFlightCleanupRuns,
} from "./docker-cleanup/run-history";
import {
  __settleCleanupSweeps,
  runCleanupNow,
  runScheduledCleanup,
} from "./docker-cleanup/sweep";
import { afterDeployReady } from "../deploy/build/deployment-state";
import { deleteApp } from "./apps/delete";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const USER_VIEWER = "user_viewer";
const USER_INFRA = "user_infra";

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_CLEANUP}
    truncate table activities, servers, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: USER_VIEWER,
        teamId: TEAM_A,
        role: "viewer",
        capabilities: ["view"],
      },
      {
        id: USER_INFRA,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_backups"],
        isInstanceAdmin: false,
      },
    ],
  });
  await seedServer(db);
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const asViewer = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_VIEWER, teamId: TEAM_A }, fn);

const asInfraMember = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_INFRA, teamId: TEAM_A }, fn);

const allRuns = () => db.select().from(runsTable);

const denied = /Only an instance admin can do that/;

async function assertEveryEntryPointRefused() {
  await assert.rejects(
    () => runCleanupNow(SERVER_1),
    denied,
    "the sweep itself",
  );
}

test("a plain member is refused by every entry point", async () => {
  await asViewer(assertEveryEntryPointRefused);
  assert.equal((await allRuns()).length, 0);
});

test("manage_infra alone does NOT reach Docker cleanup - the gate is instance-admin", async () => {
  await asInfraMember(assertEveryEntryPointRefused);

  assert.equal((await allRuns()).length, 0);
});

test("runCleanupNow answers `running` at once and records the failure in the background", async () => {
  const started = await asOwner(() => runCleanupNow(SERVER_1));
  assert.equal(started.status, "running");
  assert.equal(started.finishedAt, null);
  assert.equal(started.trigger, "manual");
  assert.equal(started.actor, USER_1);

  await __settleCleanupSweeps();

  const runs = await allRuns();
  assert.equal(runs.length, 1, "the attempt landed in the history");
  const run = runs[0]!;
  assert.equal(run.id, started.id, "the same run the click was answered with");
  assert.equal(run.status, "failed");
  assert.equal(run.serverId, SERVER_1);
  assert.equal(run.trigger, "manual");
  assert.equal(run.actor, USER_1);
  assert.equal(run.reclaimedBytes, 0);
  assert.ok(run.finishedAt, "a failed run is finished, not left hanging");
  assert.match(
    run.error ?? "",
    /not provisioned yet/,
    "the failure text is the one the operator can act on",
  );
});

test("a second sweep is refused while one is already running on that host", async () => {
  await seedCleanupRun(db, {
    id: "dcr_live",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  await asOwner(async () => {
    await assert.rejects(() => runCleanupNow(SERVER_1), /already running/);
  });
  assert.equal((await allRuns()).length, 1, "no second run row was written");
});

test("the scheduler does not start a sweep beside one already running", async () => {
  await db
    .update(serversTable)
    .set({ agentCertFingerprint: "fp" })
    .where(eq(serversTable.id, SERVER_1));
  await seedCleanupRun(db, {
    id: "dcr_live",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  await runScheduledCleanup(SERVER_1, SERVER_1);
  assert.equal((await allRuns()).length, 1, "no second run row was written");
});

test("a run whose result cannot be written is still closed", async () => {
  let failNext = true;
  const flaky = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "update" && failNext) {
        failNext = false;
        return () => {
          throw new Error("connection reset");
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  __setTestDb(flaky);
  try {
    await asOwner(() => runCleanupNow(SERVER_1));
    await __settleCleanupSweeps();
  } finally {
    __setTestDb(db);
  }
  const [run] = await allRuns();
  assert.equal(run!.status, "failed");
  assert.equal(run!.error, "connection reset");
  assert.ok(run!.finishedAt);
});

test("reconcileInFlightCleanupRuns fails a stranded run and leaves a fresh one alone", async () => {
  const stranded = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const fresh = new Date(Date.now() - 5 * 60_000).toISOString();
  await seedCleanupRun(db, {
    id: "dcr_stranded",
    status: "running",
    startedAt: stranded,
  });
  await seedCleanupRun(db, {
    id: "dcr_fresh",
    status: "running",
    startedAt: fresh,
  });

  const flipped = await reconcileInFlightCleanupRuns();
  assert.equal(
    flipped,
    1,
    "only the run past the 90min orphan window is settled",
  );

  const [strandedRow] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, "dcr_stranded"));
  assert.equal(strandedRow!.status, "failed");
  assert.match(
    strandedRow!.error ?? "",
    /Interrupted by a control-plane restart/,
  );
  assert.ok(strandedRow!.finishedAt);

  const [freshRow] = await db
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, "dcr_fresh"));
  assert.equal(freshRow!.status, "running");
  assert.equal(freshRow!.finishedAt, null);
});

test("pruneCleanupRunHistory keeps the newest 3×servers and never a running row", async () => {
  await seedCleanupRun(db, {
    id: "dcr_stuck",
    status: "running",
    startedAt: "2026-01-01T00:00:00.000Z",
  });
  for (let i = 1; i <= 5; i++) {
    await seedCleanupRun(db, {
      id: `dcr_t${i}`,
      startedAt: `2026-01-0${i + 1}T00:00:00.000Z`,
    });
  }

  const removed = await pruneCleanupRunHistory();
  assert.equal(
    removed,
    2,
    "t1 and t2 fall past the cap; the running row is immortal",
  );

  const left = (await allRuns()).map((r) => r.id).sort();
  assert.deepEqual(left, ["dcr_stuck", "dcr_t3", "dcr_t4", "dcr_t5"]);
});

test("a busy server's cleanups never push out a quiet server's history", async () => {
  await seedServer(db, "srv_quiet");
  await seedCleanupRun(db, {
    id: "dcr_quiet",
    serverId: "srv_quiet",
    startedAt: "2026-01-01T00:00:00.000Z",
  });
  for (let i = 1; i <= 7; i++)
    await seedCleanupRun(db, {
      id: `dcr_busy${i}`,
      startedAt: `2026-01-0${i + 1}T00:00:00.000Z`,
    });

  assert.equal(await pruneCleanupRunHistory(), 4);
  const left = (await allRuns()).map((r) => r.id).sort();
  assert.deepEqual(left, ["dcr_busy5", "dcr_busy6", "dcr_busy7", "dcr_quiet"]);
});

test("the executor prunes after every sweep - even a failed one", async () => {
  for (let i = 1; i <= 6; i++) {
    await seedCleanupRun(db, {
      id: `dcr_h${i}`,
      startedAt: `2026-01-0${i}T00:00:00.000Z`,
    });
  }

  await asOwner(() => runCleanupNow(SERVER_1));
  await __settleCleanupSweeps();

  const runs = await allRuns();
  assert.equal(runs.length, 3);
  const ids = runs.map((r) => r.id);
  assert.ok(
    ids.includes("dcr_h5") && ids.includes("dcr_h6"),
    "the newest survivors",
  );
  assert.ok(
    runs.some((r) => r.status === "failed" && r.actor === USER_1),
    "the fresh failed run is the newest kept row",
  );
});

test("sweepSupersededAppImages never throws and writes no history", async () => {
  assert.equal(await sweepSupersededAppImages(SERVER_1), 0);
  assert.equal(
    (await allRuns()).length,
    0,
    "the deploy-time sweep writes no history",
  );
  assert.deepEqual(
    serversWithDeploySweepInFlight(),
    [],
    "no sweep left in flight",
  );
});

test("the deploy-time sweep runs in the background, off the deploy queue", async () => {
  assert.equal(afterDeployReady("dpl_x", SERVER_1), undefined);
  assert.deepEqual(serversWithDeploySweepInFlight(), [SERVER_1]);
  while (serversWithDeploySweepInFlight().length > 0)
    await new Promise((r) => setTimeout(r, 10));
});

test("the live inventory names apps, their previews and databases", async () => {
  await seedApp(db, { id: "prj_live", slug: "web" });
  await seedPreview(db, { id: "prv_live", appId: "prj_live", prNumber: 7 });
  await seedDatabase(db, { id: "db_live", name: "shop" });

  const slugs = await asOwner(() => liveStackSlugs());
  assert.ok(slugs.includes("web"), `apps: ${slugs}`);
  assert.ok(slugs.includes("web__pr-7"), `previews: ${slugs}`);
  assert.ok(slugs.includes("db-shop"), `databases: ${slugs}`);
});

test("a torn-down preview vouches for neither a files dir nor a network", async () => {
  await seedApp(db, { id: "prj_live", slug: "web" });
  await seedPreview(db, { id: "prv_up", appId: "prj_live", prNumber: 7 });
  await seedPreview(db, {
    id: "prv_gone",
    appId: "prj_live",
    prNumber: 8,
    state: "closed",
    tornDownAt: "2026-01-01T00:00:00.000Z",
  });
  await seedPreview(db, {
    id: "prv_evicted",
    appId: "prj_live",
    prNumber: 9,
    status: "evicted",
    tornDownAt: null,
  });

  const slugs = await asOwner(() => liveStackSlugs());
  assert.ok(slugs.includes("web__pr-7"));
  assert.ok(slugs.includes("web__pr-9"), "unconfirmed teardown stays live");
  assert.ok(!slugs.includes("web__pr-8"), "confirmed gone is not live");

  const nets = await asOwner(() => liveNetworkNames());
  assert.ok(nets.includes("deplo-preview-web__pr-7"));
  assert.ok(nets.includes("deplo-preview-web__pr-9"));
  assert.ok(!nets.includes("deplo-preview-web__pr-8"), `networks: ${nets}`);
});

function fakeAgent(): DockerCleanupRequest[] {
  const sent: DockerCleanupRequest[] = [];
  __setAgentConnectorForTest(async () => {
    const conn = {
      hello: async () => ({
        capabilities: [
          DOCKER_CLEANUP_CAPABILITY,
          CLEANUP_KEEP_PER_SLUG_CAPABILITY,
        ],
      }),
      dockerCleanup: async (req: DockerCleanupRequest) => {
        sent.push(req);
        return { ok: true, error: "", results: [], reclaimedBytes: 0 };
      },
      destroyStack: async () => ({ ok: true, error: "" }),
      listInstances: async () => [],
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
  return sent;
}

test("deleting an app sweeps its images at once, not at the nightly run", async (t) => {
  t.after(() => __setAgentConnectorForTest());
  await seedApp(db, { id: "prj_gone", slug: "gone" });
  await seedApp(db, { id: "prj_live", slug: "web" });
  const sent = fakeAgent();

  await asOwner(() => deleteApp("prj_gone"));
  while (serversWithDeploySweepInFlight().length > 0)
    await new Promise((r) => setTimeout(r, 10));

  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]!.liveSlugs, ["web"]);
});

async function seedBuilds(rollbackKeep: number): Promise<void> {
  await db
    .update(serversTable)
    .set({ agentCertFingerprint: "fp" })
    .where(eq(serversTable.id, SERVER_1));
  await seedApp(db, { id: "prj_1", slug: "web", rollbackKeep });
  for (let i = 0; i < 4; i++)
    await seedDeployment(db, {
      id: `dpl_${i}`,
      appId: "prj_1",
      status: "ready",
      createdAt: new Date(Date.UTC(2026, 0, 1, 12, -i)).toISOString(),
      serverId: SERVER_1,
      imageRef: `deplo/web:dpl_${i}`,
      commitSha: `sha${i}`,
    });
}

const withImage = async () =>
  (await db.select().from(deploymentsTable))
    .filter((d) => d.imageRef)
    .map((d) => d.id)
    .sort();

test("a full disk keeps one rollback, and the older builds stop offering their image", async (t) => {
  t.after(() => __setAgentConnectorForTest());
  await seedBuilds(3);
  // Back on dpl_3: the live row re-runs its image, so it must keep naming it.
  await seedDeployment(db, {
    id: "dpl_back",
    appId: "prj_1",
    status: "ready",
    createdAt: new Date(Date.UTC(2026, 0, 1, 13)).toISOString(),
    serverId: SERVER_1,
    rollbackOf: "dpl_3",
    imageRef: "deplo/web:dpl_3",
  });
  const sent = fakeAgent();

  await runScheduledCleanup(SERVER_1, SERVER_1, true);

  assert.deepEqual(sent[0]!.keepPerSlug, { web: 2 });
  assert.deepEqual(await withImage(), ["dpl_0", "dpl_1", "dpl_back"]);
});

test("a disk with room keeps every rollback the app asked for", async (t) => {
  t.after(() => __setAgentConnectorForTest());
  await seedBuilds(3);
  const sent = fakeAgent();

  await runScheduledCleanup(SERVER_1, SERVER_1);

  assert.deepEqual(sent[0]!.keepPerSlug, { web: 4 });
  assert.equal((await withImage()).length, 4);
});
