import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import {
  memberships,
  membershipCapabilities,
} from "../../db/schema/control-plane/access-control";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { users } from "../../db/schema/control-plane/identity";
import { ALL_CAPABILITIES } from "../../types/identity";
import { rerouteApp } from "../../deploy/build/reroute";
import { seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { redeployDatabase, setDatabaseRunning } from "../databases/lifecycle";
import { setDatabaseMounts } from "../databases/mounts";
import { reconcileInterruptedDatabases } from "../databases/provision";
import { updateDatabase } from "../databases/server-move";
import { rerouteDatabase } from "../databases/stack";
import { transferDatabaseToTeam } from "../databases/team-transfer";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { holdKeyedLock } from "../keyed-mutex";
import { onHosting } from "../../test/on-hosting";
import { assignAddress } from "./assign";
import {
  addressBook,
  agentCapabilities,
  asOwner,
  blockedBy,
  calls,
  db,
  deployed,
  deploying,
  during,
  give,
  giveToB,
  GONE,
  halted,
  LEFT,
  markOf,
  pg,
  PROFILE,
  release,
  releaseFixture,
  SERVER_2,
  setWeb,
  staff,
} from "./release-ports-test-helpers";

releaseFixture();

const setMain = (patch: Partial<typeof databasesTable.$inferInsert>) =>
  db.update(databasesTable).set(patch).where(eq(databasesTable.id, "db_main"));

const mayExpose = () =>
  db.update(users).set({ canExposePorts: true }).where(eq(users.id, USER_1));

async function eventually(what: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (await what()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

/** Released while the server brings the database up with the file it was sent before. */
function releasedDuringTheRender(gone: string) {
  const seen: { refused?: unknown } = {};
  during.reroute = async () => {
    delete during.reroute;
    await release(gone);
    seen.refused = await giveToB().catch((e) => e);
  };
  return seen;
}

const freedAfter = async (gone: string) => {
  assert.ok(
    await eventually(async () => (await markOf(gone)) === null),
    "rendered again once its lock is free",
  );
  assert.ok(!deployed["db-main"]!.includes(GONE));
  await giveToB();
};

test("a database started while its address goes ends up off it, and nobody gets it meanwhile", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  await setMain({ status: "stopped" });
  halted.set("db-main", true);
  const seen = releasedDuringTheRender(gone);
  await asOwner(() => setDatabaseRunning("db_main", true));
  assert.ok(blockedBy(/^main$/)(seen.refused), String(seen.refused));
  await freedAfter(gone);
});

test("a database made public while its address goes ends up off it", async () => {
  await mayExpose();
  const gone = await give(GONE);
  await give(LEFT);
  await setMain({ exposedPublicly: false, exposedPort: null });
  const seen = releasedDuringTheRender(gone);
  await asOwner(() =>
    updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25433 }),
  );
  assert.ok(blockedBy(/^main$/)(seen.refused), String(seen.refused));
  await freedAfter(gone);
});

test("a database on its way to the address's server ends up off it", async () => {
  await seedServer(db, SERVER_2, { provisioned: true });
  const gone = await give(GONE);
  await give(LEFT);
  await rerouteDatabase("db_main");
  assert.ok(deployed["db-main"]!.includes(GONE));
  // Its file is on the new server already, with the address; the copy goes on, and the row still names the old one.
  halted.set("db-main", true);
  await setMain({ serverId: SERVER_2 });
  const done = await holdKeyedLock("db_main");
  await release(gone);
  await assert.rejects(giveToB(), blockedBy(/^main$/));
  await setMain({ serverId: SERVER_1 });
  halted.set("db-main", false);
  done();
  await freedAfter(gone);
});

test("a database Deplo calls stopped holds the address while its container is up", async () => {
  const gone = await give(GONE);
  await rerouteDatabase("db_main");
  await setMain({ status: "stopped" });
  await release(gone);
  await assert.rejects(giveToB(), blockedBy(/^main$/));
  halted.set("db-main", true);
  await giveToB();
});

test("a database in error handed to another team holds the address for everyone but that team", async () => {
  await db.insert(memberships).values({
    id: "mem_b",
    userId: USER_1,
    teamId: TEAM_B,
    role: "owner",
    createdAt: "2026-12-25T00:00:00.000Z",
  });
  await db.insert(membershipCapabilities).values(
    ALL_CAPABILITIES.map((capability) => ({
      membershipId: "mem_b",
      capability,
    })),
  );
  const gone = await give(GONE);
  await rerouteDatabase("db_main");
  await setMain({ status: "error" });
  await asOwner(() => transferDatabaseToTeam("db_main", TEAM_B));
  await release(gone);
  await assert.rejects(
    onHosting(() =>
      staff(() =>
        assignAddress({ serverId: SERVER_1, address: GONE, teamId: TEAM_A }),
      ),
    ),
    blockedBy(/^main$/),
  );
  await giveToB();
});

