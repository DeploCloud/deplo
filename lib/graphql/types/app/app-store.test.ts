import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { execute, parse } from "graphql";

import { runWithIdentity } from "../../../auth/request-context";
import { getCurrentUser } from "../../../auth/current-user";
import { __resetTestDb, __setTestDb } from "../../../db/client";
import { makeTestDb, type TestDb } from "../../../db/test-harness";
import { encryptSecret } from "../../../crypto";
import { appVolumes } from "../../../db/schema/control-plane/apps";
import { envVars } from "../../../db/schema/control-plane/env-vars";
import { runWithLocale } from "../../../i18n/request-locale";
import { translateError } from "../../../i18n/user-error";
import { reachableCapabilities } from "../../../membership";
import { fakeCatalog } from "../../../templates/release-test-helpers";
import {
  installOf,
  seedInstall,
  seedUpdate,
} from "../../../data/app-store/app-store-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../../../data/app-graph-test-helpers";
import { seedDatabase } from "../../../data/backup-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../../../data/identity-test-helpers";
import { schema } from "../../schema";
import type { GraphQLContext } from "../../context";

let db: TestDb;
let pg: PGlite;
let catalog: ReturnType<typeof fakeCatalog>;

const VIEWER = "user_viewer";
const APP = "prj_notes";
const STEP = { service: "web", command: "true", timeoutSeconds: 60 };
const compose = (tag: number) =>
  `services:\n  web:\n    image: acme/notes:${tag}\n`;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "member", capabilities: ["view"] },
    ],
  });
  await seedServer(db);
  await seedApp(db, {
    id: APP,
    slug: "notes",
    source: "compose",
    compose: compose(1),
  });
  catalog = fakeCatalog();
  catalog.install();
  catalog.put(1, { compose: compose(1) });
});

async function ask(source: string, userId = USER_1) {
  const identity = { userId, teamId: TEAM_A };
  return runWithIdentity(identity, async () => {
    const contextValue: GraphQLContext = {
      viewer: await getCurrentUser(),
      teamId: TEAM_A,
      capabilities: await reachableCapabilities(),
      via: "cookie",
      identity,
    };
    const res = await execute({
      schema,
      document: parse(source),
      contextValue,
    });
    return {
      data: JSON.parse(JSON.stringify(res.data ?? null)),
      error: res.errors?.[0]?.message ?? null,
    };
  });
}
const STORE = `store {
  templateSlug variantSlug release version autoUpdate
  next { release version publishedAt security needsYou message autoFrom }
  nextBlocked notCopied
  last { id status phase fromVersion toVersion error automatic startedAt finishedAt canGoBack }
} storeMatch { templateSlug variantSlug release version } compose`;
const read = async (userId?: string) => {
  const { data, error } = await ask(
    `{ app(slug: "notes") { ${STORE} } }`,
    userId,
  );
  assert.equal(error, null);
  return data.app;
};
const mutate = (name: string, userId?: string) =>
  ask(`mutation { ${name}(id: "${APP}") { id } }`, userId);
const setAuto = (on: boolean, userId?: string) =>
  ask(
    `mutation { updateAppSettings(id: "${APP}", input: { storeAutoUpdate: ${on} }) { id } }`,
    userId,
  );

test("an App of its team's own says which release it runs, and shows its compose", async () => {
  catalog.put(2, { compose: compose(1), version: "1.0.1" });
  const app = await read();
  assert.equal(app.store, null);
  assert.equal(app.compose, compose(1));
  assert.deepEqual(app.storeMatch, {
    templateSlug: "notes",
    variantSlug: "default",
    release: 1,
    version: "1.0.0",
  });
});

test("an App whose compose was changed, or an App Store that is silent, matches nothing", async () => {
  await pg.query("update apps set compose = $1 where id = $2", [
    `${compose(1)}    ports: ["80:80"]\n`,
    APP,
  ]);
  assert.equal((await read()).storeMatch, null);
  await pg.query("update apps set compose = $1 where id = $2", [
    compose(1),
    APP,
  ]);
  catalog.state.down = true;
  catalog.forget();
  assert.equal((await read()).storeMatch, null);
});

