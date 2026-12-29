import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { closePreview } from "../../deploy/preview-lifecycle/close";
import { deployPreviewRow } from "../../deploy/preview-lifecycle/deploy";
import { openOrSyncPreview } from "../../deploy/preview-lifecycle/open-sync";
import { previewsDueForReaping } from "../../deploy/preview-lifecycle/reaper";
import { settlePreviewDeployState } from "../../deploy/build/deployment-state";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  seedDeployment,
  seedPreview,
  seedServer,
  SERVER_1,
} from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";
import {
  PR,
  deploymentsOf,
  rowOf,
  seedPreviewApp,
  setupPreviews,
} from "./previews-test-helpers";
import { commitOutcome } from "../../deploy/build/deploy-outcome";

const h = setupPreviews();

afterEach(() => __setAgentConnectorForTest());

/** Records which server was told to remove which stack; `ok` is what it answers. */
function teardownAgent(ok = true) {
  const removed: string[] = [];
  __setAgentConnectorForTest(
    async (serverId) =>
      ({
        destroyStack: async (key: string) => {
          removed.push(`${serverId} ${key}`);
          return { ok, error: ok ? "" : "busy" };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  return removed;
}

async function seedBuiltPreview(status: "ready" | "canceled" = "ready") {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  await seedPreview(h.db, { id: "prv_1", appId: "prj_1", prNumber: 1 });
  await seedDeployment(h.db, {
    id: "dpl_p",
    appId: "prj_1",
    status,
    startedAt: "2026-01-01T00:00:00.000Z",
    previewId: "prv_1",
    prNumber: 1,
    environment: "preview",
    deployKey: "blog__pr-1",
  });
  await h.db.update(appPreviewsTable).set({
    serverId: SERVER_1,
    statusBeforeDeploy: "active",
    latestDeploymentId: "dpl_p",
  });
}

test("closing removes the stack from the server it was built on, not the app's new one", async () => {
  await seedBuiltPreview();
  await seedServer(h.db, "srv_new");
  await h.db.update(appsTable).set({ serverId: "srv_new" });
  const removed = teardownAgent();
  await closePreview("prv_1", "closed");
  assert.deepEqual(removed, [`${SERVER_1} blog__pr-1`]);
});

test("closing removes the stack of a preview whose deployments were deleted", async () => {
  await seedBuiltPreview();
  await h.db.delete(deploymentsTable);
  const removed = teardownAgent();
  await closePreview("prv_1", "closed");
  assert.deepEqual(removed, [`${SERVER_1} blog__pr-1`]);
});

test("closing removes what a stopped build may have brought up", async () => {
  await seedBuiltPreview("canceled");
  await h.db.update(appPreviewsTable).set({ statusBeforeDeploy: null });
  const removed = teardownAgent();
  await closePreview("prv_1", "closed");
  assert.deepEqual(removed, [`${SERVER_1} blog__pr-1`]);
});

test("a build that ends after its preview closed is no success, and its stack is still owed", async () => {
  await seedBuiltPreview();
  await h.db.update(deploymentsTable).set({ status: "building" });
  await h.db.update(appPreviewsTable).set({
    state: "closed",
    status: "idle",
    tornDownAt: "2026-01-01T00:00:00.000Z",
  });
  teardownAgent(false);
  const applied = await commitOutcome(
    "dpl_p",
    {
      kind: "preview",
      appId: "prj_1",
      teamId: TEAM_A,
      name: "blog",
      slug: "blog",
      previewId: "prv_1",
      prNumber: 1,
      deployKey: "blog__pr-1",
    },
    { status: "ready" },
    { status: "active" },
  );
  assert.equal(applied, false);
  assert.equal((await deploymentsOf(h.db, "prv_1"))[0]!.status, "canceled");
  assert.equal((await rowOf(h.db, "prv_1")).tornDownAt, null);
});

test("closing stops the running build, and removes what it brings up anyway", async () => {
  await seedBuiltPreview();
  await h.db.update(deploymentsTable).set({ status: "building" });
  await h.db.update(appPreviewsTable).set({ status: "building" });
  const removed = teardownAgent();
  await closePreview("prv_1", "closed");
  assert.equal((await deploymentsOf(h.db, "prv_1"))[0]!.status, "canceled");
  assert.equal((await rowOf(h.db, "prv_1")).status, "idle");
  assert.equal(removed.length, 1);

  await commitOutcome(
    "dpl_p",
    {
      kind: "preview",
      appId: "prj_1",
      teamId: TEAM_A,
      name: "blog",
      slug: "blog",
      previewId: "prv_1",
      prNumber: 1,
      deployKey: "blog__pr-1",
    },
    { status: "ready" },
    { status: "active" },
  );
  assert.equal(removed.length, 2, "it came up after the close");
});

test("previews off means no row and no build", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  await h.db
    .update(appsTable)
    .set({ previewEnabled: false })
    .where(eq(appsTable.id, "prj_1"));
  const res = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  assert.deepEqual(res.refusal, { kind: "previews-off" });
  assert.equal(res.previewId, null);
});

test("closing twice is idempotent and does not move closedAt", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  const res = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  await closePreview(res.previewId!, "closed");
  const first = (
    await h.db
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, res.previewId!))
  )[0]!;
  await closePreview(res.previewId!, "merged");
  const second = (
    await h.db
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, res.previewId!))
  )[0]!;
  assert.equal(second.closedAt, first.closedAt);
});

