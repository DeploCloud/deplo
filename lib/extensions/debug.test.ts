import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { STORAGE_CALLS } from "@deplocloud/sdk/manifest";
import { asc, ne } from "drizzle-orm";
import { NextRequest } from "next/server";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { currentIdentity, runWithIdentity } from "../auth/request-context";
import { activities } from "../db/schema/control-plane/activity";
import { envVars } from "../db/schema/control-plane/env-vars";
import {
  extensionDecisions,
  extensionInstallations,
} from "../db/schema/control-plane/extensions";
import { instanceSettings } from "../db/schema/control-plane/instance";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { seedApp, seedServer } from "../data/app-graph-test-helpers";
import { installExtension, listExtensions } from "../data/extensions/packages";
import { listApps } from "../data/apps/listing";
import { listActivity } from "../data/activity";
import { getAppMetrics } from "../data/monitoring/containers";
import { resolveLogsTarget } from "../data/console";
import { listEnv } from "../data/env";
import { UserError } from "../i18n/user-error";
import { nowIso } from "../ids";
import {
  canConfigureTraefik,
  canExposePorts,
  canMountHostVolumes,
  isInstanceAdmin,
  requireCapability,
  requireConfigureTraefik,
  requireExposePorts,
  requireInstanceAdmin,
  requireMountHostVolumes,
  requirePersonMembership,
} from "../membership";
import type { Capability } from "../types/identity";
import {
  EXTENSION_ACTIONS,
  EXTENSION_ONLY_PERMISSIONS,
  INSTANCE,
  PARAMETRIZED_PERMISSIONS,
  type ExtensionAction,
} from "./catalog";
import { packDepx, UPTIME, zipDepx } from "./depx-test-helpers";
import { STORAGE_SCHEMA, execute, judge } from "./judge";

import { POST } from "@/app/api/extensions/packages/route";
import { ExtensionForbidden } from "./judge/refusal";
import { openRun, type Run } from "./judge/run";

// The debug extension declares Deplo's whole catalog, so a new action is covered here on its own.
const PARAM_EXAMPLES: Record<
  (typeof PARAMETRIZED_PERMISSIONS)[number],
  string
> = {
  "net.fetch": "hooks.example.com",
  "net.fetch.configurable": "webhook",
  "events.subscribe": "deployment.succeeded",
  "ui.slot": "app.sidebar",
};
const ACTIONS = Object.keys(EXTENSION_ACTIONS) as ExtensionAction[];
const EXTRAS = [
  // Only a manifest with a profile declares it, and those are never uploaded.
  ...EXTENSION_ONLY_PERMISSIONS.filter((p) => p !== "net.fetch.approved"),
  ...PARAMETRIZED_PERMISSIONS.map((p) => `${p}: ${PARAM_EXAMPLES[p]}`),
];
// Every storage call the debug example 0.2.0 makes, judged by the permission it needs.
const STORAGE = Object.keys(STORAGE_CALLS);
const DEBUG = {
  slug: "debug",
  name: "Debug",
  permissions: [...ACTIONS, ...EXTRAS],
  settings: { webhook: { type: "url", label: "Webhook" } },
  slots: { "app.sidebar": { title: "Debug" } },
  actions: { deploy: "deploy_apps" },
};
const debugDepx = packDepx(DEBUG);
const bareDepx = packDepx({ slug: "bare", name: "Bare", permissions: [] });

const DEPLOYER = "user_deployer";
const APP_1 = "prj_one";
const T0 = "2026-01-01T00:00:00.000Z";

let db: TestDb;
let pg: PGlite;
let debugId: string;
let bareId: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

function upload(bytes: Uint8Array) {
  const form = new FormData();
  form.append("package", new Blob([new Uint8Array(bytes)]), "x.depx");
  return asAdmin(() =>
    POST(
      new NextRequest("https://deplo.test/api/extensions/packages", {
        method: "POST",
        body: form,
      }),
    ),
  );
}

async function stage(bytes: Uint8Array): Promise<string> {
  const res = await upload(bytes);
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()).stagedId;
}

const install = async (bytes: Uint8Array) =>
  (await asAdmin(async () => installExtension(await stage(bytes)))).id;

beforeEach(async () => {
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-debug-"));
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: DEPLOYER,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "deploy_apps"],
        isInstanceAdmin: false,
      },
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
    updatedAt: nowIso(),
  });
  await seedServer(db);
  await seedApp(db, { id: APP_1 });
  await db.insert(activities).values({
    id: "act_1",
    teamId: TEAM_A,
    appId: APP_1,
    type: "app",
    message: "act_1",
    actor: "someone",
    createdAt: T0,
  });
  await db.insert(envVars).values({
    id: "env_1",
    appId: APP_1,
    key: "PORT",
    valueEnc: "3000",
    type: "plain",
    createdAt: T0,
    updatedAt: T0,
  });
  debugId = await install(debugDepx);
  bareId = await install(bareDepx);
  logged = [];
});

