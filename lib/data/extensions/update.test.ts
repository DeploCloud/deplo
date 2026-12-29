import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { PGlite, QueryOptions } from "@electric-sql/pglite";
import { and, asc, eq, like, sql } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import {
  membershipCapabilities,
  memberships,
  teamRoleCapabilities,
  teamRoles,
} from "../../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../../db/schema/control-plane/extensions";
import { packDepx } from "../../extensions/depx-test-helpers";
import { asAdmin, seedInstance } from "../../extensions/host/host-test-helpers";
import { isRunning, stopHost } from "../../extensions/host/process";
import { runWorker } from "../../extensions/worker-run";
import { UserError } from "../../i18n/user-error";
import { dataDir } from "../../data-dir";
import { TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  installExtension,
  listExtensions,
  stageExtensionPackage,
  uninstallExtension,
  updateExtension,
  type StagedPackage,
} from "./packages";
import { ensureTeamRoles } from "../roles/builtin-roles";

const KEEP = "ext.upd.keep";
const GONE = "ext.upd.gone";
const FRESH = "ext.upd.fresh";

const perm = (name: string, member: boolean) => ({
  name,
  label: name,
  reach: "team",
  defaults: { owner: true, member, viewer: false },
});

const PROBES = {
  tables: {
    probes: {
      columns: {
        id: { type: "text" },
        score: { type: "real" },
      },
      primaryKey: ["id"],
    },
  },
};

const pkg = (
  version: string,
  over: Record<string, unknown> = {},
  answer = version,
  db: unknown = PROBES,
) =>
  packDepx(
    {
      slug: "upd",
      name: "Upd",
      version,
      permissions: ["apps.list", "storage.write"],
      user_permissions: [perm(KEEP, true), perm(GONE, true)],
      actions: { "upd.keep": KEEP, "upd.gone": GONE },
      ...over,
    },
    `export const functions = { version: () => ${JSON.stringify(answer)} };\n`,
    { "db/schema.json": JSON.stringify(db) },
  );

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  stopHost();
  await truncateAll(pg);
  await seedInstance(db);
  await ensureTeamRoles(getDb(), TEAM_A);
});

async function stage(zip: Uint8Array): Promise<StagedPackage> {
  const r = await asAdmin(() => stageExtensionPackage(zip));
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r.staged;
}

const apply = (s: StagedPackage) =>
  asAdmin(() => updateExtension(s.stagedId, s.update!.fromVersion));

const installed = async (zip = pkg("1.0.0")) =>
  asAdmin(async () => installExtension((await stage(zip)).stagedId));

async function roleGrants(key: string): Promise<string[]> {
  const rows = await db
    .select({ name: teamRoleCapabilities.capability })
    .from(teamRoleCapabilities)
    .innerJoin(teamRoles, eq(teamRoles.id, teamRoleCapabilities.roleId))
    .where(
      and(
        eq(teamRoles.teamId, TEAM_A),
        eq(teamRoles.builtinKey, key),
        like(teamRoleCapabilities.capability, "ext.%"),
      ),
    )
    .orderBy(asc(teamRoleCapabilities.capability));
  return rows.map((r) => r.name);
}

async function memberGrants(userId = USER_1): Promise<string[]> {
  const rows = await db
    .select({ name: membershipCapabilities.capability })
    .from(membershipCapabilities)
    .innerJoin(
      memberships,
      eq(memberships.id, membershipCapabilities.membershipId),
    )
    .where(
      and(
        eq(memberships.userId, userId),
        like(membershipCapabilities.capability, "ext.%"),
      ),
    )
    .orderBy(asc(membershipCapabilities.capability));
  return rows.map((r) => r.name);
}

test("an upload of an installed slug in a higher version stages an update with its diff", async () => {
  const ext = await installed();
  const s = await stage(
    pkg("1.1.0", {
      permissions: ["apps.list", "storage.write", "apps.delete"],
    }),
  );
  assert.equal(s.update?.installationId, ext.id);
  assert.equal(s.update?.fromVersion, "1.0.0");
  assert.equal(s.update?.diff.asksMore, true);
  assert.deepEqual(s.update?.diff.added.permissions, ["apps.delete"]);

  // Staged and not confirmed: the installed version stays as it was, and keeps running.
  const [still] = await asAdmin(() => listExtensions());
  assert.equal(still.version, "1.0.0");
  const o = await runWorker(
    ext.id,
    { group: "functions", name: "version" },
    { trigger: "cron" },
  );
  assert.deepEqual(o.ok && o.value, "1.0.0");
});

