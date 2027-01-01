import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps, appTraefikLabels } from "../../db/schema/control-plane/apps";
import { runWithIdentity } from "../../auth/request-context";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { startDeployment } from "../../deploy/build/deploy-start";
import { nowIso } from "../../ids";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { setAppUpload } from "./settings";
import { updateAppSource } from "./source";
import { appTraefikOverrides } from "./traefik-labels";

let db: TestDb;
let pg: PGlite;

const APP = "prj_stack";
// Whoever pasted the stack, gone since: their grants answer for nothing any more.
const GONE = "user_gone";
const STACK =
  "services:\n  web:\n    image: nginx\n    privileged: true\n    labels:\n      traefik.enable: false\n";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetQueueForTest();
  await new Promise((r) => setTimeout(r, 250));
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  __resetQueueForTest();
  __setRunnerForTest(async () => {});
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: APP, source: "compose", repo: null, compose: STACK });
  await db
    .update(apps)
    .set({ hostReachBy: GONE, traefikLabelsBy: GONE })
    .where(eq(apps.id, APP));
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const marks = async () => {
  const [row] = await db.select().from(apps).where(eq(apps.id, APP));
  return [row.compose, row.hostReachBy, row.traefikLabelsBy];
};
const deploy = () => startDeployment(APP, { creator: "Test" });
const toImage = () =>
  asOwner(() =>
    updateAppSource(APP, {
      source: "docker-image",
      repo: null,
      dockerImage: "nginx:1.27",
    }),
  );
const toUpload = () =>
  asOwner(() =>
    setAppUpload(APP, {
      id: "upl_1",
      filename: "site.tar.gz",
      path: "/tmp/site.tar.gz",
      size: 10,
      uploadedAt: nowIso(),
    }),
  );

test("leaving a pasted stack drops the grants it was saved under", async () => {
  for (const leave of [toImage, toUpload]) {
    await db
      .update(apps)
      .set({
        source: "compose",
        compose: STACK,
        dockerImage: null,
        hostReachBy: GONE,
        traefikLabelsBy: GONE,
      })
      .where(eq(apps.id, APP));
    await leave();
    assert.deepEqual(await marks(), [null, null, null]);
    assert.ok(await deploy());
  }
});

test("labels set on the App itself still answer to whoever set them", async () => {
  await db
    .insert(appTraefikLabels)
    .values({ appId: APP, key: "traefik.enable", value: "false" });
  for (const leave of [toImage, toUpload]) {
    await leave();
    assert.deepEqual(await marks(), [null, null, GONE]);
    await assert.rejects(appTraefikOverrides(APP), /no longer/);
  }
});

test("an App that left its stack before the grants were dropped deploys again", async () => {
  await db
    .update(apps)
    .set({ source: "docker-image", dockerImage: "nginx:1.27", compose: null })
    .where(eq(apps.id, APP));
  assert.equal((await appTraefikOverrides(APP)).allowTraefikLabels, false);
  assert.ok(await deploy());
});

test("a pasted stack still stops when its author lost either grant", async () => {
  await assert.rejects(appTraefikOverrides(APP), /no longer/);
  await db
    .update(apps)
    .set({ traefikLabelsBy: USER_1 })
    .where(eq(apps.id, APP));
  await assert.rejects(deploy, /gives access to the server/);
});