// Every judge call, as the log must show it: [action, allowed].
let logged: [string, boolean][] = [];
const rows = () =>
  db
    .select()
    .from(extensionDecisions)
    // The install's own DDL decision is not the worker's.
    .where(ne(extensionDecisions.action, STORAGE_SCHEMA))
    .orderBy(asc(extensionDecisions.seq));

async function ask(run: Run, action: string, teamId: string | null = TEAM_A) {
  let decision = null;
  try {
    decision = await judge(run, { action, teamId });
  } catch (e) {
    assert.ok(e instanceof ExtensionForbidden, `${action}: ${e}`);
  }
  logged.push([action, decision !== null]);
  const written = await rows();
  assert.equal(written.length, logged.length, `${action}: no row on return`);
  return { decision, reason: written.at(-1)!.reason };
}

const alone = (installationId = debugId) =>
  openRun({
    installationId,
    trigger: "cron",
    teamId: null,
    mainAction: "debug.check",
  });

const teamActions = ACTIONS.filter(
  (a) => EXTENSION_ACTIONS[a].capability !== INSTANCE,
);
const instanceActions = ACTIONS.filter((a) => !teamActions.includes(a));

test("the debug extension installs active, with exactly its declared permissions", async () => {
  const listed = await asAdmin(() => listExtensions());
  assert.deepEqual(
    listed.map((e) => [e.id, e.slug, e.status, e.verified]).sort(),
    [
      [bareId, "bare", "active", false],
      [debugId, "debug", "active", false],
    ].sort(),
  );
  const stored = await db.select().from(extensionInstallations);
  const debug = stored.find((r) => r.id === debugId)!;
  assert.equal(debug.installedBy, USER_1);
  assert.deepEqual(
    (debug.manifest as { permissions: string[] }).permissions,
    DEBUG.permissions,
  );
  assert.equal(DEBUG.permissions.length, ACTIONS.length + EXTRAS.length);
});

test("the Judge allows every declared team action, under a badge of exactly its capability", async () => {
  const run = await alone();
  for (const action of teamActions) {
    const { decision, reason } = await ask(run, action);
    assert.ok(decision, `${action}: ${reason}`);
    assert.deepEqual(
      execute(decision, () => currentIdentity()?.extension),
      {
        slug: "debug",
        installationId: debugId,
        runId: run.id,
        capability: EXTENSION_ACTIONS[action].capability,
        scope: null,
      },
      action,
    );
  }
  for (const action of instanceActions)
    assert.deepEqual(await ask(run, action), {
      decision: null,
      reason: "instance actions wait for instance permissions",
    });
  for (const permission of [...EXTRAS, ...STORAGE]) {
    const { decision } = await ask(run, permission, null);
    assert.ok(decision, permission);
    assert.throws(() => execute(decision, () => null), /no Deplo action/);
  }
  await assertLog();
});

test("an extension that declares nothing is refused every action", async () => {
  const run = await alone(bareId);
  for (const action of [...ACTIONS, ...EXTRAS, ...STORAGE])
    assert.deepEqual(await ask(run, action), {
      decision: null,
      reason: "not declared in the manifest",
    });
  await assertLog();
});

const unauthorized = (e: unknown) =>
  e instanceof UserError && e.key === "auth.unauthorized";

// One real read gate per capability a read action carries.
const READ_GATES: Record<string, () => Promise<void>> = {
  view: async () =>
    assert.deepEqual(
      (await listApps()).map((a) => a.id),
      [APP_1],
    ),
  view_logs: async () => {
    const r = await resolveLogsTarget(APP_1);
    assert.ok(!r.ok && !["forbidden", "not-found"].includes(r.reason));
  },
  view_metrics: async () =>
    assert.equal((await getAppMetrics(APP_1))?.id, APP_1),
  view_activity: async () =>
    assert.ok((await listActivity()).some((a) => a.id === "act_1")),
};

test("alone, every team action passes its gate, and only that one", async () => {
  const run = await alone();
  for (const action of teamActions) {
    const capability = EXTENSION_ACTIONS[action].capability as Capability;
    const { decision } = await ask(run, action);
    assert.ok(decision, action);
    const gate = await execute(decision, async () => {
      await READ_GATES[capability]?.();
      const other = capability === "view_logs" ? "view_metrics" : "view_logs";
      await assert.rejects(
        requireCapability(other),
        (e) => e instanceof UserError && e.key === "access.permissionMissing",
        action,
      );
      return requireCapability(capability);
    });
    assert.deepEqual(
      [gate.userId, gate.teamId, gate.membership.capabilities],
      [null, TEAM_A, [capability]],
      action,
    );
  }
  await assertLog();
});

