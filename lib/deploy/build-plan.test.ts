import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { HOST_AUDIT_CAPABILITY } from "../infra/agent-client/hello-capabilities";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import {
  serverAgentCapabilities,
  serverTeams as serverTeamsTable,
} from "../db/schema/control-plane/servers";
import { seedServerRow } from "../data/infra-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import { resolveBuildPlan } from "./build-server";
import type { Server } from "../types/server";

let db: TestDb;
let pg: PGlite;

const PANEL = "srv_panel";
const BUILDER = "srv_build";
const SPARE = "srv_spare";
const OTHER = "srv_other";
const TARGET = "srv_app";
const APP = "prj_plan";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_SERVER_IP = "10.9.0.1";
});

after(async () => {
  __resetTestDb();
  delete process.env.DEPLO_SERVER_IP;
  await pg.close();
});

let target: Server;

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table server_teams, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServerRow(db, {
    id: PANEL,
    ip: "10.9.0.1",
    host: "10.9.0.1",
    deploHost: true,
  });
  target = await seedServerRow(db, {
    id: TARGET,
    ip: "203.0.113.10",
    host: "203.0.113.10",
  });
  await seedServerRow(db, {
    id: BUILDER,
    ip: "203.0.113.11",
    host: "203.0.113.11",
    buildOnly: true,
    status: "offline",
  });
  await seedApp(db, { id: APP, serverId: TARGET, buildServerId: BUILDER });
});

const planFor = (buildServerId: string | null = BUILDER) =>
  resolveBuildPlan(
    {
      teamId: TEAM_A,
      serverId: TARGET,
      buildServerId,
      buildFallback: true,
    },
    target,
  );

test("a build server that is down hands the build to the Deplo host", async () => {
  const plan = await planFor();
  assert.deepEqual(plan.chain, [PANEL]);
  assert.equal(plan.local, true);
});

test("a fallback this team cannot reach is never asked to build", async () => {
  await seedServerRow(db, {
    id: SPARE,
    ip: "203.0.113.12",
    host: "203.0.113.12",
    buildFallback: true,
    allTeams: false,
  });
  assert.deepEqual((await planFor()).chain, [PANEL]);

  await db.insert(serverTeamsTable).values({ serverId: SPARE, teamId: TEAM_A });
  assert.deepEqual((await planFor()).chain, [PANEL, SPARE]);
});

test("a busy fallback goes last, counted from the deployments actually building", async () => {
  await seedServerRow(db, {
    id: SPARE,
    ip: "203.0.113.12",
    host: "203.0.113.12",
    buildFallback: true,
    createdAt: "2025-01-01T00:00:00.000Z",
  });
  await seedServerRow(db, {
    id: OTHER,
    ip: "203.0.113.13",
    host: "203.0.113.13",
    buildFallback: true,
  });
  await seedDeployment(db, {
    id: "dpl_busy",
    appId: APP,
    status: "building",
    serverId: TARGET,
  });
  await db
    .update(deploymentsTable)
    .set({ buildServerId: SPARE })
    .where(eq(deploymentsTable.id, "dpl_busy"));

  const chain = (await planFor()).chain;
  assert.equal(chain[0], PANEL, "the Deplo host still leads the pool");
  assert.deepEqual(
    chain.slice(1),
    [OTHER, SPARE],
    "the host already building goes last, older row or not",
  );
});

test("hosting: a refused server never builds, picked, automatic or as a fallback", async (t) => {
  const profile = Symbol.for("deplo.instance-profile");
  const slot = globalThis as unknown as Record<symbol, unknown>;
  t.after(() => delete slot[profile]);
  await pg.exec(
    `truncate table server_agent_capabilities;
     update servers set status = 'online' where id = '${BUILDER}'`,
  );
  await seedServerRow(db, {
    id: OTHER,
    ip: "203.0.113.13",
    host: "203.0.113.13",
    buildOnly: true,
    createdAt: "2030-01-01T00:00:00.000Z",
  });
  await seedServerRow(db, {
    id: SPARE,
    ip: "203.0.113.12",
    host: "203.0.113.12",
    buildFallback: true,
  });
  for (const serverId of [BUILDER, SPARE])
    await db.insert(serverAgentCapabilities).values({
      serverId,
      capability: HOST_AUDIT_CAPABILITY,
      agentVersion: "0.6.3",
      reportedAt: "2026-12-25T00:00:00.000Z",
    });

  slot[profile] = "standard";
  assert.deepEqual((await planFor(null)).chain, [BUILDER, PANEL, SPARE]);

  slot[profile] = "hosting";
  assert.deepEqual((await planFor(null)).chain, [OTHER, PANEL]);
  const pinned = await planFor();
  assert.deepEqual(pinned.chain, [PANEL]);
  assert.deepEqual(pinned.missed, { reason: "none-available", pinned: true });
});
