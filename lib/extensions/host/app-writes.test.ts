import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { deployments } from "../../db/schema/control-plane/deployments";
import { extensionDecisions } from "../../db/schema/control-plane/extensions";
import { users } from "../../db/schema/control-plane/identity";
import { seedDeployment } from "../../data/app-graph-test-helpers";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import {
  APP_A,
  READS,
  install,
  probeDepx,
  seedInstance,
} from "./host-test-helpers";

const WRITES = [
  "folders.create",
  "apps.create",
  "apps.configure",
  "apps.move",
  "apps.delete",
  "apps.deploy",
  "apps.redeploy",
  "apps.deploy.cancel",
  "apps.rollback",
  "apps.start",
  "apps.stop",
  "apps.restart",
];
const VIEWER = "user_viewer";
const MEMBER = "user_member";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx({
  permissions: [...READS, ...WRITES, "cron"],
  actions: { call: "view", create: "deploy_apps" },
});

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  // No server answers: what a long action leaves running fails fast, behind the answer.
  __setAgentConnectorForTest(async () => null);
});

after(async () => {
  stopHost();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db, [
    { id: VIEWER, teamId: TEAM_A, role: "viewer" },
    { id: MEMBER, teamId: TEAM_A, role: "member" },
  ]);
  probe = await install(depx);
});

type Attempt = { ok: boolean; value?: unknown; code?: string };

// A click by the owner unless told otherwise.
const call = async (
  action: string,
  input: unknown,
  by: { userId?: string; fn?: string } = {},
): Promise<Attempt> => {
  const o = await runWorker(
    probe,
    { group: "functions", name: by.fn ?? "call" },
    {
      trigger: "ui",
      teamId: TEAM_A,
      userId: by.userId ?? USER_1,
      input: { action, input },
    },
  );
  if (!o.ok) return { ok: false, code: (o as { code?: string }).code };
  return o.value as Attempt;
};

const appRow = async (id: string) =>
  (await db.select().from(apps).where(eq(apps.id, id)))[0];

// What a start or a stop left running behind its answer settles before the next test truncates.
async function settled(id: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = (await appRow(id))?.status;
    if (s !== "starting" && s !== "stopping") return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("a create returns its v1 App, not deployed; configure, move and delete return null", async () => {
  const c = await call("apps.create", {
    name: "Web",
    source: "DOCKER_IMAGE",
    dockerImage: "nginx:alpine",
  });
  assert.ok(c.ok, JSON.stringify(c));
  const app = c.value as { id: string; status: string; teamId: string };
  assert.deepEqual(Object.keys(app).sort(), [
    "environmentId",
    "folderId",
    "id",
    "name",
    "projectId",
    "slug",
    "status",
    "teamId",
    "updatedAt",
    "url",
  ]);
  assert.deepEqual([app.status, app.teamId], ["stopped", TEAM_A]);
  assert.equal(
    (await db.select().from(deployments).where(eq(deployments.appId, app.id)))
      .length,
    0,
  );

  const configure = await call("apps.configure", {
    appId: app.id,
    name: "Web 2",
    autoDeploy: false,
    replicas: 2,
  });
  assert.deepEqual(configure, { ok: true, value: null });
  const row = await appRow(app.id);
  assert.deepEqual(
    [row.name, row.autoDeploy, row.replicas],
    ["Web 2", false, 2],
  );

  const f = await call("folders.create", { name: "Front" });
  const folderId = (f.value as { id: string }).id;
  assert.deepEqual(await call("apps.move", { appId: app.id, folderId }), {
    ok: true,
    value: null,
  });
  assert.equal((await appRow(app.id)).folderId, folderId);

  assert.deepEqual(await call("apps.delete", { appId: app.id }), {
    ok: true,
    value: null,
  });
  const gone = await appRow(app.id);
  assert.ok(!gone || gone.deletingAt, "deleted, or being deleted");
});

test("a long action answers as soon as it starts, with the deployment to follow", async () => {
  // Cancelled before any deploy runs: here a queued build fails at once, with no server.
  await seedDeployment(db, { id: "dpl_q", appId: APP_A, status: "queued" });
  assert.deepEqual(await call("apps.deploy.cancel", { id: "dpl_q" }), {
    ok: true,
    value: null,
  });
  const status = async (id: string) =>
    (
      await db
        .select({ status: deployments.status })
        .from(deployments)
        .where(eq(deployments.id, id))
    )[0]?.status;
  assert.equal(await status("dpl_q"), "canceled");

  const d = await call("apps.deploy", { appId: APP_A });
  assert.ok(d.ok, JSON.stringify(d));
  const first = d.value as { accepted: true; deploymentId: string };
  assert.equal(first.accepted, true);
  assert.ok(await status(first.deploymentId));
  const r = await call("apps.redeploy", { appId: APP_A });
  assert.ok(r.ok, JSON.stringify(r));
  const second = (r.value as { deploymentId: string }).deploymentId;
  assert.notEqual(second, first.deploymentId);
  assert.ok(await status(second));

  // Back to an older commit of a repository app: Deplo rebuilds it.
  await seedDeployment(db, {
    id: "dpl_old",
    appId: APP_A,
    commitSha: "a".repeat(40),
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await seedDeployment(db, {
    id: "dpl_live",
    appId: APP_A,
    commitSha: "b".repeat(40),
    createdAt: "2026-01-02T00:00:00.000Z",
  });
  const back = await call("apps.rollback", { deploymentId: "dpl_old" });
  assert.ok(back.ok, JSON.stringify(back));
  assert.equal((back.value as { accepted: boolean }).accepted, true);

  for (const action of ["apps.stop", "apps.start", "apps.restart"]) {
    const started = Date.now();
    assert.deepEqual(await call(action, { appId: APP_A }), {
      ok: true,
      value: { accepted: true },
    });
    assert.ok(Date.now() - started < 4_000);
    await settled(APP_A);
  }

  const [logged] = await db
    .select({
      capability: extensionDecisions.capability,
      target: extensionDecisions.target,
    })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "apps.rollback"));
  assert.deepEqual(logged, { capability: "rollback_apps", target: "dpl_old" });
});

test("activity names the person, through the extension", async () => {
  assert.ok(
    (
      await call("apps.create", {
        name: "Audit",
        source: "DOCKER_IMAGE",
        dockerImage: "nginx:alpine",
      })
    ).ok,
  );
  const [a] = await db
    .select({
      actor: activities.actor,
      actorUserId: activities.actorUserId,
      actorExtension: activities.actorExtension,
    })
    .from(activities)
    .where(eq(activities.messageKey, "apps.created"));
  const [owner] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, USER_1));
  assert.deepEqual(a, {
    actor: owner.name,
    actorUserId: USER_1,
    actorExtension: "probe",
  });
});

