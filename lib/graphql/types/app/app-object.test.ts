import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { execute, parse } from "graphql";

import { makeTestDb, type TestDb } from "../../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../../db/client";
import {
  seedIdentity,
  TEAM_A,
  USER_1,
} from "../../../data/identity-test-helpers";
import {
  seedServer,
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "../../../data/app-graph-test-helpers";
import { runWithIdentity } from "../../../auth/request-context";
import { listDeployments } from "../../../data/deployments/deployment-queries";
import { getCurrentUser } from "../../../auth/current-user";
import { reachableCapabilities } from "../../../membership";
import { schema } from "../../schema";
import type { GraphQLContext } from "../../context";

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
    truncate table projects, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});

const at = (minute: number) =>
  `2026-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;

test("every App's deployments come from one read, newest first", async () => {
  for (const id of ["prj_1", "prj_2", "prj_3"]) await seedApp(db, { id });
  await seedDeployment(db, { id: "dep_1a", appId: "prj_1", createdAt: at(1) });
  await seedDeployment(db, { id: "dep_1b", appId: "prj_1", createdAt: at(2) });
  await seedDeployment(db, { id: "dep_2a", appId: "prj_2", createdAt: at(3) });

  const identity = { userId: USER_1, teamId: TEAM_A };
  const ctx: GraphQLContext = await runWithIdentity(identity, async () => ({
    viewer: await getCurrentUser(),
    teamId: TEAM_A,
    capabilities: await reachableCapabilities(),
    via: "cookie",
    identity,
  }));
  const query = pg.query.bind(pg);
  let reads = 0;
  pg.query = ((sql: string, ...rest: unknown[]) => {
    if (/row_number\(\) over/.test(sql)) reads++;
    return (query as (...a: unknown[]) => unknown)(sql, ...rest);
  }) as typeof pg.query;
  try {
    const res = await runWithIdentity(identity, () =>
      execute({
        schema,
        document: parse("{ apps { id deployments { id } } }"),
        contextValue: ctx,
      }),
    );
    assert.equal(res.errors, undefined, JSON.stringify(res.errors));
    const apps = (
      res.data as { apps: { id: string; deployments: { id: string }[] }[] }
    ).apps;
    const byId = new Map(
      apps.map((a) => [a.id, a.deployments.map((d) => d.id)]),
    );
    assert.deepEqual(byId.get("prj_1"), ["dep_1b", "dep_1a"]);
    assert.deepEqual(byId.get("prj_2"), ["dep_2a"]);
    assert.deepEqual(byId.get("prj_3"), []);
    assert.equal(reads, 1, "three Apps, one deployments read");
  } finally {
    pg.query = query;
  }
});

test("the deployments list pages newest first", async () => {
  await seedApp(db, { id: "prj_1" });
  for (const n of [1, 2, 3])
    await seedDeployment(db, {
      id: `dep_${n}`,
      appId: "prj_1",
      createdAt: at(n),
    });
  const ids = (page: { limit?: number; offset?: number }) =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () =>
      (await listDeployments(page)).map((d) => d.id),
    );
  assert.deepEqual(await ids({ limit: 2 }), ["dep_3", "dep_2"]);
  assert.deepEqual(await ids({ limit: 2, offset: 2 }), ["dep_1"]);
});
