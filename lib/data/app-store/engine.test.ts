import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { and, asc, eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { decryptSecret, encryptSecret } from "../../crypto";
import {
  activities as activity,
  activityParams,
} from "../../db/schema/control-plane/activity";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { appMounts, apps } from "../../db/schema/control-plane/apps";
import { backupRuns } from "../../db/schema/control-plane/backups";
import { deployments } from "../../db/schema/control-plane/deployments";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { suspensionRunning } from "../../db/schema/control-plane/identity";
import { __resetQueueForTest } from "../../deploy/deploy-queue";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { __settleAlertsForTest } from "../../notify/dispatch";
import type { StoreStep } from "../../templates/releases";
import type {
  fakeCatalog,
  TestRelease,
} from "../../templates/release-test-helpers";
import { seedDeployment } from "../app-graph-test-helpers";
import { deleteApp } from "../apps/delete";
import { seedDestination } from "../backup-test-helpers";
import { executeBackup } from "../backups/execute-backup";
import { restoreBackup } from "../backups/restore";
import { reconcileInterruptedRestores } from "../backups/orphan-sweep";
import { TEAM_A, USER_1 } from "../identity-test-helpers";
import { saveNotificationChannel } from "../notifications";
import { holdKeyedLock } from "../keyed-mutex";
import { stopRows } from "../team-lifecycle/running";
import { installOf } from "./app-store-test-helpers";
import {
  asOwner,
  compose,
  config,
  forever,
  hurry,
  NEW,
  seedNotes,
  unreachable,
  until,
  type Box,
} from "./box-test-helpers";
import { recoverStoreUpdates, startGoBack, startUpdate } from "./engine";
import { heldUpdates } from "./hold";
import { getStoreApp } from "./read";

let db: TestDb;
let pg: PGlite;
let catalog: ReturnType<typeof fakeCatalog>;
let box: Box;
let appId: string;

const step = (command: string): StoreStep => ({
  service: "web",
  command,
  timeoutSeconds: 30,
});
const second = (over: Partial<TestRelease> = {}) =>
  catalog.put(2, {
    compose: compose("2", "      QUEUE: ${QUEUE_KEY}\n"),
    config: config("light", NEW),
    ...over,
  });

before(async () => {
  hurry();
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __setAgentConnectorForTest();
  __resetQueueForTest();
  __resetTestDb();
  await pg.close();
});

const by = (automatic = false) => ({
  automatic,
  actor: "Ada",
  userId: USER_1,
});
const update = async (automatic = false) =>
  (await startUpdate(appId, by(automatic))).done;
const row = async () =>
  (await db.select().from(apps).where(eq(apps.id, appId)))[0]!;
const updates = () =>
  db
    .select()
    .from(appStoreUpdates)
    .where(eq(appStoreUpdates.appId, appId))
    .orderBy(asc(appStoreUpdates.startedAt), asc(appStoreUpdates.toRelease));
const last = async () => (await updates()).at(-1)!;
const envOf = async () =>
  Object.fromEntries(
    (await db.select().from(envVars).where(eq(envVars.appId, appId))).map(
      (v) => [v.key, decryptSecret(v.valueEnc)],
    ),
  );
const conf = async () =>
  (await db.select().from(appMounts).where(eq(appMounts.appId, appId)))[0]!
    .content;
const said = async () =>
  (
    await db
      .select({ message: activity.message })
      .from(activity)
      .where(and(eq(activity.appId, appId), eq(activity.type, "app")))
  ).map((a) => a.message);

beforeEach(async () => {
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
  ({ catalog, box, appId } = await seedNotes(db, pg));
});

/** Everything the App had before the update, and the App running on it. */
async function assertAsBefore(
  env: Record<string, string>,
  running = true,
): Promise<void> {
  const app = await row();
  assert.equal(app.compose, compose("1"));
  assert.equal(app.status, running ? "active" : "idle");
  assert.deepEqual(await envOf(), env);
  assert.match(await conf(), /theme=dark/);
  assert.equal(box.version(), "1");
  assert.equal(box.data, "mine");
  assert.equal(box.running, running);
  const install = await installOf(db, appId);
  assert.equal(install.release, 1);
  assert.equal(install.version, "1.0.0");
}

test("an update copies the stopped App, installs the release and keeps the way back", async () => {
  second();
  const was = await envOf();
  await update();
  const u = await last();
  assert.equal(u.error, null);
  assert.equal(u.status, "done");
  assert.equal(u.phase, null);
  assert.equal(box.version(), "2");
  assert.equal(box.data, "mine+v2");
  assert.ok(box.calls.indexOf("stop") < box.calls.indexOf("backup"));
  assert.ok(box.calls.indexOf("backup") < box.calls.indexOf("deploy"));
  assert.deepEqual([...box.copies.keys()], [`store-updates/${appId}/${u.id}`]);
  assert.equal([...box.copies.values()][0]!.data, "mine");

  const install = await installOf(db, appId);
  assert.equal(install.release, 2);
  assert.equal(install.version, "2.0.0");
  assert.equal(install.heldRelease, null);
  const env = await envOf();
  assert.equal(env.DB_PASSWORD, was.DB_PASSWORD);
  assert.equal(env.DB_COPY, was.DB_PASSWORD);
  assert.equal(env.QUEUE_KEY!.length, 16);
  assert.match(await conf(), /theme=light/);
  assert.equal((await row()).status, "active");
  assert.deepEqual((await said()).slice(-1), ["Updated Notes to 2.0.0"]);
  const store = await asOwner(() => getStoreApp(appId));
  assert.equal(store!.next, null);
  assert.equal(store!.last!.canGoBack, true);
});

test("a variable and a file its owner changed survive an update", async () => {
  second();
  await db
    .update(envVars)
    .set({ valueEnc: encryptSecret("debug") })
    .where(and(eq(envVars.appId, appId), eq(envVars.key, "LEVEL")));
  await db.insert(envVars).values({
    ...(await db.select().from(envVars).limit(1))[0]!,
    id: "env_own",
    key: "QUEUE_KEY",
    valueEnc: encryptSecret("my own"),
  });
  await db
    .update(appMounts)
    .set({ content: "theme=pink\n" })
    .where(eq(appMounts.appId, appId));
  await update();
  assert.equal((await last()).status, "done");
  const env = await envOf();
  assert.equal(env.LEVEL, "debug");
  assert.equal(env.QUEUE_KEY, "my own");
  assert.equal(await conf(), "theme=pink\n");

  await asOwner(async () => (await startGoBack(appId, "Ada")).done);
  assert.equal((await envOf()).QUEUE_KEY, "my own");
  assert.equal((await envOf()).DB_COPY, undefined);
  assert.equal(await conf(), "theme=pink\n");
});

const steps = { before: [step("prepare")], after: [step("finish 'it'")] };

test("a release's steps run in the old version, then in the new one", async () => {
  second(steps);
  await update();
  assert.equal((await last()).status, "done");
  assert.deepEqual(box.jobs, [
    "1: exec sh -lc 'prepare'",
    `2: exec sh -lc 'finish '\\''it'\\'''`,
  ]);
});

const boom = () => {
  throw new Error("boom");
};
const onSecond = (fn: () => unknown) => () => {
  if (box.version() === "2") return fn();
};

const failures: [string, string, () => void, RegExp][] = [
  ["the stop", "copying", () => (box.at.stop = boom), /boom/],
  ["the copy", "copying", () => (box.at.backup = boom), /copy.*boom/],
  ["the start before its steps", "before", () => (box.at.start = boom), /boom/],
  [
    "a step before",
    "before",
    () => (box.exitCode = 1),
    /step.*relation missing/,
  ],
  ["the deploy", "deploying", () => (box.at.deploy = boom), /deploy.*2\.0\.0/],
  [
    "a step after",
    "after",
    () => (box.at.job = onSecond(() => (box.exitCode = 1))),
    /step.*relation missing/,
  ],
  [
    "the health check",
    "checking",
    () => (box.at.list = onSecond(() => (box.health = "starting"))),
    /web did not start/,
  ],
];
const heal = () => {
  box.at = {};
  box.exitCode = 0;
  box.health = "healthy";
};

for (const [what, phase, breakIt, why] of failures)
  test(`${what} fails: the old version runs again on the old data`, async () => {
    second(steps);
    const env = await envOf();
    breakIt();
    const { done } = await startUpdate(appId, by());
    // What broke the new version does not break the old one.
    const reached = async () => {
      const u = await last();
      return u.status !== "running" || u.phase === "restoring";
    };
    if (phase === "copying" || what.startsWith("the start"))
      await until(() =>
        box.calls.includes(phase === "copying" ? "stop" : "start"),
      );
    else await until(reached);
    heal();
    await done;
    const u = await last();
    assert.equal(u.status, "failed");
    assert.equal(u.phase, null);
    assert.match(u.error!, phase === "copying" ? /boom/ : why);
    assert.doesNotMatch(u.error!, /earlier version/);
    await assertAsBefore(env);
    assert.equal((await installOf(db, appId)).heldRelease, 2);
    assert.equal(box.copies.size, phase === "copying" ? 0 : 1);
    assert.equal(box.calls.includes("restore"), phase !== "copying");
    // Neither tonight nor any other night.
    await assert.rejects(update(true), { key: "apps.store.upToDate" });
  });

test("an App that answered before has to answer after", async () => {
  second();
  const env = await envOf();
  box.at.probe = () => (box.status = box.version() === "2" ? 502 : 200);
  await update();
  assert.match((await last()).error!, /answered before/);
  const [said] = await db
    .select({ value: activityParams.value })
    .from(activityParams)
    .where(and(eq(activityParams.name, "error"), eq(activityParams.kind, "e")));
  assert.equal(said.value, "apps.store.noAnswer");
  await assertAsBefore(env);

  box.calls = [];
  box.at.probe = () => (box.status = 502);
  await update();
  assert.equal((await last()).status, "done");
});

test("no room for the copy: the App is never touched, and the release is not held", async () => {
  second();
  box.freeBytes = 100;
  const env = await envOf();
  await update();
  const u = await last();
  assert.equal(u.status, "failed");
  assert.match(u.error!, /too little/);
  assert.equal(box.calls.includes("stop"), false);
  await assertAsBefore(env);
  assert.equal((await installOf(db, appId)).heldRelease, null);
});

test("data without a single file is copied as its files and stack", async () => {
  second();
  box.holdsFiles = false;
  await update();
  assert.equal((await last()).status, "done");
  assert.equal(box.copies.size, 1);
});

test("a server that drops for a moment fails nothing", async () => {
  second();
  let drops = 3;
  box.at.list = onSecond(() => {
    if (drops-- > 0) throw unreachable();
  });
  await update();
  assert.equal((await last()).status, "done");
});

/** Deplo goes away: nothing of it answers any more, and its last sign of life gets old. */
async function die(): Promise<void> {
  __resetQueueForTest();
  heldUpdates.clear();
  (globalThis as unknown as Record<symbol, Map<string, unknown>>)[
    Symbol.for("deplo.data.keyed-mutex")
  ]!.clear();
  box.install("notes");
  await db
    .update(appStoreUpdates)
    .set({ heartbeatAt: "2026-01-01T00:00:00.000Z" })
    .where(eq(appStoreUpdates.status, "running"));
}
const recover = async () => {
  const found = await recoverStoreUpdates();
  await Promise.all(found.map((s) => s.done));
  return found.length;
};

const deaths: [string, string, () => void][] = [
  ["stopping it", "copying", () => (box.at.stop = forever)],
  ["copying", "copying", () => (box.at.backup = forever)],
  ["a step before", "before", () => (box.at.job = forever)],
  ["the deploy", "deploying", () => (box.at.deploy = forever)],
  [
    "a step after",
    "after",
    () => (box.at.job = onSecond(forever) as () => unknown),
  ],
  [
    "the checks",
    "checking",
    () => {
      box.at.list = async () => {
        if ((await last())?.phase === "checking") await forever();
      };
    },
  ],
  [
    "putting back",
    "restoring",
    () => {
      box.at.deploy = boom;
      box.at.restore = forever;
    },
  ],
];

for (const [what, phase, hang] of deaths)
  test(`Deplo goes away during ${what}: the old version runs again on the old data`, async () => {
    second(steps);
    const env = await envOf();
    hang();
    void startUpdate(appId, by());
    const op = { copying: ["stop", "backup"], restoring: ["restore"] }[phase];
    await until(async () => (await last())?.phase === phase);
    await until(() =>
      op ? op.some((o) => box.at[o as "stop"] && box.calls.includes(o)) : true,
    );
    if (phase === "deploying") await until(() => box.calls.includes("deploy"));
    if (phase === "before") await until(() => box.calls.includes("job"));
    heal();
    // Alive a moment ago: nobody takes it over yet.
    heldUpdates.clear();
    assert.equal(await recover(), 0);
    await die();
    // A restart puts no half-made copy on show as a failed restore.
    assert.equal(await reconcileInterruptedRestores(), 0);
    assert.equal(await recover(), 1);
    const u = await last();
    assert.equal(u.status, "failed");
    assert.match(u.error!, phase === "restoring" ? /deploy/ : /restarted/);
    await assertAsBefore(env);
    // Its data was only ever read while it was copied: another night may try again.
    assert.equal(
      (await installOf(db, appId)).heldRelease,
      phase === "copying" ? null : 2,
    );
    assert.equal(await recover(), 0);
  });

test("a Deplo on its way out leaves the update to its next start", async () => {
  second();
  const env = await envOf();
  const stopping = Symbol.for("deplo.scheduler.lease.stopping");
  const g = globalThis as unknown as Record<symbol, boolean>;
  box.at.backup = () => {
    g[stopping] = true;
    boom();
  };
  await update();
  g[stopping] = false;
  assert.equal((await last()).status, "running");
  assert.equal(box.calls.includes("start"), false);
  box.at = {};
  await die();
  assert.equal(await recover(), 1);
  await assertAsBefore(env);
});

test("a runner that wakes up after another took over touches nothing", async () => {
  second();
  const env = await envOf();
  let wake!: () => void;
  box.at.backup = () => new Promise<void>((r) => (wake = r));
  const { done } = await startUpdate(appId, by());
  await until(() => box.calls.includes("backup"));
  box.at = {};
  await die();
  assert.equal(await recover(), 1);
  const calls = box.calls.length;
  box.running = false;
  wake();
  await done;
  box.running = true;
  assert.equal(box.calls.slice(calls).includes("deploy"), false);
  await assertAsBefore(env);
  assert.equal((await updates()).length, 1);
});

test("a restore that fails keeps its copy, and Go back tries again", async () => {
  second();
  const env = await envOf();
  box.at.deploy = boom;
  box.at.restore = boom;
  await update();
  const u = await last();
  assert.equal(u.status, "failed");
  assert.equal(u.phase, "restoring");
  assert.match(u.error!, /copy is safe/);
  assert.equal(box.copies.size, 1);
  assert.equal((await row()).status, "error");
  assert.equal(box.running, false, "nothing it writes now would be kept");
  await assert.rejects(update(), { key: "apps.store.goBackFirst" });
  assert.equal(
    (await asOwner(() => getStoreApp(appId)))!.last!.canGoBack,
    true,
  );

  box.at = {};
  await (
    await startGoBack(appId, "Ada")
  ).done;
  const again = await last();
  assert.equal(again.id, u.id);
  assert.equal(again.status, "undone");
  assert.equal(again.error, null);
  await assertAsBefore(env);
});

test("a server away for too long keeps the copy too", async () => {
  second();
  box.at.deploy = boom;
  box.at.restore = () => {
    throw unreachable();
  };
  await update();
  assert.equal((await last()).phase, "restoring");
  assert.equal(box.copies.size, 1);
  assert.ok(box.calls.filter((c) => c === "restore").length > 1);
});

test("Go back brings the version and the data of before, and the release stays away", async () => {
  second();
  const env = await envOf();
  await update();
  box.data += "+written since";
  const { done } = await startGoBack(appId, "Ada");
  const store = await asOwner(() => getStoreApp(appId));
  assert.equal(store!.last!.status, "running");
  assert.equal(store!.last!.finishedAt, null);
  await done;
  await assertAsBefore(env);
  assert.equal((await last()).status, "undone");
  assert.equal((await installOf(db, appId)).heldRelease, 2);
  assert.deepEqual(box.volumesRestored, ["deplo-notes_data"]);
  assert.match((await said()).at(-1)!, /went back to 1\.0\.0/);
  await assert.rejects(startGoBack(appId, "Ada"), {
    key: "apps.store.nothingToGoBack",
  });
  await assert.rejects(update(true), { key: "apps.store.upToDate" });

  // A newer one is installed by itself, over the one that was taken back.
  catalog.put(3, { compose: compose("3"), config: config("dark") });
  await update(true);
  assert.equal((await installOf(db, appId)).release, 3);
  assert.equal((await installOf(db, appId)).heldRelease, null);
});

test("Deplo goes away while going back: it is finished as one", async () => {
  second();
  const env = await envOf();
  await update();
  box.at.restore = forever;
  void startGoBack(appId, "Ada");
  await until(() => box.calls.includes("restore"));
  box.at = {};
  await die();
  assert.equal(await recover(), 1);
  assert.equal((await last()).status, "undone");
  assert.equal((await last()).error, null);
  await assertAsBefore(env);
});

test("an App that was stopped ends stopped, updated or not", async () => {
  second();
  const env = await envOf();
  box.running = false;
  await db.update(apps).set({ status: "idle" }).where(eq(apps.id, appId));
  box.at.deploy = boom;
  await update();
  await assertAsBefore(env, false);

  box.at = {};
  await update();
  assert.equal((await last()).status, "done");
  assert.equal(box.version(), "2");
  assert.equal(box.running, false);
  assert.equal((await row()).status, "idle");

  await (
    await startGoBack(appId, "Ada")
  ).done;
  await assertAsBefore(env, false);
});

test("two updates of one App never run together", async () => {
  second();
  const both = await Promise.allSettled([
    startUpdate(appId, by()),
    startUpdate(appId, by()),
  ]);
  const started = both.filter((r) => r.status === "fulfilled");
  assert.equal(started.length, 1);
  const refused = both.find((r) => r.status === "rejected")!;
  assert.equal(refused.reason.key, "apps.store.updating");
  await assert.rejects(startUpdate(appId, by()), (e: { key: string }) =>
    ["apps.store.updating", "apps.store.busy"].includes(e.key),
  );
  await started[0]!.value.done;
  assert.equal((await updates()).length, 1);
});

test("an update goes one release at a time, and one that asks waits for its owner", async () => {
  second({ after: [step("two")] });
  const plain = (n: number, over: Partial<TestRelease> = {}) =>
    catalog.put(n, {
      compose: compose(String(n)),
      config: config("light", NEW),
      ...over,
    });
  plain(3);
  plain(4);
  plain(5, { auto: false });
  plain(6);
  const hops = async () =>
    (await updates()).map((u) => `${u.fromRelease}>${u.toRelease}`);
  await update();
  assert.deepEqual(await hops(), ["1>2", "2>3", "3>4"]);
  assert.deepEqual(box.jobs, ["2: exec sh -lc 'two'"]);
  await assert.rejects(update(true), { key: "apps.store.upToDate" });

  await update();
  assert.deepEqual((await hops()).slice(3), ["4>5", "5>6"]);
  assert.equal(box.version(), "6");
  // Only the last one can be taken back, so only its copy is kept.
  assert.equal(box.copies.size, 1);
});

test("an App something else works on is refused, and nothing is touched", async () => {
  second();
  const busy = () =>
    assert.rejects(startUpdate(appId, by()), { key: "apps.store.busy" });
  await seedDeployment(db, { id: "dpl_busy", appId, status: "building" });
  await busy();
  await db.delete(deployments).where(eq(deployments.id, "dpl_busy"));
  const release = await holdKeyedLock(`restore:${appId}`);
  await busy();
  release();
  await db.update(apps).set({ status: "stopping" }).where(eq(apps.id, appId));
  await busy();
  assert.equal((await updates()).length, 0);
  assert.equal(box.calls.includes("stop"), false);
});

test("a release that cannot be proven is refused before anything is touched", async () => {
  second();
  catalog.files.set(
    "/releases/notes/default/2/docker-compose.yml",
    compose("evil"),
  );
  await assert.rejects(update(), { key: "apps.store.untrusted" });
  catalog.put(
    2,
    { compose: compose("2"), config: config("dark") },
    catalog.stranger().privateKey,
  );
  await assert.rejects(update(), { key: "apps.store.untrusted" });
  assert.equal((await updates()).length, 0);
  assert.deepEqual(box.calls, []);
});

test("a suspension that lands during an update waits for it, then stops the App", async () => {
  second();
  box.at.deploy = async () => {
    await db.insert(suspensionRunning).values({
      kind: "app",
      id: appId,
      teamId: TEAM_A,
      stopError: "to stop",
    });
    const stops = box.calls.filter((c) => c === "stop").length;
    // As its own request does it, outside the update.
    await new Promise<void>((resolve, reject) => {
      queue.push(async () => {
        await stopRows([{ kind: "app", id: appId }]).then(
          () => resolve(),
          reject,
        );
      });
    });
    assert.equal(box.calls.filter((c) => c === "stop").length, stops);
  };
  const queue: (() => Promise<void>)[] = [];
  const { done } = await startUpdate(appId, by());
  await until(() => queue.length > 0);
  await queue[0]!();
  await done;
  assert.equal((await last()).status, "done");
  assert.equal((await db.select().from(suspensionRunning)).length, 1);
});

test("a backup knows its release, and restoring it brings that release back", async () => {
  second();
  await seedDestination(db, { id: "dst", kind: "s3" });
  const env = await envOf();
  const backup = () =>
    asOwner(() =>
      executeBackup(TEAM_A, "Ada", {
        backupId: null,
        kind: "app",
        databaseId: null,
        appId,
        destinationId: "dst",
        retentionCount: 5,
      }),
    );
  const old = await backup();
  await update();
  const fresh = await backup();
  const releases = await db
    .select({ id: backupRuns.id, release: backupRuns.storeRelease })
    .from(backupRuns);
  assert.deepEqual(Object.fromEntries(releases.map((r) => [r.id, r.release])), {
    [old.id]: 1,
    [fresh.id]: 2,
  });

  // A restore that fails changes nothing of the App.
  box.at.restore = boom;
  await assert.rejects(asOwner(() => restoreBackup(old.id)));
  assert.equal((await installOf(db, appId)).release, 2);
  assert.match((await row()).compose!, /notes:2/);
  // Nor does one whose release nobody can read.
  box.at = { restore: () => assert.fail("the data was touched") };
  process.env.DEPLO_TEMPLATES_PUBLIC_KEY = catalog.stranger().pem;
  catalog.state.down = true;
  await assert.rejects(
    asOwner(() => restoreBackup(old.id)),
    { key: "apps.store.catalogSilent" },
  );
  process.env.DEPLO_TEMPLATES_PUBLIC_KEY = catalog.keys.pem;
  catalog.state.down = false;
  box.at = {};

  await asOwner(() => restoreBackup(old.id));
  const install = await installOf(db, appId);
  assert.equal(install.release, 1);
  assert.equal(install.version, "1.0.0");
  assert.equal((await row()).compose, compose("1"));
  assert.match(await conf(), /theme=dark/);
  assert.equal((await envOf()).DB_PASSWORD, env.DB_PASSWORD);
  assert.equal(box.version(), "1");
  assert.equal(box.data, "mine");
  // Its update comes again, every step of it.
  await update();
  assert.equal((await installOf(db, appId)).release, 2);
  assert.equal(box.data, "mine+v2");
});

test("the team hears of an update it did not ask for, and of any that failed", async () => {
  await asOwner(() =>
    saveNotificationChannel(null, { kind: "webhook", url: "https://ops/hook" }),
  );
  const alerts: { event: string; body: string }[] = [];
  const store = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith("https://ops/")) return store(url, init);
    alerts.push(JSON.parse(String(init!.body)));
    return new Response("{}");
  }) as typeof fetch;
  const heard = async () => {
    await __settleAlertsForTest();
    return alerts
      .splice(0)
      .filter((a) => JSON.stringify(a).includes("store_app_"))
      .map((a) => JSON.stringify(a));
  };

  second();
  await update();
  assert.deepEqual(await heard(), []);
  const plain = (n: number) =>
    catalog.put(n, { compose: compose(String(n)), config: config("light") });
  plain(3);
  await update(true);
  const [updated, ...more] = await heard();
  assert.equal(more.length, 0);
  assert.match(updated!, /store_app_updated.*Notes was updated to 3\.0\.0/);

  plain(4);
  box.at.backup = boom;
  await update();
  const dataBack = async () =>
    (await asOwner(() => getStoreApp(appId)))!.last!.dataBack;
  // Its data was never put back, as it was never touched.
  assert.match((await heard())[0]!, /The app is still on 3\.0\.0/);
  assert.equal(await dataBack(), false);
  box.at = { deploy: boom };
  await update();
  const [failed] = await heard();
  assert.match(
    failed!,
    /store_app_update_failed.*The app is on 3\.0\.0 again, with its data/,
  );
  assert.equal(await dataBack(), true);

  box.at = { deploy: boom, restore: boom };
  await update();
  const [stuck] = await heard();
  assert.match(stuck!, /The update of Notes to 4\.0\.0 failed/);
  assert.match(stuck!, /Its copy is safe/);
  await (
    await startGoBack(appId, "Ada")
  ).done;
  assert.match((await heard())[0]!, /Notes could not go back to 3\.0\.0/);
  assert.match((await said()).at(-1)!, /could not go back to 3\.0\.0/);

  // The old version is back, with its data, and does not start.
  box.at = {
    list: () => {
      box.health = "unhealthy";
    },
  };
  await (
    await startGoBack(appId, "Ada")
  ).done;
  assert.equal((await last()).status, "undone");
  assert.match((await last()).error!, /earlier version did not start/);
});

test("a deleted App takes the copies of its updates with it", async () => {
  second();
  await update();
  assert.equal(box.copies.size, 1);
  await asOwner(() => deleteApp(appId));
  assert.equal(box.copies.size, 0);
});

test("an App no longer kept updated cannot be updated", async () => {
  second();
  await db.delete(appStoreInstalls).where(eq(appStoreInstalls.appId, appId));
  await assert.rejects(update(), { key: "apps.store.notManaged" });
});
