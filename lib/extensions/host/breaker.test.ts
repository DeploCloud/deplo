import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq, like, ne } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, type DbTx } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../../db/schema/control-plane/extensions";
import { switchInstallationVersion } from "../../data/extension-installations";
import { listExtensions, resumeExtension } from "../../data/extension-packages";
import { EXTENSION_SCHEDULER_LEASE, releaseLease } from "../../scheduler/lease";
import { runWithIdentity } from "../../auth/request-context";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import { saveNotificationChannel } from "../../data/notifications";
import { __settleAlertsForTest } from "../../notify/dispatch";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import { __setDnsLookupForTest } from "../../outbound-url";
import { BACKOFF_MS, isPaused, recordFailure } from "../breaker";
import { UPTIME, zipDepx } from "../depx-test-helpers";
import { __forgetLastFire, runExtensionSchedulerTick } from "../schedules";
import { reconcileHost, runWorker } from "../worker-run";
import {
  executeInHost,
  hostPid,
  isRunning,
  RUNS_WAITING,
  startHost,
  stopHost,
} from "./process";
import { asAdmin, install, probeDepx, seedInstance } from "./host-test-helpers";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx();

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  await releaseLease(EXTENSION_SCHEDULER_LEASE, "panel-a");
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  stopHost();
  await truncateAll(pg);
  await seedInstance(db);
  probe = await install(depx);
});

const quiet = () => {
  const off = mock.method(console, "error", () => {});
  return () => off.mock.restore();
};

const fn = (name: string, input: unknown = null) =>
  runWorker(probe, { group: "functions", name }, { trigger: "cron", input });

const installation = async () =>
  (
    await db
      .select()
      .from(extensionInstallations)
      .where(eq(extensionInstallations.id, probe))
  )[0];

const health = async () =>
  (await asAdmin(listExtensions)).find((e) => e.id === probe)!.worker!;

test("5 failures pause the worker; the card says so, and Activity has each one", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 4; i++) await fn("boom");
    assert.equal(isPaused(await installation()), false);
    assert.equal((await health()).state, "error");
    await fn("boom");
  } finally {
    restore();
  }
  const row = await installation();
  assert.equal(isPaused(row), true);
  assert.equal(row.pauses, 1);
  const wait = new Date(row.pausedUntil!).getTime() - Date.now();
  assert.ok(wait > 55_000 && wait <= 60_000, `paused for ${wait} ms`);

  const h = await health();
  assert.equal(h.state, "paused");
  assert.match(h.lastError!, /boom/);
  assert.equal(h.pausedUntil, row.pausedUntil);

  // Paused: the next run is skipped, not run and not counted.
  assert.deepEqual(await fn("counter"), {
    ok: false,
    failure: null,
    message: "The extension is paused after repeated errors. Try again later.",
    code: "UNAVAILABLE",
    pausedUntil: row.pausedUntil,
  });

  const events = await db
    .select({ key: activities.messageKey, teamId: activities.teamId })
    .from(activities)
    .where(like(activities.messageKey, "instance.extension%"));
  const keys = events.map((e) => e.key);
  assert.equal(keys.filter((k) => k === "instance.extensionFailed").length, 5);
  assert.equal(keys.filter((k) => k === "instance.extensionPaused").length, 1);
  assert.ok(events.every((e) => e.teamId === null));
});

test("runs already queued when the pause comes do not start, nor lift it", async () => {
  const restore = quiet();
  let outcomes;
  try {
    for (let i = 0; i < 4; i++) await fn("boom");
    outcomes = await Promise.all([fn("boom"), fn("counter"), fn("boom")]);
  } finally {
    restore();
  }
  const row = await installation();
  assert.equal(isPaused(row), true);
  assert.equal(row.pauses, 1);
  const paused = {
    ok: false,
    failure: null,
    message: "The extension is paused after repeated errors. Try again later.",
    code: "UNAVAILABLE",
    pausedUntil: row.pausedUntil,
  };
  assert.deepEqual(outcomes.slice(1), [paused, paused]);
  const runs = await db.select().from(extensionRuns);
  assert.equal(runs.filter((r) => r.failure).length, 5);
  assert.ok(runs.every((r) => r.trigger === "install" || r.finishedAt));
});