test("the same or a lower version is refused, saying to uninstall to go back", async () => {
  await installed(pkg("1.2.0"));
  for (const version of ["1.2.0", "1.1.9", "1.2.0-rc.1"]) {
    const r = await asAdmin(() => stageExtensionPackage(pkg(version)));
    assert.ok(!r.ok);
    assert.equal(r.conflict, true);
    assert.equal(
      r.message,
      `Upd 1.2.0 is installed, and ${version} is not newer. To go back to an earlier version, uninstall it first: its data is kept.`,
    );
  }
  const s = await stage(pkg("1.2.1-beta.1"));
  assert.equal(s.update?.fromVersion, "1.2.0");
});

test("an update with nothing new asks nothing more and still needs its confirm", async () => {
  const ext = await installed();
  const s = await stage(pkg("1.0.1"));
  assert.equal(s.update?.diff.asksMore, false);
  assert.ok(
    Object.values(s.update!.diff.added).every((l) => l.length === 0) &&
      Object.values(s.update!.diff.removed).every((l) => l.length === 0),
  );
  const done = await apply(s);
  assert.equal(done.id, ext.id);
  assert.equal(done.version, "1.0.1");
  const events = await db.select().from(activities);
  assert.deepEqual(
    events
      .filter((a) => a.messageKey === "instance.extensionUpdated")
      .map((a) => [a.message, a.teamId]),
    [["Updated the Upd extension from 1.0.0 to 1.0.1", null]],
  );
  // A staged update applies once.
  await assert.rejects(
    apply(s),
    (e) => e instanceof UserError && e.key === "instance.extensions.notStaged",
  );
});

test("after an update the worker runs the new code and the files are the new package", async () => {
  const ext = await installed();
  const s = await stage(pkg("2.0.0"));
  await apply(s);
  const o = await runWorker(
    ext.id,
    { group: "functions", name: "version" },
    { trigger: "cron" },
  );
  assert.deepEqual(o.ok && o.value, "2.0.0");
  const manifest = JSON.parse(
    readFileSync(
      join(dataDir(), "extensions", ext.id, "manifest.json"),
      "utf8",
    ),
  );
  assert.equal(manifest.version, "2.0.0");
});

test("new function permissions get their defaults, kept ones keep the admin's settings, removed ones leave", async () => {
  await installed();
  assert.deepEqual(await roleGrants("member"), [GONE, KEEP]);
  // The admin takes KEEP away from Member: an update must not give it back.
  await db
    .delete(teamRoleCapabilities)
    .where(
      and(
        eq(teamRoleCapabilities.capability, KEEP),
        sql`${teamRoleCapabilities.roleId} in (select id from team_roles where builtin_key = 'member')`,
      ),
    );
  const s = await stage(
    pkg("1.1.0", {
      user_permissions: [perm(KEEP, true), perm(FRESH, true)],
      actions: { "upd.keep": KEEP, "upd.fresh": FRESH },
    }),
  );
  assert.deepEqual(
    s.update?.diff.added.userPermissions.map((u) => u.name),
    [FRESH],
  );
  assert.deepEqual(
    s.update?.diff.removed.userPermissions.map((u) => u.name),
    [GONE],
  );
  await apply(s);
  assert.deepEqual(await roleGrants("member"), [FRESH]);
  assert.deepEqual(await roleGrants("owner"), [FRESH, KEEP]);
  assert.deepEqual(await memberGrants(), [FRESH, KEEP]);
  const left = await db
    .select()
    .from(membershipCapabilities)
    .where(eq(membershipCapabilities.capability, GONE));
  assert.deepEqual(left, [], "no member holds a removed permission");
});

