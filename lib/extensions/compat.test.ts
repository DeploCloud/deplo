import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

import { checkPackage } from "@deplocloud/sdk/package";
import type { PGlite } from "@electric-sql/pglite";
import { eq, like, sql } from "drizzle-orm";

import { __resetTestDb, __setTestDb, getDb } from "../db/client";
import {
  membershipCapabilities,
  teamRoleCapabilities,
} from "../db/schema/control-plane/access-control";
import { activities } from "../db/schema/control-plane/activity";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import {
  installExtension,
  listExtensions,
  stageExtensionPackage,
  uninstallExtension,
  updateExtension,
} from "../data/extensions/packages";
import { keptData } from "../data/extensions/storage/removed";
import { TEAM_A } from "../data/identity-test-helpers";
import { ensureTeamRoles } from "../data/roles/builtin-roles";
import { extensionPermissionGroups } from "../data/roles/extension-grants";
import {
  compatProblem,
  extensionsStoppedByUpdate,
  reconcileCompat,
} from "./compat";
import { packDepx } from "./depx-test-helpers";
import { asAdmin, seedInstance } from "./host/host-test-helpers";
import { stopHost } from "./host/process";
import { runWorker } from "./worker-run";

const KEEP = "ext.fit.keep";
const pkg = (version: string) =>
  packDepx(
    {
      slug: "fit",
      name: "Fit",
      version,
      permissions: ["storage.write"],
      user_permissions: [
        {
          name: KEEP,
          label: "Keep",
          reach: "team",
          defaults: { owner: true, member: true, viewer: false },
        },
      ],
      actions: { "fit.keep": KEEP },
    },
    "export const functions = { up: () => 1 };\n",
    {
      "db/schema.json": JSON.stringify({
        tables: {
          rows: { columns: { id: { type: "text" } }, primaryKey: ["id"] },
        },
      }),
    },
  );

let db: TestDb;
let pg: PGlite;
let id: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetTestDb();
  await pg.close();
});

const stage = async (version: string) => {
  const r = await asAdmin(() => stageExtensionPackage(pkg(version)));
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r.staged;
};

beforeEach(async () => {
  stopHost();
  await truncateAll(pg);
  await pg.exec(`drop schema if exists ext_fit cascade`);
  await seedInstance(db);
  await ensureTeamRoles(getDb(), TEAM_A);
  const { stagedId } = await stage("1.0.0");
  ({ id } = await asAdmin(() => installExtension(stagedId)));
});

const setCompat = (over: Record<string, unknown>) =>
  db
    .update(extensionInstallations)
    .set({
      manifest: sql`jsonb_set(manifest, '{compat}', (manifest -> 'compat') || ${JSON.stringify(over)}::jsonb)`,
    })
    .where(eq(extensionInstallations.id, id));
const card = async () => (await asAdmin(listExtensions))[0]!;
const grants = async () =>
  (
    await Promise.all([
      db
        .select()
        .from(teamRoleCapabilities)
        .where(like(teamRoleCapabilities.capability, "ext.%")),
      db
        .select()
        .from(membershipCapabilities)
        .where(like(membershipCapabilities.capability, "ext.%")),
    ])
  ).map((r) => r.length);
const said = async () =>
  (
    await db
      .select({ key: activities.messageKey, teamId: activities.teamId })
      .from(activities)
      .where(like(activities.messageKey, "instance.extension%ompatible"))
  ).map((a) => [a.key, a.teamId]);

