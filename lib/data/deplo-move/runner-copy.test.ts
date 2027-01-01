import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-move-"));

import { runWithIdentity } from "../../auth/request-context";
import { decryptSecret, encryptSecret } from "../../crypto";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  deployments as deploymentsTable,
  pendingTeardowns,
} from "../../db/schema/control-plane/deployments";
import {
  deploMoves,
  deploMoveServers,
  deploMoveWorkloads,
} from "../../db/schema/control-plane/deplo-move";
import { cronJobs, cronRuns } from "../../db/schema/control-plane/crons";
import { migrationRuns } from "../../db/schema/control-plane/migration";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { seedApp, seedDeployment } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import { dumpInstance } from "./dump";
import { instanceFrozen, invalidateFrozen } from "./freeze";
import {
  MIGRATION_STOPPED_NOTE,
  __setAfterMoveForTest,
  __setRestorerForTest,
  __waitForMoveForTest,
  resumeDeploMoves,
} from "./runner";
import {
  DATA,
  DB_VOLUME,
  T0,
  WEB_IMAGE,
  afterMoves,
  agents,
  deploys,
  old,
  resetRunnerFixture,
  restored,
  setAfterRestore,
  startedMove,
  undoRunnerFixture,
} from "./runner-test-helpers";
import { schedulesPaused } from "./schedules";
import { restoreInstallationFiles } from "../../extensions/files";
import {
  UPTIME,
  packDepx,
  signedDepx,
} from "../../extensions/depx-test-helpers";
import { fakeReleases } from "../../extensions/releases-test-helpers";
import { __setSigningForTest } from "../../extensions/signing-keys";
import { moveBanner, moveStatus } from "./target-status";
import {
  MOVE_CODE,
  NEW,
  OLD,
  SELF_IP,
  stepsCalled,
  workloadInfo,
} from "./target-test-helpers";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_PUBLIC_URL = NEW;
  process.env.DEPLO_SERVER_IP = SELF_IP;
});

after(async () => {
  undoRunnerFixture();
  __resetTestDb();
  await pg.close();
  rmSync(process.env.DEPLO_DATA_DIR!, { recursive: true, force: true });
});

beforeEach(() => resetRunnerFixture(db, pg));

const workloadStates = async (id: string) =>
  (await moveStatus(id))?.workloads.map((w) => [w.id, w.state]);