test("reopening a closed pull request revives the SAME preview and host", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  const res = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  const host = (
    await h.db
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, res.previewId!))
  )[0]!.host;
  await closePreview(res.previewId!, "closed");
  await h.db
    .update(appPreviewsTable)
    .set({ tornDownAt: "2026-01-01T00:00:00.000Z" })
    .where(eq(appPreviewsTable.id, res.previewId!));

  const again = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  assert.equal(again.previewId, res.previewId);
  const row = (
    await h.db
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, res.previewId!))
  )[0]!;
  assert.equal(row.state, "open");
  assert.equal(row.host, host);
  assert.ok(row.tornDownAt);
  assert.equal(
    await settlePreviewDeployState(row.id, row.deployKey, "building"),
    true,
  );
  assert.equal((await rowOf(h.db, row.id)).tornDownAt, null);
});

test("a reopened preview evicted before its build starts needs no host", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog", maxActive: 1 });
  const a = await openOrSyncPreview(
    "prj_1",
    { ...PR, number: 1 },
    { actor: "o" },
  );
  await h.db
    .update(appPreviewsTable)
    .set({ tornDownAt: "2026-01-01T00:00:00.000Z", state: "closed" })
    .where(eq(appPreviewsTable.id, a.previewId!));
  await openOrSyncPreview("prj_1", { ...PR, number: 1 }, { actor: "o" });
  assert.equal((await rowOf(h.db, a.previewId!)).state, "open");
  await openOrSyncPreview("prj_1", { ...PR, number: 2 }, { actor: "o" });
  const row = await rowOf(h.db, a.previewId!);
  assert.equal(row.status, "evicted");
  assert.ok(row.tornDownAt, "nothing came back up, so nothing is owed");
  const due = await previewsDueForReaping(new Date(), 20);
  assert.ok(!due.retry.some((r) => r.id === a.previewId));
});

test("a facts-only sync records the head and builds nothing", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  const first = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  const builds = (await deploymentsOf(h.db, first.previewId!)).length;

  const synced = await openOrSyncPreview(
    "prj_1",
    { ...PR, headSha: "feedface", title: "Renamed" },
    { actor: "o", build: false },
  );
  assert.equal(synced.previewId, first.previewId);
  assert.equal(synced.deploymentId, null);
  assert.equal(synced.refusal, undefined);
  const row = await rowOf(h.db, first.previewId!);
  assert.equal(row.headSha, "feedface");
  assert.equal(row.prTitle, "Renamed");
  assert.equal((await deploymentsOf(h.db, first.previewId!)).length, builds);
});

test("a facts-only sync never creates a row and never reopens a closed one", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  const none = await openOrSyncPreview("prj_1", PR, {
    actor: "o",
    build: false,
  });
  assert.equal(none.previewId, null);
  assert.equal((await h.db.select().from(appPreviewsTable)).length, 0);

  const opened = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  await closePreview(opened.previewId!, "closed");
  await openOrSyncPreview(
    "prj_1",
    { ...PR, title: "Edited after close" },
    { actor: "o", build: false },
  );
  const row = await rowOf(h.db, opened.previewId!);
  assert.equal(row.state, "closed", "a title edit does not reopen anything");
  assert.equal(row.prTitle, "Edited after close");
});

test("a deploy refused before it was queued leaves the row in error, not queued", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  const a = await openOrSyncPreview("prj_1", PR, { actor: "o" });
  await h.db
    .update(appsTable)
    .set({ migrationRunId: "mig_1" })
    .where(eq(appsTable.id, "prj_1"));
  await assert.rejects(
    () => deployPreviewRow(a.previewId!, { actor: "o" }),
    /migration/,
  );
  assert.equal((await rowOf(h.db, a.previewId!)).status, "error");
});