test("extensions take turns: a queue of one does not hold back another", async () => {
  const other = await install(probeDepx({ slug: "other", name: "Other" }));
  const order: string[] = [];
  const run = (id: string, name: string) =>
    runWorker(
      id,
      { group: "functions", name: "counter" },
      { trigger: "cron" },
    ).then((o) => order.push(o.ok ? name : JSON.stringify(o)));
  const mine = Array.from({ length: 6 }, () => run(probe, "probe"));
  while (!isRunning("probe")) await sleep(1);
  await Promise.all([...mine, run(other, "other")]);
  assert.ok(order.indexOf("other") < 4, order.join());
});

test("one extension has a hundred runs waiting at most, and another none the less", async () => {
  const restore = quiet();
  try {
    const outcomes = await Promise.all(
      Array.from({ length: RUNS_WAITING + 2 }, () => fn("counter")),
    );
    assert.deepEqual(
      outcomes.map((o) => (o.ok ? "ok" : o.code)),
      [...Array(RUNS_WAITING).fill("ok"), ...Array(2).fill("RATE_LIMITED")],
    );
  } finally {
    restore();
  }
  // Every one that ended made room.
  assert.equal((await fn("counter")).ok, true);
});

test("a pause alerts each team's channels once, however many runs fail together", async () => {
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    saveNotificationChannel(null, {
      kind: "slack",
      name: "Ops",
      enabled: true,
      url: "https://slack/hook",
      target: "",
      emailFrom: "",
      emailProvider: "smtp",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["extension_paused"],
    }),
  );
  __setDnsLookupForTest(async () => [{ address: "93.184.216.34" }]);
  const capture = captureFetch();
  const restore = quiet();
  try {
    for (let i = 0; i < 4; i++) await fn("boom");
    await __settleAlertsForTest();
    assert.equal(capture.calls.length, 0, "a failure alone is no alert");
    await Promise.all([fn("boom"), fn("boom"), fn("boom")]);
    await __settleAlertsForTest();
  } finally {
    restore();
    capture.restore();
  }
  assert.equal((await installation()).pauses, 1);
  assert.equal(capture.calls.length, 1);
  assert.match(JSON.stringify(capture.calls[0]!.body), /extension is paused/);
});

test("refusals are not failures: FORBIDDEN, RATE_LIMITED and the rest never pause", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 6; i++) {
      const o = await fn("refused");
      // The code travels with it, so a page learns which no it got.
      assert.deepEqual(
        [o.ok, !o.ok && o.failure, !o.ok && o.code],
        [false, null, "FORBIDDEN"],
      );
    }
    // A worker that lets RATE_LIMITED escape fails the run, but the breaker does not count it.
    await pg.query(
      `insert into rate_limits ("key", "count", "reset_at") values ($1, 600, now() + interval '1 minute')`,
      [`extension:${probe}`],
    );
    for (let i = 0; i < 6; i++) {
      const o = await runWorker(
        probe,
        { group: "schedules", name: "tick" },
        { trigger: "cron" },
      );
      assert.deepEqual(
        [o.ok, !o.ok && o.failure],
        [false, null],
        JSON.stringify(o),
      );
    }
  } finally {
    restore();
  }
  const row = await installation();
  assert.equal(isPaused(row), false);
  assert.equal(row.pauses, 0);
  const failed = await db
    .select({ failure: extensionRuns.failure })
    .from(extensionRuns)
    .where(eq(extensionRuns.installationId, probe));
  assert.ok(failed.every((r) => r.failure === null));
  assert.equal((await health()).state, "running");
});

test("each pause waits longer: 1m, 5m, 30m, 2h, then 6h", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 5; i++) await fn("boom");
  } finally {
    restore();
  }
  let now = new Date(
    new Date((await installation()).pausedUntil!).getTime() + 1,
  );
  const waits: number[] = [];
  for (let i = 0; i < 5; i++) {
    // Back from a pause, one failure is enough to pause again.
    const until = await recordFailure(probe, now);
    waits.push(new Date(until!).getTime() - now.getTime());
    now = new Date(new Date(until!).getTime() + 1);
  }
  assert.deepEqual(waits, [...BACKOFF_MS.slice(1), BACKOFF_MS[4]]);
  assert.equal((await installation()).pauses, 6);
});