test("alone, what only a person holds is refused whatever the badge", async () => {
  const run = await alone();
  const { decision } = await ask(run, "apps.configure");
  await execute(decision!, async () => {
    for (const gate of [
      requireInstanceAdmin,
      requireExposePorts,
      requireMountHostVolumes,
      requireConfigureTraefik,
      requirePersonMembership,
    ])
      await assert.rejects(gate(), unauthorized, gate.name);
    assert.deepEqual(
      await Promise.all([
        isInstanceAdmin(),
        canExposePorts(),
        canMountHostVolumes(),
        canConfigureTraefik(),
      ]),
      [false, false, false, false],
    );
  });
  await assertLog();
});

test("a click by a member holding the function's permission passes every team action", async () => {
  const run = await openRun({
    installationId: debugId,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: "deploy",
    userId: DEPLOYER,
  });
  for (const action of teamActions) {
    const capability = EXTENSION_ACTIONS[action].capability as Capability;
    const { decision, reason } = await ask(run, action);
    assert.ok(decision, `${action}: ${reason}`);
    const passed = await execute(decision, async () => {
      await requireCapability(capability);
      return currentIdentity()?.userId;
    });
    assert.equal(passed, DEPLOYER, action);
  }
  // The badge decides on a click, not the person's role: this member holds no manage_env.
  const { decision } = await ask(run, "apps.env.read");
  assert.deepEqual(
    await execute(decision!, async () =>
      (await listEnv(APP_1)).map((e) => e.key),
    ),
    ["PORT"],
  );
  const written = await rows();
  assert.ok(written.every((r) => r.userPermission === "deploy_apps"));
  await assertLog();
});

async function refused(bytes: Uint8Array, check: string, message: RegExp) {
  const res = await upload(bytes);
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.check, check);
  assert.match(body.message, message);
}

const WORKER = { "worker/index.mjs": "export default {};\n" };
const manifestWith = (permissions: string[]) =>
  JSON.stringify({ ...UPTIME, slug: "evil", permissions });

test("a manifest asking for a never-granted or unknown permission does not install", async () => {
  await refused(
    zipDepx({ "manifest.json": manifestWith(["manage_members"]), ...WORKER }),
    "manifest",
    /"manage_members" is never granted to an extension/,
  );
  await refused(
    zipDepx({ "manifest.json": manifestWith(["apps.teleport"]), ...WORKER }),
    "manifest",
    /unknown permission "apps\.teleport"/,
  );
});

test("a broken package does not install", async () => {
  const manifest = manifestWith([]);
  await refused(
    zipDepx({ "manifest.json": manifest, ...WORKER, "evil.sh": "rm -rf /" }),
    "paths",
    /"evil\.sh" is outside the \.depx layout/,
  );
  const sums = zipDepx({ "manifest.json": manifest, ...WORKER })
    .toString("latin1")
    .match(/[0-9a-f]{64} {2}\S+\n/g)!
    .join("");
  await refused(
    zipDepx({
      "manifest.json": manifest,
      "worker/index.mjs": "export default { tampered: true };\n",
      "checksums.sha256": sums,
    }),
    "checksums",
    /"worker\/index\.mjs" does not match its checksum/,
  );
  assert.equal((await db.select().from(extensionInstallations)).length, 2);
});

test("the same slug and version installs once", async () => {
  const res = await upload(debugDepx);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), {
    check: "manifest",
    message:
      "Debug 1.0.0 is installed, and 1.0.0 is not newer. To go back to an earlier version, uninstall it first: its data is kept.",
  });
  // Staged before the first install, a second copy is still refused when installed.
  const first = await stage(packDepx({ slug: "twice" }));
  const again = await stage(packDepx({ slug: "twice" }));
  await asAdmin(() => installExtension(first));
  await assert.rejects(
    asAdmin(() => installExtension(again)),
    (e) => e instanceof UserError && e.key === "instance.extensions.installed",
  );
  const twice = (await db.select().from(extensionInstallations)).filter(
    (r) => r.slug === "twice",
  );
  assert.equal(twice.length, 1);
});

async function assertLog() {
  const written = await rows();
  assert.deepEqual(
    written.map((r) => [r.action, r.decision === "allow"]),
    logged,
  );
  for (const [i, r] of written.entries()) {
    assert.equal(r.reason === null, r.decision === "allow", r.action);
    if (i > 0) assert.ok(r.seq > written[i - 1].seq);
  }
}
