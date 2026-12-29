import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { appMounts as appMountsTable } from "../../db/schema/control-plane/apps";
import { pendingTeardowns as pendingTeardownsTable } from "../../db/schema/control-plane/deployments";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { createApp } from "./create";
import { updateAppSource } from "./source";
import { dropTeardown } from "../teardown-queue";

let db: TestDb;
let pg: PGlite;

const T0 = "2026-01-01T00:00:00.000Z";
const COMPOSE = "services:\n  web:\n    image: nginx:1.27\n";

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
    truncate table pending_teardowns, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db);
});

const asOtherTeam = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: "user_2", teamId: TEAM_B }, fn);

test("a deploy key awaiting teardown keeps its slug taken, previews included", async () => {
  await db.insert(pendingTeardownsTable).values([
    {
      id: "ptd_1",
      serverId: SERVER_1,
      deployKey: "shop",
      projectLabel: "prj_gone",
      label: "shop",
      teamId: TEAM_A,
      nextAttemptAt: T0,
      createdAt: T0,
    },
    {
      id: "ptd_2",
      serverId: SERVER_1,
      deployKey: "store__pr-3",
      projectLabel: "prj_gone2",
      label: "store",
      teamId: TEAM_A,
      nextAttemptAt: T0,
      createdAt: T0,
    },
  ]);
  const shop = await asOtherTeam(() =>
    createApp({
      name: "shop",
      source: "compose",
      repo: null,
      compose: COMPOSE,
      deploy: false,
    }),
  );
  assert.equal(shop.slug, "shop-1");
  const store = await asOtherTeam(() =>
    createApp({
      name: "store",
      source: "compose",
      repo: null,
      compose: "services:\n  store:\n    image: nginx:1.27\n",
      deploy: false,
    }),
  );
  assert.equal(store.slug, "store-1");
});

test("a config file's path stays inside the app's files and is never the env-file", async () => {
  const withMount = (filePath: string) => {
    const name = `cfg-${Math.random().toString(36).slice(2, 8)}`;
    return asOtherTeam(() =>
      createApp({
        name,
        source: "compose",
        repo: null,
        compose: `services:\n  ${name}:\n    image: nginx:1.27\n`,
        deploy: false,
        mounts: [{ filePath, content: "x" }],
      }),
    );
  };
  for (const bad of [
    "../x.conf",
    "/../x.conf",
    ".env",
    "/.env",
    "a:b",
    "a$b",
    "",
  ])
    await assert.rejects(() => withMount(bad), /config file|\.env/, bad);
  const stored = async (filePath: string) => {
    const app = await withMount(filePath);
    const rows = await db
      .select({ filePath: appMountsTable.filePath })
      .from(appMountsTable)
      .where(eq(appMountsTable.appId, app.id));
    return rows.map((r) => r.filePath);
  };
  assert.deepEqual(await stored("./conf/nginx.conf"), ["conf/nginx.conf"]);
  assert.deepEqual(await stored("/etc/nginx/nginx.conf"), [
    "etc/nginx/nginx.conf",
  ]);
});

test("a queued teardown of a key is dropped when that stack lands on the host again", async () => {
  await db.insert(pendingTeardownsTable).values({
    id: "ptd_stale",
    serverId: SERVER_1,
    deployKey: "shop",
    projectLabel: "prj_shop",
    label: "shop",
    teamId: TEAM_A,
    nextAttemptAt: T0,
    createdAt: T0,
  });
  await dropTeardown(SERVER_1, "shop");
  assert.equal((await db.select().from(pendingTeardownsTable)).length, 0);
});

test("no App gets a slug whose networks would read as a team's, an Environment's or a preview's", async () => {
  for (const [name, slug] of [
    ["Team Site", "app-team-site"],
    ["env", "app-env"],
    ["Preview web", "app-preview-web"],
    ["Teamwork", "teamwork"],
  ]) {
    const app = await asOtherTeam(() =>
      createApp({
        name: name!,
        source: "compose",
        repo: null,
        compose: COMPOSE.replace("web", `${slug}-web`),
        deploy: false,
      }),
    );
    assert.equal(app.slug, slug);
  }
});

test("an App that already has such a slug cannot save a network named like another team's", async () => {
  await seedApp(db, {
    id: "prj_team",
    slug: "team-team",
    teamId: TEAM_B,
    source: "compose",
    compose: COMPOSE,
  });
  await assert.rejects(
    asOtherTeam(() =>
      updateAppSource("prj_team", {
        source: "compose",
        repo: null,
        compose: `${COMPOSE}    networks: [0a1b2c3d4e5f6071]\nnetworks:\n  0a1b2c3d4e5f6071: {}\n`,
      } as Parameters<typeof updateAppSource>[1]),
    ),
    /belongs to another team or App/,
  );
});

test("an App that already has such a network still moves on a standard Deplo, not with the hosting profile", async () => {
  const slot = globalThis as Record<symbol, unknown>;
  const PROFILE = Symbol.for("deplo.instance-profile");
  const compose = `${COMPOSE}    networks: [0a1b2c3d4e5f6071]\nnetworks:\n  0a1b2c3d4e5f6071: {}\n`;
  await seedApp(db, {
    id: "prj_team",
    slug: "team-team",
    teamId: TEAM_B,
    source: "compose",
    compose,
  });
  const save = () =>
    asOtherTeam(() =>
      updateAppSource("prj_team", {
        source: "compose",
        repo: null,
        dockerImage: null,
        compose,
      }),
    );
  try {
    slot[PROFILE] = "hosting";
    await assert.rejects(save(), /belongs to another team or App/);
    slot[PROFILE] = "standard";
    await save();
  } finally {
    slot[PROFILE] = undefined;
  }
});