test("a move copies, deploys every workload here with its data, databases first, and finishes", async () => {
  const id = await startedMove();

  const status = await moveStatus(id);
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.deepEqual(
    status?.steps.map((s) => s.state),
    ["done", "done", "done"],
  );
  assert.equal(status?.rowsCopied, 12);
  assert.deepEqual(
    status?.workloads.map((w) => [w.kind, w.id, w.state, w.error]),
    [
      ["database", "db_main", "done", ""],
      ["app", "prj_site", "done", ""],
      ["app", "prj_web", "done", ""],
    ],
  );
  assert.deepEqual(
    restored.map((r) => [[...r.serverMap], r.peerUrl]),
    [[[["srv_web", "srv_self"]], OLD]],
  );

  assert.deepEqual(stepsCalled(old), [
    "hello",
    "hello",
    "hello",
    "dump",
    "workload:db_main",
    "pause:db_main",
    "volume:db_main",
    "volume:db_main",
    "resume:db_main",
    "workload:prj_site",
    "upload:prj_site",
    "workload:prj_web",
    "image:prj_web",
    "pause:prj_web",
    "volume:prj_web",
    "volume:prj_web",
    "files:prj_web",
    "files:prj_web",
    "hostpath:prj_web",
    "hostpath:prj_web",
    "resume:prj_web",
    "finish",
  ]);
  for (const call of old.calls) {
    assert.equal(call.headers.get("authorization"), `Bearer ${MOVE_CODE}`);
    assert.equal(call.headers.get("x-deplo-move-peer"), instanceFingerprint());
    assert.equal(call.headers.get("x-deplo-move-peer-url"), NEW);
  }
  assert.deepEqual([...old.paused], [], "everything paused there was resumed");

  assert.deepEqual(agents.calls, [
    "reroute:srv_self:db-main",
    "stop:srv_self:db-main",
    `volume:srv_self:${DB_VOLUME}`,
    "start:srv_self:db-main",
    "stop:srv_self:site",
    `image:srv_self:${WEB_IMAGE}`,
    "stop:srv_self:web",
    "volume:srv_self:deplo-web_data",
    "files:srv_self:web",
    "hostpath:srv_self:/srv/web-uploads",
    "start:srv_self:web",
  ]);
  for (const [key, bytes] of [
    [`volume:srv_self:${DB_VOLUME}`, DATA[`volume:${DB_VOLUME}`]],
    [`image:srv_self:${WEB_IMAGE}`, DATA[`image:${WEB_IMAGE}`]],
    ["hostpath:srv_self:/srv/web-uploads", DATA["hostpath:/srv/web-uploads"]],
  ] as const)
    assert.deepEqual(agents.received.get(key), bytes, key);

  // Copied even where its team is suspended there (decision 2026-12-25): it lands stopped.
  assert.deepEqual(deploys, [
    {
      appId: "prj_site",
      rollbackOf: null,
      image: null,
      pastSuspension: true,
    },
    {
      appId: "prj_web",
      rollbackOf: "dpl_web1",
      image: WEB_IMAGE,
      pastSuspension: true,
    },
  ]);
  const [site] = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_site"));
  assert.equal(site.status, "idle", "it was stopped there, so it is here");
  assert.match(site.uploadPath ?? "", /prj_site\/upl_abc\/archive\.tar\.gz$/);
  assert.equal(readFileSync(site.uploadPath!, "utf8"), "archive-bytes");
  const [main] = await db.select().from(databasesTable);
  assert.equal(main.status, "running");
  const [inflight] = await db
    .select()
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, "dpl_inflight"));
  assert.equal(
    inflight.status,
    "canceled",
    "the old Deplo's deploy stays there",
  );

  const notes = await db.select().from(activities);
  assert.deepEqual(
    notes
      .filter((a) => a.message.startsWith("Copied this Deplo"))
      .map((a) => [a.teamId, a.message])
      .sort(),
    [
      ["team_src1", `Copied this Deplo here from ${OLD}`],
      ["team_src2", `Copied this Deplo here from ${OLD}`],
    ],
  );
  assert.equal(afterMoves, 1);
  invalidateFrozen();
  assert.equal(await instanceFrozen(), null);
  assert.equal(await schedulesPaused(), true, "schedules wait for an admin");
  const banner = await runWithIdentity(
    { userId: "user_src", teamId: "team_src1" },
    () => moveBanner(),
  );
  assert.deepEqual(banner, {
    phase: null,
    peerUrl: "",
    progressPath: null,
    schedulesPaused: true,
    canResumeSchedules: true,
  });
});

test("a move left half-way resumes on boot from the first workload not copied", async () => {
  await seedIdentity(db, {
    teams: [{ id: "team_src1", slug: "src1" }],
    users: [{ id: "user_src", teamId: "team_src1", role: "owner" }],
  });
  await seedApp(db, {
    id: "prj_site",
    slug: "site",
    teamId: "team_src1",
    serverId: "srv_self",
  });
  await seedDeployment(db, { id: "dpl_site1", appId: "prj_site" });
  await pg.exec(
    "update apps set latest_deployment_id = 'dpl_site1' where id = 'prj_site'",
  );
  old.workloads.prj_site = workloadInfo({
    kind: "app",
    id: "prj_site",
    slug: "site",
  });
  await db.insert(deploMoves).values({
    id: "dmv_resume",
    side: "target",
    state: "deploying",
    codeEnc: encryptSecret(MOVE_CODE),
    peerUrl: OLD,
    peerInstance: "old-instance-fingerprint",
    startedBy: "Ada",
    rowsCopied: 6,
    schedulesPaused: true,
    createdAt: T0,
    updatedAt: T0,
  });
  await db.insert(deploMoveServers).values({
    moveId: "dmv_resume",
    serverId: "srv_web",
    targetServerId: "srv_self",
    name: "web",
    position: 0,
    updatedAt: T0,
  });
  await db.insert(deploMoveWorkloads).values([
    {
      moveId: "dmv_resume",
      kind: "database",
      workloadId: "db_main",
      name: "main",
      position: 0,
      state: "done",
      updatedAt: T0,
    },
    {
      moveId: "dmv_resume",
      kind: "app",
      workloadId: "prj_site",
      name: "site",
      position: 1,
      state: "copying",
      updatedAt: T0,
    },
  ]);

  await resumeDeploMoves();
  await __waitForMoveForTest();

  assert.equal((await moveStatus("dmv_resume"))?.state, "done");
  assert.deepEqual(stepsCalled(old), ["workload:prj_site", "finish"]);
  assert.deepEqual(await workloadStates("dmv_resume"), [
    ["db_main", "done"],
    ["prj_site", "done"],
  ]);
});