test("a person without the function's capability is FORBIDDEN, with a decision row", async () => {
  const r = await call(
    "apps.deploy",
    { appId: APP_A },
    { userId: VIEWER, fn: "create" },
  );
  assert.deepEqual([r.ok, r.code], [false, "FORBIDDEN"]);
  const [row] = await db
    .select({
      decision: extensionDecisions.decision,
      reason: extensionDecisions.reason,
    })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "create"));
  assert.deepEqual(row, {
    decision: "deny",
    reason: "the person lacks the function's permission",
  });
  assert.equal(
    (await db.select().from(deployments).where(eq(deployments.appId, APP_A)))
      .length,
    0,
  );
});

test("an app in a folder the person cannot see is NOT_FOUND, and an input off the MCP shape BAD_INPUT", async () => {
  const f = await call("folders.create", { name: "Private" });
  const folderId = (f.value as { id: string }).id;
  assert.ok((await call("apps.move", { appId: APP_A, folderId })).ok);
  for (const action of ["apps.deploy", "apps.stop"]) {
    const hidden = await call(action, { appId: APP_A }, { userId: MEMBER });
    assert.deepEqual(
      [action, hidden.ok, hidden.code],
      [action, false, "NOT_FOUND"],
    );
  }
  assert.equal((await appRow(APP_A)).status, "active");

  for (const [action, input] of [
    ["apps.create", { name: "C", source: "COMPOSE", compose: "services: {}" }],
    ["apps.configure", { appId: APP_A, consoleEnabled: true }],
    ["apps.move", { appId: APP_A, folderId, projectId: "prc_x" }],
    ["apps.deploy.cancel", { all: true }],
  ] as const)
    assert.equal((await call(action, input)).code, "BAD_INPUT", action);
  const denied = await db
    .select({ action: extensionDecisions.action })
    .from(extensionDecisions)
    .where(
      and(
        eq(extensionDecisions.decision, "deny"),
        eq(extensionDecisions.action, "apps.configure"),
      ),
    );
  assert.equal(denied.length, 1);
});
