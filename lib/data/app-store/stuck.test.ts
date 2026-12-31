import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { appStoreUpdates } from "../../db/schema/control-plane/app-store";
import { apps } from "../../db/schema/control-plane/apps";
import { backupRuns } from "../../db/schema/control-plane/backups";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rerouteApp } from "../../deploy/build/reroute";
import { __resetQueueForTest } from "../../deploy/deploy-queue";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { StoreStep } from "../../templates/releases";
import type { fakeCatalog } from "../../templates/release-test-helpers";
import { SERVER_1 } from "../app-graph-test-helpers";
import { deleteApp } from "../apps/delete";
import { startApp, stopApp } from "../apps/lifecycle";
import { relocateAppOffServer } from "../apps/source";
import { reconcileAppStatusFromTelemetry } from "../apps/status-reconcile";
import { seedDestination } from "../backup-test-helpers";
import { executeBackup } from "../backups/execute-backup";
import { restoreBackup } from "../backups/restore";
import { prepareUploadRestore } from "../backups/upload-restore";
import { TEAM_A, USER_1 } from "../identity-test-helpers";
import { requireAppCapability } from "../node-access";
import { restartServerWorkloads } from "../servers/maintenance";
import { startRows, stopRows } from "../team-lifecycle/running";
import { installOf } from "./app-store-test-helpers";
import {
  asOwner,
  compose,
  config,
  hurry,
  seedNotes,
  until,
  type Box,
} from "./box-test-helpers";
import { startUpdate } from "./engine";
import { heldByStoreUpdate } from "./guard";
import { getStoreApp } from "./read";
import { customizeStoreApp } from "./settings";
import { goBackStoreApp } from "./update";

let db: TestDb;
let pg: PGlite;
let catalog: ReturnType<typeof fakeCatalog>;
let box: Box;
let appId: string;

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
beforeEach(async () => {
  for (const say of ["log", "warn", "error"] as const)
    mock.method(console, say, () => {});
  ({ catalog, box, appId } = await seedNotes(db, pg));
});

const boom = () => {
  throw new Error("boom");
};
const step: StoreStep = { service: "web", command: "x", timeoutSeconds: 30 };
const publish = (n: number, before: StoreStep[] = []) =>
  catalog.put(n, { compose: compose(`${n}`), config: config("light"), before });
const update = async () =>
  (await startUpdate(appId, { automatic: false, actor: "Ada", userId: USER_1 }))
    .done;
/** The new version wrote on the data, and neither it nor the way back worked. */
async function stick(): Promise<void> {
  publish(2);
  box.at = { list: () => box.version() === "2" && boom(), restore: boom };
  await update();
  assert.equal((await last()).phase, "restoring");
  assert.equal(box.data, "mine+v2");
  assert.equal(box.running, false);
  box.at = {};
  box.calls = [];
}
const last = async () => (await db.select().from(appStoreUpdates)).at(-1)!;
const row = async () =>
  (await db.select().from(apps).where(eq(apps.id, appId)))[0]!;
const canGoBack = async () =>
  (await asOwner(() => getStoreApp(appId)))!.last!.canGoBack;
const goBackFirst = { key: "apps.store.goBackFirst" };

async function backUp(): Promise<string> {
  const run = await executeBackup(TEAM_A, "Ada", {
    backupId: null,
    kind: "app",
    databaseId: null,
    appId,
    destinationId: "dst",
    retentionCount: 5,
  });
  return run.id;
}