test("an additive db/ change runs through the Judge with its log row first", async () => {
  const ext = await installed();
  const next = {
    tables: {
      probes: {
        columns: {
          id: { type: "text" },
          score: { type: "real", nullable: true },
          note: { type: "text", nullable: true },
        },
        primaryKey: ["id"],
      },
    },
  };
  const s = await stage(pkg("1.1.0", {}, "1.1.0", next));
  assert.deepEqual(s.update?.diff.added.db, [
    { kind: "column", table: "probes", column: "note" },
    { kind: "optional", table: "probes", column: "score" },
  ]);
  await apply(s);
  const decisions = await db
    .select({
      action: extensionDecisions.action,
      decision: extensionDecisions.decision,
      mainAction: extensionRuns.mainAction,
    })
    .from(extensionDecisions)
    .innerJoin(extensionRuns, eq(extensionRuns.id, extensionDecisions.runId))
    .where(eq(extensionRuns.installationId, ext.id))
    .orderBy(asc(extensionDecisions.seq));
  assert.deepEqual(decisions, [
    { action: "storage.schema", decision: "allow", mainAction: "install" },
    { action: "storage.schema", decision: "allow", mainAction: "update" },
  ]);
  const cols = await pg.query<{ c: string; n: string }>(
    `select column_name as c, is_nullable as n from information_schema.columns
     where table_schema = 'ext_upd' and table_name = 'probes' order by ordinal_position`,
  );
  assert.deepEqual(cols.rows, [
    { c: "id", n: "NO" },
    { c: "score", n: "YES" },
    { c: "note", n: "YES" },
  ]);
});

test("a db/ change that drops data is refused and the installed version stays", async () => {
  const ext = await installed();
  const r = await asAdmin(() =>
    stageExtensionPackage(
      pkg("1.1.0", {}, "1.1.0", {
        tables: {
          probes: { columns: { id: { type: "text" } }, primaryKey: ["id"] },
        },
      }),
    ),
  );
  assert.ok(!r.ok);
  assert.equal(
    r.message,
    'Upd 1.1.0 would drop or change data the installed version keeps: column "probes.score" is dropped. An update can only add data.',
  );
  const [still] = await asAdmin(() => listExtensions());
  assert.deepEqual([still.id, still.version], [ext.id, "1.0.0"]);
});

test("a confirm staged against a version someone already updated is refused", async () => {
  const ext = await installed();
  const first = await stage(pkg("1.1.0"));
  const second = await stage(pkg("1.2.0"));
  await apply(first);
  await assert.rejects(
    apply(second),
    (e) =>
      e instanceof UserError &&
      e.message ===
        "Someone already updated Upd to 1.1.0. Reload the page, then upload the file again.",
  );
  const [still] = await asAdmin(() => listExtensions());
  assert.deepEqual([still.id, still.version], [ext.id, "1.1.0"]);
});

test("an update closes the breaker and a finished run is marked finished", async () => {
  const ext = await installed();
  await runWorker(
    ext.id,
    { group: "functions", name: "version" },
    { trigger: "cron" },
  );
  const runs = await db
    .select({ finishedAt: extensionRuns.finishedAt })
    .from(extensionRuns)
    .where(eq(extensionRuns.trigger, "cron"));
  assert.ok(runs.length === 1 && runs[0].finishedAt);
  await db
    .update(extensionInstallations)
    .set({
      pausedUntil: new Date(Date.now() + 60_000).toISOString(),
      pauses: 2,
    })
    .where(eq(extensionInstallations.id, ext.id));
  await apply(await stage(pkg("1.1.0")));
  const [row] = await db
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, ext.id));
  assert.deepEqual([row.pausedUntil, row.pauses], [null, 0]);
  assert.ok(row.resumedAt);
});

test("after an update the card shows Running, and the old version's error stays in the log", async () => {
  const ext = await installed();
  await db.insert(extensionRuns).values({
    id: "extrun_failed",
    installationId: ext.id,
    teamId: null,
    trigger: "cron",
    mainAction: "version",
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    failure: "exception",
    error: "boom",
  });
  const [before] = await asAdmin(() => listExtensions());
  assert.deepEqual(
    [before.worker?.state, before.worker?.lastError],
    ["error", "boom"],
  );
  await apply(await stage(pkg("1.1.0")));
  const [after] = await asAdmin(() => listExtensions());
  assert.deepEqual(
    [after.worker?.state, after.worker?.lastError],
    ["running", null],
  );
  const log = await db
    .select({ error: extensionRuns.error })
    .from(extensionRuns)
    .where(eq(extensionRuns.id, "extrun_failed"));
  assert.deepEqual(log, [{ error: "boom" }]);
});

