import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  ipPortsLeft,
} from "../../db/schema/control-plane/network";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { activities } from "../../db/schema/control-plane/activity";
import { TEAM_A } from "../identity-test-helpers";
import { seedApp } from "../app-graph-test-helpers";
import { deleteApp } from "./delete";
import { moveAppToServer, updateAppSource } from "./source";
import { setAppBuildServer } from "./build-settings";
import { withRevokeBeforeTransaction } from "../servers/revoke-test-helpers";
import { completePendingAppMigration } from "./server-move";
import { resumeCutMoves } from "../../deploy/build/restart-recovery";
import { holdKeyedLock } from "../keyed-mutex";
import {
  APP,
  Host,
  REAL,
  SINGLE_YAML,
  SLUG,
  SRV_A,
  SRV_B,
  SRV_C,
  T0,
  VOL,
  WRITTEN,
  asOwner,
  collect,
  db,
  fleet,
  host,
  latestDeployment,
  pendingMove,
  pendingStackMove,
  pg,
  quiet,
  row,
  seedMovable,
  serverMoveFixture,
  tarWith,
  teardownsQueuedOn,
} from "./server-move-test-helpers";

serverMoveFixture();

const FILES = tarWith("files/config.yml", "CFG");

const move = (serverId: string) =>
  asOwner(() =>
    updateAppSource(APP, {
      source: "docker-image",
      dockerImage: "nginx:1",
      repo: null,
      serverId,
    }),
  );

test("a move marks the old server as the data's home and queues the deploy that carries it", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await move(SRV_B);
  const r = await row();
  assert.equal(r.serverId, SRV_B);
  assert.equal(
    r.migrateFromServerId,
    SRV_A,
    "the marker no longer depends on a deployment row still existing",
  );
  const deps = await db
    .select({ serverId: deploymentsTable.serverId })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.deepEqual(deps, [{ serverId: SRV_B }]);
});

test("an edit that is not a move leaves a pending move alone", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await move(SRV_B);
  await asOwner(() =>
    updateAppSource(APP, {
      source: "docker-image",
      dockerImage: "nginx:2",
      repo: null,
    }),
  );
  assert.equal((await row()).migrateFromServerId, SRV_A);
});

test("re-targeting a pending move keeps the data's real source and removes the stray stack", async () => {
  await seedMovable();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: host(), [SRV_B]: B, [SRV_C]: host() });
  await move(SRV_B);
  await move(SRV_C);
  const r = await row();
  assert.equal(r.serverId, SRV_C);
  assert.equal(r.migrateFromServerId, SRV_A, "the data never left A");
  assert.ok(
    B.calls.includes(`destroy:${SLUG}:v`),
    `the half-built stack on B went: ${B.calls}`,
  );
});

test("moving back onto the data's server calls the move off", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host({ fail: { dial: "down" } }) });
  await move(SRV_B);
  await move(SRV_A);
  const r = await row();
  assert.equal(r.serverId, SRV_A);
  assert.equal(r.migrateFromServerId, null);
  assert.equal(
    (await teardownsQueuedOn(SRV_B)).length,
    1,
    "the unreachable intermediate host's stack is queued for teardown",
  );
});

test("a host port already published on the target refuses the move", async () => {
  await seedMovable();
  await seedApp(db, { id: "prj_other", slug: "other", serverId: SRV_B });
  await pg.exec(
    `insert into app_ports (port_id, app_id, position, published, target, protocol)
       values ('prt_1', '${APP}', 0, 8080, 80, 'tcp'),
              ('prt_2', 'prj_other', 0, 8080, 80, 'tcp')`,
  );
  await assert.rejects(() => move(SRV_B), /Port 8080 is already published/);
  assert.equal((await row()).serverId, SRV_A);
});

test("an app whose import copy failed is not moved until that is resolved", async () => {
  await seedMovable();
  await db
    .update(appsTable)
    .set({ dataCopyError: "the source was off" })
    .where(eq(appsTable.id, APP));
  await assert.rejects(() => move(SRV_B), /did not come across/);
});

// The App may still publish on an address its team gave back on each of these servers.
async function releasedWithPorts(...servers: string[]): Promise<void> {
  await db.insert(ipAssignments).values(
    servers.map((serverId) => ({
      id: `ipa_${serverId}`,
      serverId,
      address: "203.0.113.40",
      teamId: TEAM_A,
      teamName: "A",
      assignedAt: T0,
      assignedBy: "staff",
      releasedAt: T0,
    })),
  );
  await db.insert(ipPortsLeft).values(
    servers.map((serverId) => ({
      assignmentId: `ipa_${serverId}`,
      kind: "app" as const,
      workloadId: APP,
    })),
  );
}
const stillWaiting = async () =>
  (
    await db
      .select({ serverId: ipAssignments.serverId })
      .from(ipPortsLeft)
      .innerJoin(ipAssignments, eq(ipAssignments.id, ipPortsLeft.assignmentId))
  ).map((r) => r.serverId);