test("with the real copy engine, the old Deplo's rows land on the mapped server and this one's servers stay", async () => {
  await seedServerRow(db, {
    id: "srv_web",
    name: "web",
    ip: "198.51.100.10",
    host: "198.51.100.10",
  });
  await seedApp(db, {
    id: "prj_live",
    slug: "live",
    teamId: TEAM_A,
    serverId: "srv_web",
  });
  await pg.exec("delete from servers where id = 'srv_self'");
  const lines: string[] = [];
  for await (const line of dumpInstance()) lines.push(line);
  await pg.exec(`truncate table apps, deployments, activities cascade;
    delete from servers where id = 'srv_web';`);
  await seedServerRow(db, {
    id: "srv_self",
    name: "this-machine",
    ip: SELF_IP,
    host: SELF_IP,
  });

  old.dump = lines;
  old.workloads = {
    prj_live: workloadInfo({ kind: "app", id: "prj_live", running: false }),
  };
  __setRestorerForTest();
  const id = await startedMove();

  const status = await moveStatus(id);
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.ok((status?.rowsCopied ?? 0) > 0);
  assert.deepEqual(await workloadStates(id), [["prj_live", "done"]]);
  const [app] = await db.select().from(appsTable);
  assert.equal(app.serverId, "srv_self");
  assert.deepEqual(
    (await db.select({ id: serversTable.id }).from(serversTable)).map(
      (s) => s.id,
    ),
    ["srv_self"],
    "the old Deplo's servers never come across",
  );
  assert.deepEqual(deploys, [], "never deployed there, so not here either");
});

test("a migration the old Deplo was running is stopped in the copy, and nothing it held stays locked", async () => {
  const run = (id: string, status: string) => ({
    id,
    teamId: "team_src1",
    sourceUrl: "https://src.test",
    actor: "Ada",
    status,
    created: 0,
    skipped: 0,
    failed: 0,
    manual: 0,
    startedAt: T0,
    apiKeyEnc: status === "done" ? null : encryptSecret("api-key"),
  });
  setAfterRestore(async () => {
    await db
      .insert(migrationRuns)
      .values([
        run("mig_done", "done"),
        run("mig_queued", "queued"),
        run("mig_running", "running"),
      ]);
    await pg.exec(`update apps set migration_run_id = 'mig_running';
      update databases set migration_run_id = 'mig_running';`);
  });
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "done");

  const runs = await db.select().from(migrationRuns).orderBy(migrationRuns.id);
  assert.deepEqual(
    runs.map((r) => [r.id, r.status, r.error, r.apiKeyEnc === null]),
    [
      ["mig_done", "done", null, true],
      ["mig_queued", "stopped", MIGRATION_STOPPED_NOTE, true],
      ["mig_running", "stopped", MIGRATION_STOPPED_NOTE, true],
    ],
  );
  const held = [
    ...(await db.select().from(appsTable)),
    ...(await db.select().from(databasesTable)),
  ].filter((r) => r.migrationRunId !== null);
  assert.deepEqual(held, []);
});