test("the bounds are judged as checkPackage judges them, prereleases included", () => {
  const cases: [string, string | null, string][] = [
    ["0.9.0", null, "0.9.0"],
    ["0.9.0", null, "0.9.0-canary.1"],
    ["0.9.0-canary.2", null, "0.9.0-canary.10"],
    ["0.1.0", "0.9.0", "0.9.0-rc.1"],
    ["0.1.0", "0.9.0", "0.9.1-canary.1"],
    ["0.1.0", "0.9.0", "0.10.0"],
  ];
  for (const [deploMin, deploMax, deplo] of cases) {
    const compat = { apiVersion: "v1" as const, deploMin, deploMax };
    const zip = packDepx({ compat: compat as never });
    assert.equal(
      compatProblem({ compat }, deplo) === null,
      checkPackage(zip, { deploVersion: deplo }).ok,
      `${deploMin}..${deploMax} on ${deplo}`,
    );
  }
  const compat = {
    apiVersion: "v1" as const,
    deploMin: "0.1.0",
    deploMax: null,
  };
  assert.deepEqual(compatProblem({ compat }, "0.9.0", ["v2"]), {
    needs: "api",
    version: "v1",
  });
  assert.equal(compatProblem({ compat }, "0.9.0", null), null);
});

test("before an update, only the working extensions it would stop are named", async () => {
  let apis: unknown;
  const get = mock.method(globalThis, "fetch", async () =>
    Response.json({ deplo: { extensionApis: apis } }),
  );
  try {
    const stopped = (v: string) => asAdmin(() => extensionsStoppedByUpdate(v));
    assert.deepEqual(await stopped("90.0.0"), []);
    await setCompat({ deploMax: "90.0.0" });
    assert.deepEqual(await stopped("90.0.0"), []);
    assert.deepEqual(await stopped("90.0.1"), [
      { id, name: "Fit", needs: "max", version: "90.0.0" },
    ]);
    apis = ["v2"];
    assert.deepEqual(await stopped("89.0.0"), [
      { id, name: "Fit", needs: "api", version: "v1" },
    ]);
    await setCompat({ deploMin: "99.0.0" });
    await reconcileCompat();
    assert.deepEqual(await stopped("90.0.2"), [], "already stopped");
  } finally {
    get.mock.restore();
  }
});

test("a start stops what no longer fits, keeps its data and permissions, and brings it back", async () => {
  const held = await grants();
  assert.ok(held.every((n) => n > 0));
  await reconcileCompat();
  assert.equal((await card()).status, "active");
  assert.deepEqual(await said(), []);

  await setCompat({ deploMax: "0.1.0" });
  await reconcileCompat();
  await reconcileCompat();
  const stopped = await card();
  assert.equal(stopped.status, "incompatible");
  assert.deepEqual(stopped.problem, { needs: "max", version: "0.1.0" });
  assert.deepEqual(await said(), [["instance.extensionIncompatible", null]]);
  const run = () =>
    runWorker(id, { group: "functions", name: "up" }, { trigger: "cron" });
  assert.equal((await run()).ok, false);
  assert.deepEqual(await grants(), held);
  assert.deepEqual(
    (await asAdmin(() => extensionPermissionGroups("en"))).map((g) => g.slug),
    ["fit"],
  );
  assert.ok((await keptData()).has("fit"));

  await setCompat({ deploMax: null });
  await reconcileCompat();
  assert.equal((await card()).status, "active");
  assert.equal((await run()).ok, true);
  assert.deepEqual(await said(), [
    ["instance.extensionIncompatible", null],
    ["instance.extensionCompatible", null],
  ]);
});

test("one that stopped can still be updated, which starts it again", async () => {
  await setCompat({ deploMax: "0.1.0" });
  await reconcileCompat();
  const s = await stage("1.1.0");
  const now = await asAdmin(() => updateExtension(s.stagedId, "1.0.0"));
  assert.deepEqual([now.status, now.problem], ["active", null]);
});

test("one that stopped can still be uninstalled, with its data", async () => {
  await setCompat({ deploMin: "99.0.0" });
  await reconcileCompat();
  assert.equal((await card()).problem?.version, "99.0.0");
  await asAdmin(() => uninstallExtension(id, { deleteData: true }));
  assert.equal((await keptData()).has("fit"), false);
});