test("a move with nothing to copy frees the old server's address, not one released on the new server", async () => {
  await pendingMove();
  await releasedWithPorts(SRV_A, SRV_B);
  const A = host();
  fleet({ [SRV_A]: A, [SRV_B]: host({ stackYaml: SINGLE_YAML }) });
  await completePendingAppMigration(APP, SRV_B, collect([]));
  assert.deepEqual(await stillWaiting(), [SRV_B]);
});

test("the data crosses, the new stack comes back up on it, the old host is torn down", async () => {
  await pendingMove();
  await releasedWithPorts(SRV_A, SRV_B);
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
    files: FILES,
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done");
  assert.ok(
    B.volumes.get(VOL)?.equals(REAL),
    "the volume arrived byte for byte",
  );
  assert.equal(B.running, true);
  assert.equal(A.stackYaml, null, "the old stack is gone");
  assert.ok(A.calls.includes(`destroy:${SLUG}:v`), `${A.calls}`);
  assert.deepEqual(await stillWaiting(), [SRV_B], "and so are its ports there");
  assert.equal((await row()).migrateFromServerId, null);
  assert.equal(
    B.calls.includes(`importFiles:${SLUG}`),
    false,
    "a single-image app without mounts has no files dir to carry",
  );
});

test("a restart that cut the copy short: the next start copies the data again", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, FILES]]) });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.deepEqual(await resumeCutMoves(), [APP]);
  assert.ok(B.volumes.get(VOL)?.equals(REAL), "the half copy is replaced");
  assert.equal(B.running, true);
  assert.equal((await row()).migrateFromServerId, null);
  assert.deepEqual(await resumeCutMoves(), [], "nothing is left to resume");
});

test("a move whose data is whole is not copied again, even if its old server is still being cleared", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML });
  A.fail.destroy = "busy";
  fleet({ [SRV_A]: A, [SRV_B]: B });
  await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal((await row()).migrateFromServerId, null);
  assert.deepEqual(await resumeCutMoves(), []);
});

test("a move is over before its app starts: a restart there starts it, and copies nothing again", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  let atStart: unknown;
  B.onStart = async () => {
    const r = await row();
    atStart = {
      from: r.migrateFromServerId,
      status: r.status,
      owed: (await teardownsQueuedOn(SRV_A)).length,
    };
  };
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  assert.deepEqual(atStart, { from: null, status: "starting", owed: 1 });
  assert.equal((await row()).status, "active");

  await db
    .update(appsTable)
    .set({ status: "starting" })
    .where(eq(appsTable.id, APP));
  B.running = false;
  B.volumes.set(VOL, FILES);
  A.calls = [];
  assert.deepEqual(await resumeCutMoves(), []);
  assert.equal(B.running, true);
  assert.equal((await row()).status, "active");
  assert.ok(B.volumes.get(VOL)?.equals(FILES), "what it wrote since is kept");
  assert.deepEqual(A.calls, []);
});

for (const [what, failA, failB] of [
  ["cannot be read", { read: "busy" }, {}],
  ["cannot be handed over", {}, { stop: "busy" }],
] as [string, Host["fail"], Host["fail"]][])
  test(`a move resumed after a restart that ${what} starts the app where its data is`, async () => {
    await pendingMove();
    await latestDeployment("ready");
    // The attempt the restart cut had stopped it there.
    const A = host({
      stackYaml: SINGLE_YAML,
      volumes: new Map([[VOL, REAL]]),
      fail: failA,
    });
    const B = host({ stackYaml: SINGLE_YAML, running: true, fail: failB });
    fleet({ [SRV_A]: A, [SRV_B]: B });
    assert.deepEqual(await resumeCutMoves(), [APP]);
    assert.equal(A.running, true);
    const r = await row();
    assert.equal(r.serverId, SRV_A);
    assert.equal(r.migrateFromServerId, null);
    assert.equal(r.status, "active");
  });

test("a stack built from its repository takes along what it wrote in its folders", async () => {
  const { A, B } = await pendingStackMove("c1", "c1");
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done", lines.join("\n"));
  assert.ok(B.checkout?.equals(WRITTEN), "./data is on the new server");
  assert.equal(B.running, true);
  assert.equal(A.stackYaml, null, "the old stack is gone");
  assert.equal(B.calls.includes("checkout:c1"), false, "it was whole already");
  assert.equal(
    lines.some((l) => /not copied/.test(l)),
    false,
    lines.join("\n"),
  );
});

test("a server move is refused while a deploy, copy or restore holds the app", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  const release = await holdKeyedLock(`app-lifecycle:${APP}`);
  try {
    await assert.rejects(move(SRV_B), /busy with a deploy/);
  } finally {
    release();
  }
  assert.equal((await row()).serverId, SRV_A);
});

