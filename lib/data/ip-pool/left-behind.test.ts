import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { users } from "../../db/schema/control-plane/identity";
import { commitOutcome } from "../../deploy/build/deployment-state";
import { rerouteApp } from "../../deploy/build/reroute";
import {
  seedDeployment,
  seedServer,
  SERVER_1,
} from "../app-graph-test-helpers";
import { completePendingAppMigration } from "../app-migration";
import { createDatabase } from "../databases/provision";
import { rerouteDatabase } from "../databases/stack";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { drainTeardowns, enqueueTeardowns } from "../teardown-queue";
import {
  asOwner,
  blockedBy,
  calls,
  db,
  deployed,
  during,
  give,
  giveToB,
  GONE,
  LEFT,
  markOf,
  onlyWeb,
  release,
  releaseFixture,
  rerouted,
  SERVER_2,
  setWeb,
  survives,
} from "./release-ports-test-helpers";

releaseFixture();

const onlyMain = { apps: [], databases: ["db_main"] };

const setMain = (status: "error" | "provisioning") =>
  db
    .update(databasesTable)
    .set({ status })
    .where(eq(databasesTable.id, "db_main"));

const tomorrow = () => new Date(Date.now() + 26 * 60 * 60_000);

/** The App is on the second server, and its old stack on the first is waiting to be removed. */
async function movedAway(): Promise<void> {
  await seedServer(db, SERVER_2, { provisioned: true });
  await setWeb({ serverId: SERVER_2, migrateFromServerId: null });
}

const queueOldStack = (teamId = TEAM_A) =>
  enqueueTeardowns([
    {
      serverId: SERVER_1,
      deployKey: "web",
      projectLabel: "prj_web",
      label: "prj_web",
      teamId,
    },
  ]);

async function deployOn(serverId: string): Promise<void> {
  const id = `dpl_${serverId}`;
  await seedDeployment(db, {
    id,
    appId: "prj_web",
    serverId,
    status: "building",
    startedAt: new Date().toISOString(),
  });
  await commitOutcome(
    id,
    { kind: "app", appId: "prj_web", teamId: TEAM_A, name: "web", slug: "web" },
    { status: "ready" },
    {},
  );
}

test("a public database in error whose stack is on the address holds it until it renders again", async () => {
  const gone = await give(GONE);
  await rerouteDatabase("db_main");
  await setMain("error");
  await release(gone);
  assert.equal(rerouted["db-main"], undefined, "one in error is not started");
  assert.deepEqual(await markOf(gone), onlyMain);
  await assert.rejects(giveToB(), blockedBy(/^main$/));
  assert.equal(await rerouteDatabase("db_main"), "rerouted");
  await giveToB();
});

test("a public database in error whose stack is not on the address does not hold it", async () => {
  const gone = await give(GONE);
  await setMain("error");
  await release(gone);
  assert.equal(await markOf(gone), null);
  await giveToB();
});

test("a deploy on the new server says nothing of the stack still up on the old one", async () => {
  const gone = await give(GONE);
  await movedAway();
  await queueOldStack();
  survives.add("web");
  await release(gone);
  assert.deepEqual(await markOf(gone), onlyWeb);
  await deployOn(SERVER_2);
  await rerouteApp("prj_web");
  assert.deepEqual(await markOf(gone), onlyWeb);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  survives.delete("web");
  await drainTeardowns(tomorrow());
  await giveToB();
});

test("an address waits for what its last holder still has to be removed there, whatever the file says", async () => {
  const gone = await give(GONE);
  await movedAway();
  await release(gone);
  assert.equal(await markOf(gone), null);
  await queueOldStack(TEAM_B);
  survives.add("web");
  deployed.web = "services: {}\n";
  const id = await giveToB();
  await release(id);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  survives.delete("web");
  await drainTeardowns(tomorrow());
  await giveToB();
});

test("a stack a move could not remove holds the address, and giving it out removes it first", async () => {
  await seedServer(db, SERVER_2, { provisioned: true });
  await setWeb({ serverId: SERVER_2, migrateFromServerId: SERVER_1 });
  const gone = await give(GONE);
  survives.add("web");
  await completePendingAppMigration("prj_web", SERVER_2, () => {});
  await release(gone);
  assert.deepEqual(await markOf(gone), onlyWeb);
  await deployOn(SERVER_2);
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  survives.delete("web");
  calls.length = 0;
  await giveToB();
  assert.deepEqual(calls, ["destroy web"]);
});

test("a public database being created when its address goes ends up off it", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  await db
    .update(users)
    .set({ canExposePorts: true })
    .where(eq(users.id, USER_1));
  let mark: unknown;
  let refused: unknown;
  during.reroute = async () => {
    delete during.reroute;
    await release(gone);
    mark = await markOf(gone);
    refused = await giveToB().catch((e) => e);
  };
  const { id } = await asOwner(() =>
    createDatabase({
      name: "fresh",
      type: "postgres",
      version: "16",
      serverId: SERVER_1,
      exposedPublicly: true,
      exposedPort: 25433,
    }),
  );
  for (let i = 0; i < 200; i++) {
    if (deployed["db-fresh"]?.includes(LEFT) && !(await markOf(gone))) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(mark, { apps: [], databases: [id] });
  assert.ok(blockedBy(/^fresh$/)(refused), "nobody gets it meanwhile");
  assert.match(deployed["db-fresh"]!, new RegExp(`"${LEFT}:25433:5432"`));
  await giveToB();
});
