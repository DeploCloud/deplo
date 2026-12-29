import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { folderGrants } from "../../db/schema/control-plane/access-control";
import { folders } from "../../db/schema/control-plane/projects";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { previewRepoFramework, setAppFramework } from "./settings";
import { loadAppGraph } from "../app-graph-load";
import { effectiveFramework } from "../../apps/framework-catalog";

let db: TestDb;
let pg: PGlite;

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
      { id: "user_2", teamId: TEAM_B, role: "owner" },
      {
        id: "user_3",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view"],
      },
    ],
  });
  await seedServer(db);
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const detect = (id: string, framework: string) =>
  pg.exec(`update apps set framework = '${framework}' where id = '${id}'`);

test("an app trusts detection until someone corrects it", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await detect("prj_1", "nextjs");
  const app = (await loadAppGraph("prj_1"))!;
  assert.equal(app.framework, "nextjs");
  assert.equal(app.frameworkOverride, null);
  assert.equal(effectiveFramework(app), "nextjs");
});

test("the correction wins, and a later deploy's detection does not undo it", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await detect("prj_1", "nextjs");
  await asUser1(() => setAppFramework("prj_1", "vite"));

  const corrected = (await loadAppGraph("prj_1"))!;
  assert.equal(effectiveFramework(corrected), "vite");
  assert.equal(corrected.framework, "nextjs");

  await detect("prj_1", "nextjs");
  const afterDeploy = (await loadAppGraph("prj_1"))!;
  assert.equal(effectiveFramework(afterDeploy), "vite");
});

test("clearing the correction goes back to what Deplo detects", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await detect("prj_1", "nextjs");
  await asUser1(() => setAppFramework("prj_1", "vite"));
  await asUser1(() => setAppFramework("prj_1", null));

  const app = (await loadAppGraph("prj_1"))!;
  assert.equal(app.frameworkOverride, null);
  assert.equal(effectiveFramework(app), "nextjs");
});

test("a framework id the catalog doesn't know is refused, not stored", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await assert.rejects(
    () => asUser1(() => setAppFramework("prj_1", "laravel")),
    /Unknown framework/,
  );
  assert.equal((await loadAppGraph("prj_1"))?.frameworkOverride, null);
});

test("another team's app cannot be corrected", async () => {
  await seedApp(db, { id: "prj_other", teamId: TEAM_B });
  await assert.rejects(
    () => asUser1(() => setAppFramework("prj_other", "vite")),
    /not found/i,
  );
  assert.equal((await loadAppGraph("prj_other"))?.frameworkOverride, null);
});

test("the wizard reads a repository for Railpack and Detect automatically, never for a Dockerfile or Compose app", async () => {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string | URL) => {
    asked.push(String(url));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  try {
    for (const [buildMethod, reads] of [
      ["auto", true],
      ["railpack", true],
      ["nixpacks", true],
      ["dockerfile", false],
      ["compose", false],
      ["buildah", false],
    ] as const) {
      asked.length = 0;
      await asUser1(() =>
        previewRepoFramework({ repo: `acme/${buildMethod}`, buildMethod }),
      );
      assert.equal(asked.length > 0, reads, buildMethod);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("someone who creates Apps in one folder only gets the wizard's reading too", async () => {
  const read = () =>
    runWithIdentity({ userId: "user_3", teamId: TEAM_A }, () =>
      previewRepoFramework({ repo: "acme/web", buildMethod: "dockerfile" }),
    );
  await assert.rejects(read, /permission/);

  await db.insert(folders).values({
    id: "fld_1",
    teamId: TEAM_A,
    name: "Prod",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await db
    .insert(folderGrants)
    .values({ folderId: "fld_1", userId: "user_3", capability: "create_apps" });
  assert.equal((await read()).framework, null);
});