test("a cron run the old Deplo had going is closed in the copy, never tried again here", async () => {
  setAfterRestore(async () => {
    await db.insert(cronJobs).values({
      id: "cron_1",
      teamId: "team_src1",
      targetKind: "app",
      appId: "prj_web",
      name: "nightly",
      schedule: "0 3 * * *",
      command: "./bill",
      createdAt: T0,
      updatedAt: T0,
    });
    const run = {
      jobId: "cron_1",
      teamId: "team_src1",
      status: "running",
      scheduledFor: T0,
      startedAt: T0,
      command: "./bill",
      timeoutSeconds: 60,
      maxAttempts: 3,
    };
    await db.insert(cronRuns).values([
      { ...run, id: "crun_going", dedupeKey: "a", agentJobId: "job_old" },
      { ...run, id: "crun_retry", dedupeKey: "b", nextAttemptAt: T0 },
      { ...run, id: "crun_done", dedupeKey: "c", status: "succeeded" },
    ]);
  });
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "done");
  const runs = await db.select().from(cronRuns).orderBy(cronRuns.id);
  assert.deepEqual(
    runs.map((r) => [r.id, r.status, r.agentJobId, r.nextAttemptAt]),
    [
      ["crun_done", "succeeded", null, null],
      ["crun_going", "lost", null, null],
      ["crun_retry", "lost", null, null],
    ],
  );
  assert.match(runs[1].error ?? "", /old Deplo/);
});

test("a published database is reached at its new server's address", async () => {
  setAfterRestore(async () => {
    await db
      .update(databasesTable)
      .set({
        exposedPublicly: true,
        exposedPort: 25432,
        connectionStringEnc: encryptSecret(
          "postgres://app:pw@198.51.100.10:25432/db-main",
        ),
      })
      .where(eq(databasesTable.id, "db_main"));
  });
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "done");
  const [main] = await db.select().from(databasesTable);
  assert.equal(
    decryptSecret(main.connectionStringEnc),
    `postgres://app:pw@${SELF_IP}:25432/db-main`,
  );
});

test("a teardown an earlier cancelled move queued never removes what this one deploys", async () => {
  const queued = (deployKey: string) => ({
    id: `tdn_${deployKey}`,
    serverId: "srv_self",
    deployKey,
    projectLabel: deployKey,
    label: deployKey,
    teamId: null,
    attempts: 1,
    lastError: "",
    nextAttemptAt: T0,
    createdAt: T0,
  });
  // After the copy lands: the stub copy empties every table that names a team.
  setAfterRestore(async () => {
    await db
      .insert(pendingTeardowns)
      .values([queued("db-main"), queued("web"), queued("other")]);
  });
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "done");
  assert.deepEqual(
    (await db.select().from(pendingTeardowns)).map((t) => t.deployKey),
    ["other"],
  );
});

test("an installed extension's files come across with its row", async () => {
  setAfterRestore(async () => {
    await pg.exec(`insert into extension_installations
      (id, slug, version, manifest, installed_at)
      values ('ext_up', 'uptime', '1.0.0', '{}', now()),
        ('ext_gone', 'gone', '1.0.0', '{}', now());
      update extension_installations set status = 'removed', removed_at = now()
        where id = 'ext_gone';`);
  });
  old.data["extension:ext_up"] = packDepx();
  const id = await startedMove();

  assert.equal((await moveStatus(id))?.state, "done");
  const dir = join(process.env.DEPLO_DATA_DIR!, "extensions", "ext_up");
  assert.equal(
    JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).slug,
    "uptime",
  );
  assert.ok(readFileSync(join(dir, "package.depx")).length > 0);
  assert.deepEqual(
    stepsCalled(old).filter((s) => s.startsWith("extension")),
    ["extension:ext_up"],
    "a removed extension is not asked for",
  );
});

