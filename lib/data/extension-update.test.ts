import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { and, asc, eq, like, sql } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../db/client";
import { activities } from "../db/schema/control-plane/activity";
import {
  membershipCapabilities,
  memberships,
  teamRoleCapabilities,
  teamRoles,
} from "../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { packDepx } from "../extensions/depx-test-helpers";
import { asAdmin, seedInstance } from "../extensions/host/host-test-helpers";
import { stopHost } from "../extensions/host/process";
import { runWorker } from "../extensions/worker-run";
import { UserError } from "../i18n/user-error";
import { dataDir } from "../data-dir";
import { TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  installExtension,
  listExtensions,
  stageExtensionPackage,
  updateExtension,
  type StagedPackage,
} from "./extension-packages";
import { ensureTeamRoles } from "./roles/builtin-roles";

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
  const done = await asAdmin(() => updateExtension(s.stagedId));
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
    asAdmin(() => updateExtension(s.stagedId)),
    (e) => e instanceof UserError && e.key === "instance.extensions.notStaged",
  );
});

test("after an update the worker runs the new code and the files are the new package", async () => {
  const ext = await installed();
  const s = await stage(pkg("2.0.0"));
  await asAdmin(() => updateExtension(s.stagedId));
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
  await asAdmin(() => updateExtension(s.stagedId));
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
  await asAdmin(() => updateExtension(s.stagedId));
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