test("an App that follows the App Store hides its compose and says what comes next", async () => {
  await seedInstall(db, APP);
  assert.deepEqual(await read(), {
    store: {
      templateSlug: "notes",
      variantSlug: "default",
      release: 1,
      version: "1.0.0",
      autoUpdate: true,
      next: null,
      nextBlocked: null,
      notCopied: null,
      last: null,
    },
    storeMatch: null,
    compose: null,
  });

  catalog.put(2, { compose: compose(2), security: true });
  catalog.put(3, {
    compose: compose(3),
    publishedAt: "2026-02-01T00:00:00.000Z",
  });
  assert.deepEqual((await read()).store.next, {
    release: 2,
    version: "2.0.0",
    publishedAt: "2026-01-01T00:00:00.000Z",
    security: true,
    needsYou: false,
    message: null,
    autoFrom: "2026-01-01T00:00:00.000Z",
  });
  const { error } = await ask(`mutation { renderComposeStack(id: "${APP}") }`);
  assert.match(error!, /isn't shown/);
});

test("what a person has to know first is in their language, and nothing is promised by itself", async () => {
  await seedInstall(db, APP);
  catalog.put(2, { compose: compose(2), auto: false });
  const next = (await runWithLocale("it", () => read())).store.next;
  assert.equal(next.needsYou, true);
  assert.equal(next.message, "Read this (it)");
  assert.equal(next.autoFrom, null);

  catalog.put(2, { compose: compose(2) });
  await seedInstallAgain({ heldRelease: 2 });
  assert.equal((await read()).store.next.autoFrom, null, "held back");
  await seedInstallAgain({ autoUpdate: false });
  assert.equal((await read()).store.next.autoFrom, null, "switched off");
});

const seedInstallAgain = async (over: Parameters<typeof seedInstall>[2]) => {
  await pg.exec("truncate table app_store_installs");
  await seedInstall(db, APP, over);
};

test("the last update says whether there is a way back", async () => {
  await seedInstall(db, APP, {
    release: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const done = {
    status: "done",
    phase: null,
    objectKey: "store-updates/x",
    startedAt: "2026-01-02T00:00:00.000Z",
    finishedAt: "2026-01-02T00:01:00.000Z",
  };
  const back = async () => (await read()).store.last.canGoBack;
  await seedUpdate(db, APP, done);
  assert.deepEqual((await read()).store.last, {
    id: `supd_${APP}`,
    status: "done",
    phase: null,
    fromVersion: "1.0.0",
    toVersion: "2.0.0",
    error: null,
    automatic: false,
    startedAt: done.startedAt,
    finishedAt: done.finishedAt,
    canGoBack: true,
  });
  await pg.exec("update app_store_updates set archive_deleted_at = now()");
  assert.equal(await back(), false, "its copy is gone");
  await pg.exec(
    "update app_store_updates set archive_deleted_at = null, status = 'failed'",
  );
  assert.equal(await back(), false, "it was put back already");
  await pg.exec(
    "update app_store_updates set error = 'This App is already up to date.'",
  );
  assert.equal(
    (await runWithLocale("it", () => read())).store.last.error,
    translateError("it", "apps.store.upToDate"),
  );
  await pg.exec("update app_store_updates set phase = 'restoring'");
  assert.equal(await back(), true, "its data could not be put back yet");
  await pg.exec(
    "update app_store_updates set started_at = '2025-01-01T00:00:00Z'",
  );
  assert.equal((await read()).store.last, null, "from before it was followed");
});

test("Customize hands the App over as it is, and following it again needs a match", async () => {
  await seedInstall(db, APP);
  assert.equal((await mutate("customizeStoreApp")).error, null);
  assert.equal(await installOf(db, APP), undefined);
  assert.equal((await read()).compose, compose(1));

  assert.equal((await mutate("manageStoreApp")).error, null);
  const install = await installOf(db, APP);
  assert.equal(install.release, 1);
  assert.equal(install.autoUpdate, true);

  await mutate("customizeStoreApp");
  await pg.exec("update apps set compose = compose || '# mine'");
  assert.match((await mutate("manageStoreApp")).error!, /isn't an unchanged/);
});

test("automatic updates are switched per App", async () => {
  assert.match((await setAuto(false)).error!, /doesn't keep/);
  await seedInstall(db, APP);
  await setAuto(false);
  assert.equal((await installOf(db, APP)).autoUpdate, false);
  assert.equal((await setAuto(true)).error, null);
  assert.equal((await installOf(db, APP)).autoUpdate, true);
});

test("each of the five asks for its own permission, and stays in its team", async () => {
  await seedInstall(db, APP);
  const all: [string, (userId?: string) => ReturnType<typeof ask>][] = [
    ...[
      "updateStoreApp",
      "goBackStoreApp",
      "customizeStoreApp",
      "manageStoreApp",
    ].map((name): [string, (userId?: string) => ReturnType<typeof ask>] => [
      name,
      (userId) => mutate(name, userId),
    ]),
    ["storeAutoUpdate", (userId) => setAuto(false, userId)],
  ];
  for (const [name, call] of all) assert.ok((await call(VIEWER)).error, name);
  await pg.query("update apps set team_id = $1 where id = $2", [TEAM_B, APP]);
  for (const [name, call] of all)
    assert.ok((await call()).error, `${name} on another team's App`);
  assert.equal((await installOf(db, APP)).autoUpdate, true);
});

test("Update and Go back are refused when there is nothing to do", async () => {
  assert.match((await mutate("updateStoreApp")).error!, /doesn't keep/);
  await seedInstall(db, APP);
  assert.match((await mutate("updateStoreApp")).error!, /already up to date/);
  assert.match((await mutate("goBackStoreApp")).error!, /no copy/);
});

test("a version missing in between stops the update, one missing from the list does not", async () => {
  await seedInstall(db, APP);
  catalog.put(3, { compose: compose(3) });
  const blocked = async () => {
    const { next, nextBlocked } = (await read()).store;
    assert.equal(next, null);
    return nextBlocked;
  };
  assert.equal(await blocked(), "missing");
  assert.match((await mutate("updateStoreApp")).error!, /missing a version/);
  catalog.state.down = true;
  catalog.forget();
  assert.equal(await blocked(), "silent");
  catalog.state.down = false;
  catalog.forget();
  catalog.put(2, { compose: compose(2), before: [STEP] });
  assert.equal((await read()).store.next.release, 2, "its steps come first");

  catalog.numbers.length = 0;
  catalog.forget();
  const { store } = await read();
  assert.equal(store.next, null);
  assert.equal(store.version, "1.0.0");
  assert.match((await mutate("updateStoreApp")).error!, /already up to date/);
});

test("a version for a newer Deplo is no reason to call the App up to date", async () => {
  await seedInstall(db, APP);
  catalog.put(2, { compose: compose(2), minDeplo: "99.0.0" });
  const { next, nextBlocked } = (await read()).store;
  assert.equal(next, null);
  assert.equal(nextBlocked, "needs_newer_deplo");
  assert.match((await mutate("updateStoreApp")).error!, /needs a newer/);
});

test("an App that writes outside its copy is never updated by itself, and says where", async () => {
  await seedInstall(db, APP);
  catalog.put(2, { compose: compose(2) });
  assert.notEqual((await read()).store.next.autoFrom, null);
  await seedDatabase(db, { id: "db_1", name: "shop" });
  const now = new Date().toISOString();
  await db.insert(envVars).values({
    id: "env_db",
    appId: APP,
    key: "DATABASE_URL",
    valueEnc: encryptSecret("postgres://u:p@db-shop:5432/shop"),
    type: "secret",
    createdAt: now,
    updatedAt: now,
  });
  const volume = {
    appId: APP,
    name: "",
    type: "host",
    mountPath: "/x",
    readOnly: false,
  };
  await db.insert(appVolumes).values([
    { ...volume, volumeId: "v1", position: 0, hostPath: "/srv/notes" },
    {
      ...volume,
      volumeId: "v2",
      position: 1,
      hostPath: "/srv/ro",
      readOnly: true,
    },
  ]);
  const { store } = await read();
  assert.deepEqual(store.notCopied, ["shop", "/srv/notes"]);
  assert.equal(store.next.release, 2);
  assert.equal(store.next.autoFrom, null);
});

test("the App Store's list says which Apps Deplo keeps updated", async () => {
  const { latestStoreReleases } = await import("../../../templates/releases");
  catalog.put(2, { compose: compose(2) }, catalog.stranger().privateKey);
  assert.equal((await latestStoreReleases()).size, 0, "unproven: not promised");
  catalog.put(2, { compose: compose(2) });
  assert.equal((await latestStoreReleases()).get("notes/default")?.release, 2);
});