test("an admin turns it back on at once, and the old failures stop counting", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 5; i++) await fn("boom");
    assert.equal((await health()).state, "paused");
    const back = await asAdmin(() => resumeExtension(probe));
    assert.equal(back.worker!.state, "error");
    assert.deepEqual(await fn("counter"), {
      ok: true,
      value: { runs: 1, leak: 1 },
    });
    assert.equal((await health()).state, "running");
    // Four failures after the resume are not five: the ones before it are forgiven.
    for (let i = 0; i < 4; i++) await fn("boom");
  } finally {
    restore();
  }
  assert.equal(isPaused(await installation()), false);
  const [resumed] = await db
    .select({ teamId: activities.teamId })
    .from(activities)
    .where(eq(activities.messageKey, "instance.extensionResumed"));
  assert.equal(resumed.teamId, null);
});

test("a failure still being counted when the version changes does not pause the new one", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 4; i++) await fn("boom");
  } finally {
    restore();
  }
  await db.insert(extensionRuns).values({
    id: "run_old",
    installationId: probe,
    trigger: "cron",
    mainAction: "boom",
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    failure: "exception",
  });
  const old = await installation();
  // It has read the row by the time the update commits.
  const counted = recordFailure(probe);
  await switchInstallationVersion(db as unknown as DbTx, old, {
    ...old,
    origin: "upload",
    signedBy: null,
  });
  assert.equal(await counted, null);
  assert.equal((await installation()).pauses, 0);
});

test("a success after a pause closes the breaker for good", async () => {
  const restore = quiet();
  try {
    for (let i = 0; i < 5; i++) await fn("boom");
  } finally {
    restore();
  }
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() - 1).toISOString() })
    .where(eq(extensionInstallations.id, probe));
  assert.equal((await fn("counter")).ok, true);
  assert.equal((await installation()).pauses, 0);
  // The five that paused it are paid for: one more is not a sixth.
  const again = quiet();
  try {
    await fn("boom");
  } finally {
    again();
  }
  assert.equal(isPaused(await installation()), false);
});

test("a cron schedule fires once a minute across panels, through the lease", async () => {
  const now = new Date("2026-12-19T10:00:30Z");
  const a = await runExtensionSchedulerTick(now, "panel-a");
  assert.equal(a.length, 1);
  assert.deepEqual(await a[0], { ok: true, value: 2 });
  // The same panel, the same minute: nothing.
  assert.deepEqual(await runExtensionSchedulerTick(now, "panel-a"), []);
  // Another panel, which never fired: the lease says no.
  __forgetLastFire();
  assert.deepEqual(await runExtensionSchedulerTick(now, "panel-b"), []);
  const runs = await db
    .select({ trigger: extensionRuns.trigger, teamId: extensionRuns.teamId })
    .from(extensionRuns)
    .where(
      and(
        eq(extensionRuns.installationId, probe),
        ne(extensionRuns.trigger, "install"),
      ),
    );
  assert.deepEqual(runs, [{ trigger: "cron", teamId: null }]);
  // The next minute, the lease holder fires again.
  assert.equal(
    (
      await runExtensionSchedulerTick(
        new Date("2026-12-19T10:01:05Z"),
        "panel-a",
      )
    ).length,
    1,
  );
});

test("a schedule whose last run has not ended is not queued again", async () => {
  // Ahead of it in the shared queue, and stuck until its time is up.
  const stuck = fn("loop");
  const at = (minute: number) =>
    runExtensionSchedulerTick(
      new Date(Date.UTC(2026, 11, 19, 12, minute)),
      "panel-a",
    );
  const quietly = quiet();
  try {
    const first = await at(0);
    assert.equal(first.length, 1);
    assert.deepEqual(await at(1), []);
    await Promise.all([stuck, ...first]);
  } finally {
    quietly();
  }
  const next = await at(2);
  assert.equal(next.length, 1);
  await Promise.all(next);
});

