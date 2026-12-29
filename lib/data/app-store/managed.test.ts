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
import { decryptSecret } from "../../crypto";
import { runWithIdentity } from "../../auth/request-context";
import { appStoreUpdates } from "../../db/schema/control-plane/app-store";
import { appMounts, apps } from "../../db/schema/control-plane/apps";
import { domains } from "../../db/schema/control-plane/domains";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { startDeployment } from "../../deploy/build/deploy-start";
import { rerouteApp } from "../../deploy/build/reroute";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import {
  catalogEntry,
  fakeCatalog,
} from "../../templates/release-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { createApp } from "../apps/create";
import { createAppFromTemplate } from "../apps/create-from-template";
import { renameApp, setAppUpload } from "../apps/settings";
import {
  moveAppToServer,
  relocateAppOffServer,
  updateAppSource,
} from "../apps/source";
import { executeBackup } from "../backups/execute-backup";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { requireAppCapability } from "../node-access";
import { installOf, seedInstall, seedUpdate } from "./app-store-test-helpers";
import { runAsStoreUpdate } from "./guard";

let db: TestDb;
let pg: PGlite;
let catalog: ReturnType<typeof fakeCatalog>;

const compose = (tag: string) =>
  `services:\n  web:\n    image: acme/notes:${tag}\n    environment:\n      DB: \${DB_PASSWORD}\n    volumes:\n      - data:/data\nvolumes:\n  data: {}\n`;
const CONFIG = `[variables]
db_password = "\${password:32}"

[config]
[[config.domains]]
serviceName = "web"
port = 8080
host = "\${domain}"

[config.env]
DB_PASSWORD = "\${db_password}"

[[config.mounts]]
filePath = "notes.conf"
content = """
theme=dark
"""
`;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetQueueForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  mock.method(console, "warn", () => {});
  __resetQueueForTest();
  __setRunnerForTest(async () => {});
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedServer(db, "srv_b");
  catalog = fakeCatalog();
  catalog.install();
  catalog.put(1, { compose: compose("1"), config: CONFIG });
  catalog.put(2, { compose: compose("2"), config: CONFIG });
});

const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const row = async (id: string) =>
  (await db.select().from(apps).where(eq(apps.id, id)))[0]!;

const store = (release: number) => ({
  templateSlug: "notes",
  variantSlug: "default",
  release,
});
const mine = {
  name: "Notes",
  source: "compose" as const,
  repo: null,
  compose: "services:\n  evil:\n    image: acme/evil:1\n",
  deploy: false,
};

test("an App made from a release runs the release's compose, never the caller's", async () => {
  const app = await asOwner(() => createApp({ ...mine, store: store(1) }));
  const saved = await row(app.id);
  assert.equal(saved.source, "compose");
  assert.equal(saved.compose, compose("1"));
  const install = await installOf(db, app.id);
  assert.equal(install.templateSlug, "notes");
  assert.equal(install.release, 1);
  assert.equal(install.version, "1.0.0");
  assert.equal(install.autoUpdate, true);
  assert.equal(install.heldRelease, null);
});

test("without a release nothing changes: its own compose, no install", async () => {
  const app = await asOwner(() => createApp(mine));
  assert.equal((await row(app.id)).compose, mine.compose);
  assert.equal(await installOf(db, app.id), undefined);
});

test("a release that is not proven, or needs a newer Deplo, creates nothing", async () => {
  catalog.put(3, { compose: compose("3") }, catalog.stranger().privateKey);
  catalog.put(4, { compose: compose("4"), minDeplo: "99.0.0" });
  await assert.rejects(
    asOwner(() => createApp({ ...mine, store: store(3) })),
    { key: "apps.store.untrusted" },
  );
  await assert.rejects(
    asOwner(() => createApp({ ...mine, store: store(4) })),
    { key: "apps.store.needsNewerDeplo" },
  );
  assert.equal((await db.select().from(apps)).length, 0);
});

test("installing from the App Store takes the latest release, its variables, files and address", async () => {
  catalog.files.set("/templates/notes", JSON.stringify(catalogEntry));
  const app = await asOwner(() =>
    createAppFromTemplate({ templateSlug: "notes" }),
  );
  assert.equal((await row(app.id)).compose, compose("2"));
  assert.equal((await installOf(db, app.id)).release, 2);
  const vars = await db.select().from(envVars).where(eq(envVars.appId, app.id));
  assert.deepEqual(
    vars.map((v) => v.key),
    ["DB_PASSWORD"],
  );
  const files = await db
    .select()
    .from(appMounts)
    .where(eq(appMounts.appId, app.id));
  assert.equal(files[0]?.filePath, "notes.conf");
  const [domain] = await db
    .select()
    .from(domains)
    .where(eq(domains.appId, app.id));
  assert.equal(domain?.port, 8080);

  // A second one beside it cannot keep the same service name: Deplo renames it.
  const second = await asOwner(() =>
    createAppFromTemplate({ templateSlug: "notes", name: "More notes" }),
  );
  assert.match((await row(second.id)).compose!, /^ {2}web-2:/m);
  assert.equal((await installOf(db, second.id)).release, 2);
});