test("files an earlier move left of another version are copied again", async () => {
  setAfterRestore(async () => {
    await pg.exec(`insert into extension_installations
      (id, slug, version, manifest, installed_at)
      values ('ext_again', 'uptime', '1.0.0', '{}', now());`);
  });
  await restoreInstallationFiles("ext_again", packDepx({ version: "0.9.0" }));
  old.data["extension:ext_again"] = packDepx();
  const id = await startedMove();

  assert.equal((await moveStatus(id))?.state, "done");
  const dir = join(process.env.DEPLO_DATA_DIR!, "extensions", "ext_again");
  assert.equal(
    JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).version,
    "1.0.0",
  );
});

const HOSTING = { slug: "hosting", name: "Hosting", profile: "hosting" };
const hostingFiles = () =>
  join(process.env.DEPLO_DATA_DIR!, "extensions", "ext_host");

/** Two hosting Deplos: the old one's signed extension lands here as a row, with no files yet. */
async function hostingMove<T>(
  fn: (key: KeyObject) => Promise<T>,
  signedBy = "production",
): Promise<T> {
  const PROFILE = Symbol.for("deplo.instance-profile");
  const slot = globalThis as Record<symbol, unknown>;
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  __setSigningForTest({
    productionKey: publicKey.export({ type: "spki", format: "pem" }) as string,
    devBuild: false,
  });
  slot[PROFILE] = "hosting";
  old.hello.profile = "hosting";
  // A hosting Deplo's staff need a second factor.
  await pg.exec("update users set two_factor_enabled = true");
  setAfterRestore(async () => {
    await pg.query(
      `insert into extension_installations
        (id, slug, version, manifest, verified, origin, signed_by, installed_at, updated_at)
        values ('ext_host', 'hosting', '1.0.0', $1, true, 'profile', $2, now(), now())`,
      [JSON.stringify({ ...UPTIME, ...HOSTING }), signedBy],
    );
    await pg.exec(`insert into instance_settings
      (id, experimental_features_enabled, profile, updated_at)
      values ('default', true, 'hosting', now())
      on conflict (id) do update set experimental_features_enabled = true, profile = 'hosting'`);
  });
  try {
    return await fn(privateKey);
  } finally {
    __setSigningForTest();
    delete slot[PROFILE];
    rmSync(hostingFiles(), { recursive: true, force: true });
  }
}

test("a Deplo that started paused sets up its hosting extension once the copy lands", async () => {
  const github = fakeReleases();
  try {
    await hostingMove(async (key) => {
      old.data["extension:ext_host"] = Buffer.from(signedDepx(key, HOSTING));
      github.publish(
        "1.1.0",
        signedDepx(key, { ...HOSTING, version: "1.1.0" }),
        {},
      );
      __setAfterMoveForTest();
      const id = await startedMove();
      assert.equal((await moveStatus(id))?.state, "done");
      const { rows } = await pg.query<{ version: string }>(
        "select version from extension_installations where id = 'ext_host'",
      );
      assert.equal(rows[0].version, "1.1.0");
      assert.ok(existsSync(join(hostingFiles(), "package.depx")));
      // The old one's was of a test build, which this release does not trust.
    }, "development");
  } finally {
    github.restore();
  }
});

test("the profile's extension crosses a move only with its signature", async () => {
  await hostingMove(async (key) => {
    old.data["extension:ext_host"] = Buffer.from(signedDepx(key, HOSTING));
    const id = await startedMove();
    assert.equal((await moveStatus(id))?.state, "done");
    assert.ok(existsSync(join(hostingFiles(), "package.depx")));
  });
});

for (const [why, zip] of [
  ["no signature", () => packDepx(HOSTING)],
  [
    "another key's signature",
    () =>
      Buffer.from(
        signedDepx(generateKeyPairSync("ed25519").privateKey, HOSTING),
      ),
  ],
] as const)
  test(`the profile's extension does not cross a move with ${why}`, async () => {
    await hostingMove(async () => {
      old.data["extension:ext_host"] = zip();
      const id = await startedMove();
      const status = await moveStatus(id);
      assert.equal(status?.state, "failed");
      assert.match(
        status?.error ?? "",
        /extension package did not come across/,
      );
      assert.ok(!existsSync(hostingFiles()));
    });
  });