test("while its data is still to be put back nothing starts the App, and Go back works", async () => {
  await stick();
  assert.equal(await heldByStoreUpdate(appId), "stuck");
  const refused = (fn: () => Promise<unknown>, what: string) =>
    assert.rejects(
      asOwner(async () => fn()),
      goBackFirst,
      what,
    );
  for (const cap of [
    "deploy_apps",
    "rollback_apps",
    "control_apps",
    "configure_apps",
    "manage_env",
    "manage_domains",
    "manage_backups",
    "move_apps",
    "open_app_console",
  ] as const)
    await refused(() => requireAppCapability(appId, cap), cap);
  await asOwner(() => requireAppCapability(appId, "view_logs"));
  await refused(() => startApp(appId), "Start");
  await refused(() => customizeStoreApp(appId), "Customize");
  await refused(() => startDeployment(appId, { creator: "hook" }), "a hook");
  // As when its server could not be told to stop it.
  box.running = true;
  await refused(backUp, "a backup");
  await refused(
    () => relocateAppOffServer(appId, "x", { id: USER_1, name: "Ada" }, "why"),
    "off a removed server",
  );
  assert.equal(await rerouteApp(appId), "deferred");
  await startRows([{ kind: "app", id: appId }]);
  await db.update(apps).set({ status: "active" });
  await asOwner(() => restartServerWorkloads(SERVER_1));
  await db.update(apps).set({ status: "error" });
  const seen = new Map([[appId, [{ running: true, state: "running" }]]]);
  await reconcileAppStatusFromTelemetry(SERVER_1, seen as never);
  assert.equal((await row()).status, "error");
  assert.deepEqual(
    box.calls.filter((c) => c !== "list"),
    [],
    "its server was told nothing",
  );
  assert.equal((await installOf(db, appId)).release, 1);

  await asOwner(() => goBackStoreApp(appId));
  await until(async () => (await last()).status === "undone");
  assert.equal(box.data, "mine");
  assert.equal(box.version(), "1");
  assert.equal((await row()).compose, compose("1"));
  assert.equal(await heldByStoreUpdate(appId), null);
  await asOwner(() => requireAppCapability(appId, "deploy_apps"));
});

test("an App whose data is still to be put back can be stopped, suspended and deleted", async () => {
  await stick();
  await stopRows([{ kind: "app", id: appId }]);
  assert.equal(box.running, false);
  box.running = true;
  await db.update(apps).set({ status: "error" });
  await asOwner(() => stopApp(appId));
  assert.equal(box.running, false);
  assert.equal((await row()).status, "idle");
  assert.equal(await canGoBack(), true);
  await asOwner(() => deleteApp(appId));
  assert.equal(box.copies.size, 0);
  assert.equal(await row(), undefined);
});

test("a backup put back in its place ends it, and its older copy is not offered over it", async () => {
  await seedDestination(db, { id: "dst", kind: "s3" });
  const old = await asOwner(backUp);
  await stick();
  // As when its server went away before the old compose was written back.
  await db.update(apps).set({ compose: compose("2") });

  box.at.restore = boom;
  await assert.rejects(asOwner(() => restoreBackup(old)));
  assert.equal(await heldByStoreUpdate(appId), "stuck", "nothing is back yet");
  box.at = {};
  await asOwner(() => restoreBackup(old));
  assert.equal(await heldByStoreUpdate(appId), null);
  assert.equal(await canGoBack(), false);
  assert.equal((await last()).status, "undone");
  assert.equal((await row()).compose, compose("1"));
  assert.equal((await row()).status, "active");
  assert.equal(box.version(), "1");
  assert.equal(box.data, "mine");
  await update();
  assert.equal((await installOf(db, appId)).release, 2);
});

test("with its copy gone there is nothing to go back to, and an update is the way out", async () => {
  await stick();
  await db
    .update(appStoreUpdates)
    .set({ archiveDeletedAt: new Date().toISOString() });
  assert.equal(await heldByStoreUpdate(appId), null);
  await update();
  assert.equal((await installOf(db, appId)).release, 2);
});

const upload = async () => {
  const tar = Buffer.alloc(4096);
  tar.write("volumes/data/x", 0);
  tar.write("ustar", 257);
  const { events } = await prepareUploadRestore({
    kind: "app",
    targetId: appId,
    recoveryKey: "",
    body: new Blob([gzipSync(tar)]).stream(),
  });
  while (!(await events.next()).done);
};

test("an uploaded archive ends it too", async () => {
  await stick();
  await asOwner(upload);
  assert.equal(box.data, "uploaded");
  assert.equal(await heldByStoreUpdate(appId), null);
  assert.equal(await canGoBack(), false);
});

test("data nobody knows the release of is refused once a release had steps", async () => {
  await seedDestination(db, { id: "dst", kind: "s3" });
  publish(2);
  await update();
  const run = await asOwner(backUp);
  await db.update(backupRuns).set({ storeRelease: null });
  await asOwner(() => restoreBackup(run));
  await asOwner(upload);

  publish(3, [step]);
  await update();
  box.at.restore = () => assert.fail("the data was touched");
  const tooOld = { key: "apps.store.backupTooOld" };
  await assert.rejects(
    asOwner(() => restoreBackup(run)),
    tooOld,
  );
  await assert.rejects(asOwner(upload), tooOld);
  assert.equal((await row()).status, "active");
});