test("an update waits for a worker run still going, at most the worker timeout", async () => {
  const ext = await installed();
  const run = (trigger: string, agoMs: number) =>
    db.insert(extensionRuns).values({
      id: `extrun_${trigger}_${agoMs}`,
      installationId: ext.id,
      teamId: null,
      trigger,
      mainAction: "version",
      startedAt: new Date(Date.now() - agoMs).toISOString(),
    });
  // Deplo's own runs, runs older than the 10 s timeout and runs opened after it began are not waited for.
  await run("install", 0);
  await run("cron", 60_000);
  await run("cron", -60_000);
  const timed = async (s: StagedPackage) => {
    const t = Date.now();
    await apply(s);
    return Date.now() - t;
  };
  assert.ok((await timed(await stage(pkg("1.1.0")))) < 1_000, "no wait");
  // pglite has one connection, so the run cannot end during the update: it ages out instead.
  const next = await stage(pkg("1.2.0"));
  await run("cron", 8_500);
  assert.ok((await timed(next)) >= 1_400, "waited");
});

test("an update cannot bring a profile in", async () => {
  await installed();
  const refused = await asAdmin(() =>
    stageExtensionPackage(pkg("2.0.0", { profile: "hosting" })),
  );
  assert.ok(!refused.ok);
  assert.match(refused.message, /^Upd is made for hosting providers/);
});

test("an upload cannot update the profile's extension", async () => {
  const before = await installed();
  const s = await stage(pkg("2.0.0"));
  await db
    .update(extensionInstallations)
    .set({ origin: "profile", signedBy: "production" })
    .where(eq(extensionInstallations.id, before.id));
  const refused = await asAdmin(() => stageExtensionPackage(pkg("3.0.0")));
  assert.ok(!refused.ok);
  assert.match(refused.message, /^Upd is part of this hosting Deplo/);
  await assert.rejects(
    apply(s),
    (e: unknown) =>
      e instanceof UserError && e.key === "instance.extensions.profileOwned",
  );
  const [row] = await db.select().from(extensionInstallations);
  assert.deepEqual([row.version, row.origin], ["1.0.0", "profile"]);
});

test("the runs an update holds back share one connection", async () => {
  const ext = await installed();
  const query = pg.query.bind(pg);
  let held = 0;
  let most = 0;
  const spy = mock.method(
    pg,
    "query",
    async (text: string, params?: unknown[], options?: QueryOptions) => {
      if (!text.includes("for share")) return query(text, params, options);
      most = Math.max(most, ++held);
      await sleep(50);
      return query(text, params, options).finally(() => held--);
    },
  );
  try {
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () =>
        runWorker(
          ext.id,
          { group: "functions", name: "version" },
          { trigger: "cron" },
        ),
      ),
    );
    assert.ok(outcomes.every((o) => o.ok));
  } finally {
    spy.mock.restore();
  }
  // The run whose turn came asks once more, on its own.
  assert.ok(most > 0 && most <= 2, `${most} at once`);
});

// A run of this worker takes the whole second it may, so the next one waits its turn.
const SLOW = { entry: "worker/index.mjs", runtime: "quickjs", timeoutMs: 1000 };
const slowPkg = (version: string) =>
  packDepx(
    {
      slug: "upd",
      name: "Upd",
      version,
      permissions: ["cron"],
      worker: SLOW,
    },
    `export const functions = {
      slow: () => new Promise(() => {}),
      version: () => ${JSON.stringify(version)},
    };\n`,
  );

// A run in the VM and one behind it that has waited longer than a run may last.
async function oneRunningOneQueued(id: string) {
  const run = (name: string) =>
    runWorker(id, { group: "functions", name }, { trigger: "cron" });
  const running = run("slow");
  const queued = run("version");
  while (!isRunning("upd")) await sleep(10);
  await db
    .update(extensionRuns)
    .set({ startedAt: new Date(Date.now() - 60_000).toISOString() })
    .where(eq(extensionRuns.trigger, "cron"));
  return { running, queued };
}

test("a run that waited in the queue across an update runs the new version's code", async () => {
  const ext = await installed(slowPkg("1.0.0"));
  const next = await stage(slowPkg("1.1.0"));
  const { running, queued } = await oneRunningOneQueued(ext.id);
  await apply(next);
  await running;
  const o = await queued;
  assert.deepEqual(o.ok && o.value, "1.1.0");
});

test("a run that waited in the queue across an uninstall does not start", async () => {
  const ext = await installed(slowPkg("1.0.0"));
  const { running, queued } = await oneRunningOneQueued(ext.id);
  await asAdmin(() => uninstallExtension(ext.id));
  await running;
  assert.equal((await queued).ok, false);
});