test("an app that never ran on the old server moves without stopping anything", async () => {
  await pendingMove();
  const A = host();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "nothing");
  assert.equal(B.running, true);
  assert.deepEqual(B.calls, [], "the fresh stack was left alone");
  assert.equal((await row()).migrateFromServerId, null);
});

test("an imported app - data on the old host, never deployed there - still carries its volume", async () => {
  await pendingMove();
  const A = host({ volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "done");
  assert.ok(B.volumes.get(VOL)?.equals(REAL));
  assert.equal(
    A.calls.includes(`stop:${SLUG}`),
    false,
    "no stack to stop there",
  );
  assert.equal(A.volumes.has(VOL), false, "the imported volume was reclaimed");
});

test("a volume not found where Deplo looked keeps the old host's volumes", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([["deplo-mv-other", REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done");
  assert.ok(A.calls.includes(`destroy:${SLUG}:keep`), `${A.calls}`);
  assert.equal(
    A.volumes.has("deplo-mv-other"),
    true,
    "nothing on A was reclaimed",
  );
  assert.ok(lines.some((l) => /was not on srv_1/.test(l)));
});

test("what a move leaves behind on purpose is said in the log", async () => {
  await pendingMove();
  await pg.exec(
    `insert into app_volumes (volume_id, app_id, position, type, name, mount_path, host_path, read_only)
       values ('vol_2', '${APP}', 1, 'host', 'shared', '/mnt/shared', '/srv/shared', false)`,
  );
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  fleet({
    [SRV_A]: A,
    [SRV_B]: host({ stackYaml: SINGLE_YAML, running: true }),
  });
  const lines: string[] = [];
  await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.ok(
    lines.some((l) => /host path \/srv\/shared is not copied/.test(l)),
    lines.join("\n"),
  );
});

test("an empty files dir on the old host never wipes the one the deploy just rendered", async () => {
  await pendingMove();
  await pg.exec(
    `insert into app_mounts (app_id, position, file_path, content)
       values ('${APP}', 0, 'config.yml', 'a: 1')`,
  );
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true, files: FILES });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  assert.equal(B.calls.includes(`importFiles:${SLUG}`), false);
  assert.ok(B.files?.equals(FILES), "B's rendered files are intact");
});

test("deleting an app mid-move tears its stack down on the old host too", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  await asOwner(() => deleteApp(APP));
  assert.equal(A.stackYaml, null, `the old host's stack went too: ${A.calls}`);
  assert.equal(B.stackYaml, null);
});

test("moveAppToServer keeps the source, records the move and redeploys", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  const dom = {
    appId: APP,
    status: "valid",
    isPrimary: false,
    ssl: false,
    createdAt: T0,
  };
  await db.insert(domainsTable).values([
    { ...dom, id: "dom_1", name: "typed-0a000001.deplo.site" },
    { ...dom, id: "dom_2", name: "acme.com" },
  ]);
  await asOwner(() => moveAppToServer(APP, SRV_B));
  const r = await row();
  assert.equal(r.serverId, SRV_B);
  assert.equal(r.migrateFromServerId, SRV_A);
  assert.equal(r.dockerImage, "nginx:1");
  const doms = await db.select().from(domainsTable).orderBy(domainsTable.id);
  assert.deepEqual(
    doms.map((d) => d.name),
    ["typed-0a000002.deplo.site", "acme.com"],
  );
  const deps = await db
    .select({ serverId: deploymentsTable.serverId })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.deepEqual(deps, [{ serverId: SRV_B }]);
  const acts = await db
    .select({ message: activities.message })
    .from(activities);
  assert.ok(
    acts.some((a) => a.message === `Moved ${APP} to ${SRV_B}`),
    JSON.stringify(acts),
  );
});

test("moveAppToServer on an upload app with no archive moves without deploying", async () => {
  await seedApp(db, { id: APP, slug: SLUG, source: "upload", serverId: SRV_A });
  await db
    .update(appsTable)
    .set({ repoUrl: null, repoRepo: null })
    .where(eq(appsTable.id, APP));
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await asOwner(() => moveAppToServer(APP, SRV_B));
  assert.equal((await row()).serverId, SRV_B);
  const deps = await db
    .select()
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.equal(deps.length, 0);
});

test("a revoke that lands after the roster read still stops the move", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await assert.rejects(
    withRevokeBeforeTransaction(db, SRV_B, () => move(SRV_B)),
    /isn't available to this team/,
  );
  assert.equal((await row()).serverId, SRV_A);
});

test("a revoke that lands after the roster read keeps builds off that server", async () => {
  await seedMovable();
  await assert.rejects(
    withRevokeBeforeTransaction(db, SRV_B, () =>
      asOwner(() => setAppBuildServer(APP, { buildServerId: SRV_B })),
    ),
    /isn't available to this team/,
  );
  assert.notEqual((await row()).buildServerId, SRV_B);
});
