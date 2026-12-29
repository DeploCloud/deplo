import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import type { SlotName } from "@deplocloud/sdk/manifest";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionBadges,
  extensionDecisions,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { deployments } from "../../db/schema/control-plane/deployments";
import { servers } from "../../db/schema/control-plane/servers";
import { packDepx } from "../../extensions/depx-test-helpers";
import {
  APP_A,
  APP_B,
  asAdmin,
  DB_A,
  install,
  probeWorker,
  seedInstance,
} from "../../extensions/host/host-test-helpers";
import { stopHost } from "../../extensions/host/process";
import { runWorker } from "../../extensions/worker-run";
import {
  seedDeployment,
  seedServer,
  SERVER_1,
} from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { uninstallExtension } from "./packages";
import { listSlots } from "./slots";

const VIEWER = "user_viewer";

const depx = packDepx(
  {
    slug: "slotted",
    name: "Slotted",
    permissions: [
      "ui.slot: app.sidebar",
      "ui.slot: app.badge",
      "ui.slot: deployment.details",
      "ui.slot: database.details",
      "ui.slot: domain.badge",
      "ui.slot: server.line",
      "ui.slot: search",
    ],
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
      "app.badge": { title: "Slotted" },
      "deployment.details": { title: "Slotted" },
      "database.details": { title: "Slotted" },
      "domain.badge": { title: "Slotted" },
      "server.line": { title: "Slotted" },
      search: {
        title: "Slotted",
        actions: [
          { label: "Set", function: "slotted.set" },
          { label: "Never offered", function: "slotted.check" },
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
    "locales/en.json": JSON.stringify({
      "ui.up": "Up",
      "ui.long": "Answers, but slower than yesterday",
    }),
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
  runWithIdentity(
    { userId, teamId: TEAM_A },
    async () => (await listSlots("app.sidebar", [APP_A], lang))[APP_A] ?? [],
  );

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

const draw = (input: Record<string, unknown>) => click("slotted.set", input);
const slotOn = (slot: SlotName, ids: string[], userId = USER_1) =>
  runWithIdentity({ userId, teamId: TEAM_A }, () => listSlots(slot, ids, "en"));

test("each slot is drawn on its own resource, and goes away with it", async () => {
  await seedDeployment(db, { id: "dpl_a", appId: APP_A });
  await seedDeployment(db, { id: "dpl_b", appId: APP_B });
  await seedDatabase(db, { id: "db_b", teamId: TEAM_B });
  await seedServer(db, "srv_closed");
  await db
    .update(servers)
    .set({ allTeams: false })
    .where(eq(servers.id, "srv_closed"));
  const rows = [{ label: "Size", value: "12 MB" }];
  for (const input of [
    { slot: "deployment.details", deploymentId: "dpl_a", badge: null, rows },
    { slot: "database.details", databaseId: DB_A, badge: null, rows },
    { slot: "server.line", serverId: SERVER_1, badge: { label: "€ 11.90" } },
  ]) {
    const r = await draw(input);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await draw(input)).ok, true, "drawn again in place");
  }
  const facts = (await slotOn("deployment.details", ["dpl_a", "dpl_b"])).dpl_a;
  assert.deepEqual(facts[0].rows, [
    { label: "Size", value: "12 MB", tone: "neutral" },
  ]);
  assert.ok((await slotOn("database.details", [DB_A]))[DB_A]);
  assert.ok((await slotOn("server.line", [SERVER_1]))[SERVER_1]);
  // Another team's, and one that is not there.
  for (const input of [
    { slot: "deployment.details", deploymentId: "dpl_b", badge: null, rows },
    { slot: "database.details", databaseId: "db_b", badge: null, rows },
    { slot: "domain.badge", domainId: "dom_none", badge: { label: "Up" } },
    { slot: "server.line", serverId: "srv_closed", badge: { label: "Up" } },
  ])
    assert.equal((await draw(input)).ok, false, input.slot);
  await db.delete(deployments).where(eq(deployments.id, "dpl_a"));
  assert.equal((await db.select().from(extensionBadges)).length, 2);
});

test("a badge is cut to its room, and a slot of badges is nothing without one", async () => {
  assert.deepEqual(await slotOn("app.badge", [APP_A]), {});
  await draw({ slot: "app.badge", appId: APP_A, badge: { label: "ui.long" } });
  const [chip] = (await slotOn("app.badge", [APP_A]))[APP_A];
  assert.equal(chip.badge?.label, "Answers, but slower…");
});

test("a slot about nothing offers only functions that need no resource, and no dialog in the search", async () => {
  const [found] = (await slotOn("search", []))[""];
  assert.deepEqual(
    found.actions.map((a) => [a.label, "page" in a && a.modal]),
    [
      ["Set", false],
      ["More", false],
    ],
  );
  assert.equal(found.frame, null);
});