test("a deploy the server still runs for an App in error holds the address", async () => {
  const gone = await give(GONE);
  await setWeb({ status: "error" });
  await release(gone);
  deploying.add("web");
  await assert.rejects(giveToB(), blockedBy(/^prj_web$/));
  deploying.clear();
  await giveToB();
});

test("a server that cannot say who is on the address gives it to nobody", async () => {
  const gone = await give(GONE);
  await release(gone);
  agentCapabilities.pop();
  await assert.rejects(giveToB(), { key: "servers.ipPool.agentTooOld" });
});

test("a network a stopped App stays on does not stop the release, and leaves from it no more", async () => {
  await pg.exec(`insert into projects (id, team_id, name, slug, created_at, updated_at)
      values ('prc_1', '${TEAM_A}', 'P', 'p', now(), now());
    insert into environments (id, project_id, name, slug, kind, position, created_at, updated_at)
      values ('environ_staging', 'prc_1', 'staging', 'staging', 'custom', 0, now(), now());`);
  const gone = await give(GONE);
  for (const network of ["deplo-env-environ_staging", "deplo-env-deleted"])
    await addressBook.setNetworkEgress({ network, ipv4: GONE, ipv6: "" });
  await setWeb({ status: "idle" });
  await release(gone);
  assert.deepEqual(
    (await addressBook.addressUsers({ address: GONE })).networks,
    [],
  );
  await giveToB();
});

test("an older server agent is told every home network of the team", async () => {
  await pg.exec(`insert into projects (id, team_id, name, slug, created_at, updated_at)
      values ('prc_1', '${TEAM_A}', 'P', 'p', now(), now());
    insert into environments (id, project_id, name, slug, kind, position, created_at, updated_at)
      values ('environ_staging', 'prc_1', 'staging', 'staging', 'custom', 0, now(), now());`);
  const gone = await give(GONE);
  await addressBook.setNetworkEgress({
    network: "deplo-env-environ_staging",
    ipv4: GONE,
    ipv6: "",
  });
  agentCapabilities.pop();
  await release(gone);
  assert.ok(!addressBook.bound.has(GONE));
});

test("an App still up on an address given back is the only thing that holds it", async () => {
  const gone = await give(GONE);
  await rerouteApp("prj_web");
  await release(gone);
  assert.equal(await markOf(gone), null);
  await giveToB();
});

const FILE = {
  filePath: "pg.conf",
  content: "shared_buffers = 1GB",
  mountPath: "/etc/pg.conf",
};

for (const save of [
  {
    what: "files",
    run: () => setDatabaseMounts("db_main", [FILE]),
  },
  {
    what: "port",
    run: () =>
      updateDatabase("db_main", { exposedPublicly: true, exposedPort: 25499 }),
  },
])
  test(`saving a stopped database's ${save.what} leaves it stopped, and Start applies them`, async () => {
    await mayExpose();
    await rerouteDatabase("db_main");
    await setMain({ status: "stopped" });
    halted.set("db-main", true);
    calls.length = 0;
    await asOwner(save.run);
    assert.deepEqual(calls, []);
    await asOwner(() => setDatabaseRunning("db_main", true));
    assert.deepEqual(calls, ["reroute db-main"]);
    assert.match(deployed["db-main"]!, /pg\.conf|25499/);
  });

test("files changed on a stopped database reach the server at Start, though its stack is the same", async () => {
  await asOwner(() => setDatabaseMounts("db_main", [FILE]));
  await setMain({ status: "stopped" });
  await asOwner(() =>
    setDatabaseMounts("db_main", [
      { ...FILE, content: "shared_buffers = 2GB" },
    ]),
  );
  calls.length = 0;
  await asOwner(() => setDatabaseRunning("db_main", true));
  assert.deepEqual(calls, ["reroute db-main"]);
});

test("a database a restart cut short can be redeployed with its data and lets the address go", async () => {
  const gone = await give(GONE);
  await rerouteDatabase("db_main");
  await setMain({ status: "provisioning" });
  await release(gone);
  await assert.rejects(giveToB(), blockedBy(/^main$/));
  await assert.rejects(asOwner(() => redeployDatabase("db_main")));

  calls.length = 0;
  const slot = globalThis as Record<symbol, unknown>;
  slot[PROFILE] = "standard";
  assert.equal(await reconcileInterruptedDatabases(), 1);
  slot[PROFILE] = "hosting";
  assert.equal(await reconcileInterruptedDatabases(), 0);
  await assert.rejects(giveToB(), blockedBy(/^main$/), "it is up on it still");
  await asOwner(() => redeployDatabase("db_main"));
  assert.deepEqual(calls, ["reroute db-main"], "nothing is removed");
  await giveToB();
});
