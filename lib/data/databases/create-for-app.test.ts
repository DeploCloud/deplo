import { describe, test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  environments as environmentsTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { settleProvisioning } from "../backup-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { listEnv } from "../env";
import { TRUNCATE } from "./databases-test-helpers";
import { appNewDatabase, createDatabaseForApp } from "./create-for-app";

const NO_REVEAL = "user_no_reveal";
const T0 = "2026-01-01T00:00:00.000Z";
const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

describe("a database created from an app", () => {
  let db: TestDb;
  let pg: PGlite;

  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
  });

  after(async () => {
    await settleProvisioning(db);
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    await settleProvisioning(db);
    await pg.exec(TRUNCATE);
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner" },
        { id: "user_2", teamId: TEAM_B, role: "owner" },
        {
          id: NO_REVEAL,
          teamId: TEAM_A,
          role: "member",
          capabilities: ["view", "manage_env", "create_databases"],
        },
      ],
    });
    await seedServer(db);
    await seedServer(db, "srv_2", { provisioned: true });
    await db.insert(projectsTable).values({
      id: "prc_1",
      teamId: TEAM_A,
      name: "Shop",
      slug: "shop",
      position: 0,
      createdAt: T0,
      updatedAt: T0,
    } as never);
    await db.insert(environmentsTable).values({
      id: "environ_production",
      projectId: "prc_1",
      name: "Production",
      slug: "production",
      kind: "production",
      isDefault: true,
      position: 0,
      createdAt: T0,
      updatedAt: T0,
    } as never);
    await seedApp(db, {
      id: "prj_web",
      serverId: "srv_2",
      projectId: "prc_1",
      environmentId: "environ_production",
    });
  });

  test("goes where the app runs and is connected as the chosen variable", async () => {
    await asOwner(async () => {
      assert.deepEqual(await appNewDatabase("prj_web"), {
        appName: "prj_web",
        appLogo: null,
        serverId: "srv_2",
        place: "srv_2",
        environment: "Shop / Production",
        canExposePorts: true,
        needsDedicatedIp: null,
      });
      const made = await createDatabaseForApp({
        appId: "prj_web",
        key: "SHOP_DB",
        name: "web-postgres",
        type: "postgres",
        version: "17",
      });
      assert.equal(made.serverId, "srv_2");
      assert.equal(made.environmentId, "environ_production");
      const [v] = await listEnv("prj_web");
      assert.equal(v.key, "SHOP_DB");
      assert.equal(v.connected, true);
      assert.equal(v.database?.name, "web-postgres");
    });
  });

  test("is refused before anything is created", async () => {
    await runWithIdentity({ userId: NO_REVEAL, teamId: TEAM_A }, async () => {
      assert.equal(await appNewDatabase("prj_web"), null);
      await assert.rejects(
        createDatabaseForApp({
          appId: "prj_web",
          key: "DATABASE_URL",
          name: "nope",
          type: "postgres",
          version: "17",
        }),
        /permission/,
      );
    });
    await asOwner(() =>
      assert.rejects(
        createDatabaseForApp({
          appId: "prj_web",
          key: "not a name",
          name: "nope",
          type: "postgres",
          version: "17",
        }),
        /Invalid variable name/,
      ),
    );
    assert.equal((await db.select().from(databasesTable)).length, 0);
  });
});