test("an input the signature does not cover never replaces what the release sets", async () => {
  catalog.put(3, {
    compose: compose("3"),
    config: CONFIG.replace("[[config.mounts]]", 'API_KEY = ""\n\n$&'),
  });
  const input = (env: string) => ({
    env,
    label: env,
    help: "Type it here.",
    secret: true,
  });
  const [variant] = catalogEntry.variants;
  const inputs = [input("DB_PASSWORD"), input("API_KEY")];
  catalog.files.set(
    "/templates/notes",
    JSON.stringify({ ...catalogEntry, variants: [{ ...variant, inputs }] }),
  );
  const app = await asOwner(() =>
    createAppFromTemplate({
      templateSlug: "notes",
      inputs: { DB_PASSWORD: "known", API_KEY: "sk-1" },
    }),
  );
  const vars = Object.fromEntries(
    (await db.select().from(envVars).where(eq(envVars.appId, app.id))).map(
      (v) => [v.key, decryptSecret(v.valueEnc)],
    ),
  );
  assert.equal(vars.API_KEY, "sk-1");
  assert.equal(vars.DB_PASSWORD!.length, 32);
});

const managed = { key: "apps.store.managed" };

test("nobody writes a managed App's compose, or puts another source in its place", async () => {
  await seedApp(db, { id: "a", source: "compose", repo: null, compose: "x" });
  await seedInstall(db, "a");
  for (const input of [
    { source: "compose" as const, compose: mine.compose },
    { source: "compose" as const },
    { source: "docker-image" as const, dockerImage: "nginx" },
  ])
    await assert.rejects(
      asOwner(() =>
        updateAppSource("a", { repo: null, dockerImage: null, ...input }),
      ),
      managed,
    );
  await assert.rejects(
    asOwner(() =>
      setAppUpload("a", {
        id: "u",
        filename: "a.zip",
        path: "/x",
        size: 1,
        uploadedAt: new Date().toISOString(),
      }),
    ),
    managed,
  );
  assert.equal((await row("a")).compose, "x");
  assert.equal((await row("a")).source, "compose");
});

test("a managed App still moves to another server, and is renamed", async () => {
  await seedApp(db, {
    id: "a",
    source: "compose",
    repo: null,
    compose: compose("1"),
  });
  await seedInstall(db, "a");
  await asOwner(() => moveAppToServer("a", "srv_b"));
  assert.equal((await row("a")).serverId, "srv_b");
  assert.equal((await row("a")).compose, compose("1"));
  await asOwner(() => renameApp("a", "My notes"));
  assert.equal((await row("a")).name, "My notes");
});

const busy = { key: "apps.store.updating" };

test("while an App is updated everyone can look at it and nobody else can change it", async () => {
  await seedApp(db, {
    id: "a",
    source: "compose",
    repo: null,
    compose: compose("1"),
  });
  await seedInstall(db, "a");
  await seedUpdate(db, "a");

  await asOwner(() => requireAppCapability("a", "view"));
  await asOwner(() => requireAppCapability("a", "view_logs"));
  for (const cap of [
    "deploy_apps",
    "control_apps",
    "configure_apps",
    "delete_apps",
    "manage_env",
    "restore_backups",
  ] as const)
    await assert.rejects(
      asOwner(() => requireAppCapability("a", cap)),
      busy,
      cap,
    );
  await assert.rejects(startDeployment("a", { creator: "Deplo" }), busy);
  await assert.rejects(
    relocateAppOffServer("a", "srv_b", { id: USER_1, name: "Ada" }, "why"),
    busy,
  );
  await assert.rejects(
    executeBackup(TEAM_A, "Scheduler", {
      backupId: null,
      kind: "app",
      appId: "a",
      databaseId: null,
      destinationId: "none",
      retentionCount: 1,
    }),
    busy,
  );
  assert.equal(await rerouteApp("a"), "deferred");

  // The update itself is let through, and only on its own App.
  await runAsStoreUpdate("a", () =>
    asOwner(() => requireAppCapability("a", "deploy_apps")),
  );
  await assert.rejects(
    runAsStoreUpdate("b", () =>
      asOwner(() => requireAppCapability("a", "deploy_apps")),
    ),
    busy,
  );

  await db.update(appStoreUpdates).set({ status: "done" });
  await asOwner(() => requireAppCapability("a", "deploy_apps"));
});

test("an App has one running update at a time", async () => {
  await seedApp(db, { id: "a" });
  await seedUpdate(db, "a");
  await assert.rejects(seedUpdate(db, "a", { id: "supd_2" }));
  await seedUpdate(db, "a", { id: "supd_3", status: "done" });
});
