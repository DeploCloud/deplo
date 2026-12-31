import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __resetTestDb, __setTestDb } from "../../db/client";
import {
  appStoreInstalls,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import {
  appMounts,
  apps,
  appVolumes,
} from "../../db/schema/control-plane/apps";
import { __resetQueueForTest } from "../../deploy/deploy-queue";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { fakeCatalog } from "../../templates/release-test-helpers";
import { USER_1 } from "../identity-test-helpers";
import { installOf, seedUpdate } from "./app-store-test-helpers";
import {
  compose,
  config,
  hurry,
  seedNotes,
  until,
  type Box,
} from "./box-test-helpers";
import { deleteOlderCopies, sweepStoreCopies } from "./copy";
import { startGoBack, startUpdate } from "./engine";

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
  for (const say of ["warn", "error"] as const)
    mock.method(console, say, () => {});
  ({ catalog, box, appId } = await seedNotes(db, pg));
});

const publish = (n: number, theme = "dark") =>
  catalog.put(n, { compose: compose(`${n}`), config: config(theme) });
const update = async (automatic: boolean, goOn?: () => Promise<boolean>) =>
  (await startUpdate(appId, { automatic, actor: "Ada", userId: USER_1, goOn }))
    .done;
const release = async () => (await installOf(db, appId)).release;
const updates = () => db.select().from(appStoreUpdates);

test("an App switched off or stopped after it was picked for tonight is not updated", async () => {
  publish(2);
  const refused = async (what: string) => {
    await update(true).catch(() => {});
    assert.equal((await updates()).length, 0, what);
    assert.equal(box.calls.includes("stop"), false, what);
  };
  await db.update(appStoreInstalls).set({ autoUpdate: false });
  await refused("switched off");
  await db.update(appStoreInstalls).set({ autoUpdate: true });
  await db.update(apps).set({ status: "idle" });
  await refused("stopped");
  await db.update(apps).set({ status: "active" });

  // Even while the App Store and its server are being asked.
  box.at.list = () => db.update(appStoreInstalls).set({ autoUpdate: false });
  await refused("switched off just now");
  box.at = {};
  await db.update(appStoreInstalls).set({ autoUpdate: true });
  await update(true);
  assert.equal(await release(), 2);
});

test("a chain asks before each further release, and stops when it is told to", async () => {
  for (const n of [2, 3, 4]) publish(n);
  let nights = 1;
  await update(true, async () => nights-- > 0);
  assert.equal(await release(), 3);
});

test("a chain started by hand never goes on into a release that failed here", async () => {
  publish(2);
  publish(3);
  await db.update(appStoreInstalls).set({ heldRelease: 3 });
  // The one asked for is installed, the one that failed waits for another click.
  catalog.put(2, {
    compose: compose("2"),
    config: config("dark"),
    before: [{ service: "web", command: "x", timeoutSeconds: 30 }],
  });
  await update(false);
  assert.equal(await release(), 2);
  await update(false);
  assert.equal(await release(), 3);
});

test("an App that writes to a server folder is only ever updated by hand", async () => {
  publish(2);
  await db.insert(appVolumes).values({
    appId,
    position: 0,
    volumeId: "v",
    type: "host",
    name: "",
    hostPath: "/srv/notes",
    mountPath: "/x",
    readOnly: false,
  });
  await update(true);
  assert.equal((await updates()).length, 0);
  await update(false);
  assert.equal(await release(), 2);
});

test("a file its owner saves as the update starts is never overwritten", async () => {
  publish(2, "light");
  box.at.backup = () => db.update(appMounts).set({ content: "theme=pink\n" });
  await update(false);
  const [u] = await updates();
  assert.equal(u!.status, "failed");
  assert.match(u!.error!, /busy/);
  assert.equal((await db.select().from(appMounts))[0]!.content, "theme=pink\n");
  assert.equal(await release(), 1);
  assert.equal(box.data, "mine");
});

test("a copy being deleted is offered to nobody, and one its server kept stays", async () => {
  publish(2);
  await update(false);
  const later = new Date(Date.now() + 8 * 24 * 60 * 60_000);

  let wake!: () => void;
  box.at.delete = () => new Promise<void>((r) => (wake = r));
  const sweep = sweepStoreCopies(later);
  await until(() => box.calls.includes("delete"));
  await assert.rejects(startGoBack(appId, "Ada"), {
    key: "apps.store.nothingToGoBack",
  });
  box.at.delete = () => {
    throw new Error("disk");
  };
  wake();
  await sweep;
  await db.update(appStoreUpdates).set({ archiveDeletedAt: null });

  // Its server kept it: it is there for a Go back, and for the next sweep.
  await sweepStoreCopies(later);
  assert.equal((await updates())[0]!.archiveDeletedAt, null);
});

test("a copy a Go back takes while the sweep runs is not deleted", async () => {
  const old = (id: string, minute: number) => {
    box.copies.set(id, { yaml: "", data: "", sha256: "" });
    return seedUpdate(db, appId, {
      id,
      status: "done",
      phase: null,
      objectKey: id,
      finishedAt: `2026-01-01T00:0${minute}:00.000Z`,
    });
  };
  const race = async (sweep: () => Promise<void>) => {
    await db.delete(appStoreUpdates);
    await old("first", 1);
    await old("second", 2);
    // The list is read, and the first one is being deleted.
    box.at.delete = () =>
      db
        .update(appStoreUpdates)
        .set({ status: "running", phase: "restoring" })
        .where(eq(appStoreUpdates.id, "second"));
    await sweep();
    assert.deepEqual([...box.copies.keys()], ["second"]);
  };
  await race(() => sweepStoreCopies());
  await race(async () =>
    deleteOlderCopies({ ...(await updates())[0]!, id: "third" }),
  );
});