test("a panel that restarts inside the minute does not fire its schedules again", async () => {
  const now = new Date();
  const fired = await runExtensionSchedulerTick(now, "panel-a");
  assert.equal(fired.length, 1);
  await Promise.all(fired);
  await db.update(extensionRuns).set({ startedAt: now.toISOString() });
  // As stopExtensionScheduler leaves it, then a new process.
  await releaseLease(EXTENSION_SCHEDULER_LEASE, "panel-a");
  __forgetLastFire();
  assert.equal((await runExtensionSchedulerTick(now, "panel-b")).length, 0);
  await releaseLease(EXTENSION_SCHEDULER_LEASE, "panel-b");
});

test("the host runs only with experimental features on and a worker installed", async () => {
  assert.equal(await reconcileHost(), true);
  assert.ok(hostPid());

  await db
    .update(instanceSettings)
    .set({ experimentalFeaturesEnabled: false })
    .where(eq(instanceSettings.id, "default"));
  assert.equal(await reconcileHost(), false);
  assert.equal(hostPid(), null);
  assert.deepEqual(
    await runExtensionSchedulerTick(
      new Date("2026-12-19T11:00:00Z"),
      "panel-a",
    ),
    [],
  );
  assert.equal(hostPid(), null);

  await db
    .update(instanceSettings)
    .set({ experimentalFeaturesEnabled: true })
    .where(eq(instanceSettings.id, "default"));
  // The install's DDL run points at the installation.
  await db.delete(extensionDecisions);
  await db.delete(extensionRuns);
  await db.delete(extensionInstallations);
  // A UI-only extension: nothing for the host to run.
  const ui = {
    ...UPTIME,
    slug: "plain",
    worker: undefined,
    ui: { entry: "dist/ui.js" },
  };
  await install(
    zipDepx({ "manifest.json": JSON.stringify(ui), "dist/ui.js": "" }),
  );
  assert.equal(await reconcileHost(), false);
  assert.equal(hostPid(), null);
});

test("a host the system cannot start is tried again, and the run waiting for it runs", async () => {
  const node = process.execPath;
  const restore = quiet();
  try {
    // Node tells ENOENT with an event and throws ENOTDIR, as it does ENOMEM.
    for (const missing of ["/nonexistent/node", "/dev/null/node"]) {
      stopHost();
      process.execPath = missing;
      startHost();
      const run = fn("counter");
      // Past a retry that fails too.
      await sleep(1_200);
      process.execPath = node;
      assert.deepEqual(
        await Promise.race([run, sleep(8_000, "still waiting")]),
        { ok: true, value: { runs: 1, leak: 1 } },
        missing,
      );
    }
  } finally {
    process.execPath = node;
    restore();
  }
});

test("a host that dies while a run is asked for its turn does not lose or blame it", async () => {
  startHost();
  const first = hostPid()!;
  const outcome = await executeInHost({
    slug: "probe",
    group: "functions",
    name: "ok",
    input: null,
    timeoutMs: 5_000,
    memoryLimitMb: 8,
    onCall: async () => ({ ok: true, value: null }),
    turn: async () => {
      const source = "export const functions = { ok: () => 1 };";
      if (hostPid() !== first) return source;
      process.kill(first, "SIGKILL");
      while (hostPid() === first) await sleep(10);
      return source;
    },
    ended: async () => {},
  });
  assert.deepEqual(outcome, { ok: true, value: 1 });
});

test("a host that dies is started again, and the run it held fails as a crash", async () => {
  startHost();
  const first = hostPid()!;
  const restore = quiet();
  const log = mock.method(console, "log", () => {});
  let outcome;
  try {
    const hung = runWorker(
      probe,
      { group: "functions", name: "hang" },
      { trigger: "cron" },
    );
    while (!log.mock.calls.some((c) => /hanging/.test(String(c.arguments[0]))))
      await sleep(10);
    process.kill(first, "SIGKILL");
    outcome = await hung;
  } finally {
    log.mock.restore();
    restore();
  }
  assert.deepEqual(
    [outcome.ok, !outcome.ok && outcome.failure],
    [false, "crash"],
  );
  for (let i = 0; i < 40 && !hostPid(); i++) await sleep(100);
  assert.ok(hostPid());
  assert.notEqual(hostPid(), first);
  assert.deepEqual(await fn("counter"), {
    ok: true,
    value: { runs: 1, leak: 1 },
  });
});
