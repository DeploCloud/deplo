import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionBadges,
  extensionDecisions,
  extensionInstallations,
} from "../db/schema/control-plane/extensions";
import { packDepx } from "../extensions/depx-test-helpers";
import {
  APP_A,
  APP_B,
  asAdmin,
  install,
  probeWorker,
  seedInstance,
} from "../extensions/host/host-test-helpers";
import { stopHost } from "../extensions/host/process";
import { runWorker } from "../extensions/worker-run";
import { TEAM_A, USER_1 } from "./identity-test-helpers";
import { uninstallExtension } from "./extension-packages";
import { listAppSlots } from "./extension-slots";

const VIEWER = "user_viewer";

const depx = packDepx(
  {
    slug: "slotted",
    name: "Slotted",
    permissions: ["ui.slot: app.sidebar"],
    user_permissions: [
      {
        name: "ext.slotted.check",
        label: "Check",
        reach: "resource",
        defaults: { owner: true, member: true, viewer: false },
      },
    ],
    actions: {
      "slotted.set": "view",
      "slotted.break": "view",
      "slotted.check": {
        permission: "ext.slotted.check",
        resource: { app: "appId" },
      },
      "slotted.other": {
        permission: "ext.slotted.check",
        resource: { app: "target" },
      },
    },
    slots: {
      "app.sidebar": {
        title: "Slotted",
        page: "/",
        actions: [
          { label: "Check", function: "slotted.check", sensitive: true },
          { label: "Never offered", function: "slotted.other" },
          { label: "More", page: "/more", modal: true },
        ],
      },
    },
    ui: {
      entry: "dist/index.mjs",
      pages: [
        { path: "/", title: "Home" },
        { path: "/more", title: "More" },
      ],
    },
    worker: probeWorker(5_000),
  },
  `export const functions = {
    "slotted.set": async (input) => globalThis.__deplo.call("ui.slot", input),
    "slotted.break": () => { throw new Error("broken"); },
  };`,
  {
    "dist/index.mjs": "document.body.textContent = 'hi';\n",
    "locales/en.json": JSON.stringify({ "ui.up": "Up" }),
    "locales/it.json": JSON.stringify({
      "ui.up": "Attiva",
      "slots.app.sidebar.title": "Controlli",
      "slots.app.sidebar.slotted.check": "Controlla",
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

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db, [
    { id: VIEWER, teamId: TEAM_A, role: "viewer", capabilities: ["view"] },
  ]);
  id = await install(depx);
});

const click = (fn: string, input: unknown = {}) =>
  runWorker(
    id,
    { group: "functions", name: fn },
    { trigger: "ui", teamId: TEAM_A, userId: USER_1, input },
  );

const badge = (appId: string, label: string | null) =>
  click("slotted.set", {
    slot: "app.sidebar",
    appId,
    badge: label && { label, tone: "success" },
  });

const slotsOf = (userId: string, lang = "en") =>
  runWithIdentity({ userId, teamId: TEAM_A }, () => listAppSlots(APP_A, lang));

test("a badge is drawn in each person's language, changed in place and taken away", async () => {
  assert.equal((await badge(APP_A, "ui.up")).ok, true);
  assert.equal((await badge(APP_A, "ui.up")).ok, true);
  assert.deepEqual((await slotsOf(USER_1))[0].badge, {
    label: "Up",
    tone: "success",
  });
  const [it] = await slotsOf(USER_1, "it");
  assert.deepEqual(
    [it.title, it.badge?.label, it.actions[0].label],
    ["Controlli", "Attiva", "Controlla"],
  );
  const [logged] = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "ui.slot: app.sidebar"));
  assert.deepEqual([logged.teamId, logged.target], [TEAM_A, APP_A]);
  assert.equal((await badge(APP_A, null)).ok, true);
  assert.equal((await slotsOf(USER_1))[0].badge, null);
});

test("an app the person cannot reach, or none at all, gets no badge", async () => {
  // Someone else's team: the Judge says no before the app is looked for.
  const other = await badge(APP_B, "Up");
  assert.equal(!other.ok && other.code, "FORBIDDEN");
  const none = await badge("prj_none", "Up");
  assert.match(none.ok ? "" : none.message, /No such app/);
  assert.equal((await db.select().from(extensionBadges)).length, 0);
});

test("only what the person may click is offered", async () => {
  const [mine] = await slotsOf(USER_1);
  assert.equal(mine.page?.href, "/extensions/slotted");
  assert.deepEqual(
    mine.actions.map((a) => [a.label, "fn" in a ? a.sensitive : a.modal]),
    [
      ["Check", true],
      ["More", true],
    ],
  );
  assert.ok(mine.frame);
  const [theirs] = await slotsOf(VIEWER);
  assert.deepEqual(
    theirs.actions.map((a) => a.label),
    ["More"],
  );
});

test("a failing, paused or uninstalled extension draws nothing", async () => {
  await badge(APP_A, "Up");
  await click("slotted.break");
  assert.deepEqual(await slotsOf(USER_1), []);
  await badge(APP_A, "Up");
  assert.equal((await slotsOf(USER_1)).length, 1);
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() + 60_000).toISOString() })
    .where(eq(extensionInstallations.id, id));
  assert.deepEqual(await slotsOf(USER_1), []);
  await asAdmin(() => uninstallExtension(id, { deleteData: true }));
  assert.equal((await db.select().from(extensionBadges)).length, 0);
});
