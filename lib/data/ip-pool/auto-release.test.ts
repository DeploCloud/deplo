import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, isNull } from "drizzle-orm";

import {
  memberships,
  membershipCapabilities,
} from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains } from "../../db/schema/control-plane/domains";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { decryptSecret, encryptSecret } from "../../crypto";
import { ALL_CAPABILITIES } from "../../types/identity";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp, seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedRun, seedS3 } from "../backup-test-helpers";
import { appTransferInfo, transferAppToTeam } from "../apps/team-transfer";
import { assembleDatabase } from "../backups/rows";
import { deleteApp } from "../apps/delete";
import { restoreBackup } from "../backups/restore";
import { databasePublicHost, rerouteDatabase } from "../databases/stack";
import { transferDatabaseToTeam } from "../databases/team-transfer";
import { removeServer } from "../servers/removal";
import { drainTeardowns } from "../teardown-queue";
import { purgeTeam } from "../teams/delete";
import { wildcardEmbeddedIp } from "../../deploy/domains";
import { rerouteApp } from "../../deploy/build/reroute";
import { onOrigin } from "../../test/on-origin";
import { assignAddress } from "./assign";
import { setPoolAddress } from "./pool";
import {
  addressBook,
  agentCapabilities,
  archived,
  asOwner,
  autoDomain,
  blockedBy,
  calls,
  COMPOSE,
  db,
  deployed,
  during,
  give,
  giveToB,
  GONE,
  LEFT,
  markOf,
  pg,
  portsOf,
  PROFILE,
  release,
  releaseFixture,
  rerouted,
  SERVER_2,
  staff,
  survives,
  unreachable,
  upFails,
} from "./release-ports-test-helpers";

releaseFixture();

const T0 = "2026-12-25T00:00:00.000Z";
const TEAM_C = "team_c";

const withOrigin = () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "origin";
};

async function giveApp(appId: string, address = GONE): Promise<string> {
  await onOrigin(() =>
    staff(() => setPoolAddress(SERVER_1, address, "dedicated")),
  );
  return onOrigin(() =>
    staff(() =>
      assignAddress({ serverId: SERVER_1, address, teamId: TEAM_A, appId }),
    ),
  );
}

const giveTo = (teamId: string, address = GONE) =>
  onOrigin(() =>
    staff(() => assignAddress({ serverId: SERVER_1, address, teamId })),
  );

/** The owner of team A joins team B, so it can hand things over. */
async function joinB(): Promise<void> {
  await db.insert(memberships).values({
    id: "mem_b",
    userId: USER_1,
    teamId: TEAM_B,
    role: "owner",
    createdAt: T0,
  });
  await db.insert(membershipCapabilities).values(
    ALL_CAPABILITIES.map((capability) => ({
      membershipId: "mem_b",
      capability,
    })),
  );
}

const rowOf = async (id: string) =>
  (await db.select().from(ipAssignments).where(eq(ipAssignments.id, id)))[0]!;

async function eventually(what: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (await what()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}

const statusOf = async (id: string) =>
  (
    await db
      .select({ status: appsTable.status })
      .from(appsTable)
      .where(eq(appsTable.id, id))
  )[0]?.status;

async function clientC(): Promise<void> {
  await pg.exec(
    `insert into teams (id, name, slug, plan, created_at) values ('${TEAM_C}', 'Team C', 'team-c', 'free', '${T0}')`,
  );
}

test("deleting a team frees its address, and the history stays", async () => {
  const id = await give(GONE);
  addressBook.empty.add(`deplo-team-${TEAM_A}`);
  assert.equal(await purgeTeam(TEAM_A), true);
  assert.ok(
    await eventually(async () => (await rowOf(id)).releasedAt !== null),
    "freed once its stacks are gone",
  );
  assert.equal((await rowOf(id)).releasedBy, "Deplo");
  assert.ok(!addressBook.bound.has(GONE), "taken off the server too");
  await giveToB();
});

test("a deleted team's address goes to nobody while its containers are still up", async () => {
  const id = await give(GONE);
  survives.add("web");
  await purgeTeam(TEAM_A);
  assert.ok(
    await eventually(async () => (await rowOf(id)).releasedAt !== null),
  );
  await assert.rejects(giveToB(), blockedBy(/web/));

  survives.clear();
  await drainTeardowns(new Date(Date.now() + 86_400_000));
  await giveToB();
});

test("an address its server would not let go is freed by the next sweep", async () => {
  const { releaseOrphanAddresses } = await import("./orphans");
  const own = await giveApp("prj_web");
  during.unbind = async () => {
    throw new Error("server unreachable");
  };
  await asOwner(() => deleteApp("prj_web"));
  assert.equal((await rowOf(own)).releasedAt, null);
  delete during.unbind;
  await releaseOrphanAddresses();
  assert.notEqual((await rowOf(own)).releasedAt, null);
});

test("deleting an App with an address of its own frees it; its team's stays", async () => {
  const team = await give(LEFT);
  const own = await giveApp("prj_web");
  await asOwner(() => deleteApp("prj_web"));
  assert.notEqual((await rowOf(own)).releasedAt, null);
  assert.equal((await rowOf(team)).releasedAt, null);
  await giveToB();
});

test("the address of a deleted App waits while its container is still up", async () => {
  const own = await giveApp("prj_web");
  survives.add("web");
  await asOwner(() => deleteApp("prj_web"));
  assert.notEqual((await rowOf(own)).releasedAt, null);
  await assert.rejects(giveToB(), blockedBy(/web/));

  survives.clear();
  await drainTeardowns(new Date(Date.now() + 86_400_000));
  await giveToB();
});

test("a server that goes takes its assignments with it", async () => {
  await seedServer(db, SERVER_2, { provisioned: true });
  await onOrigin(() =>
    staff(() => setPoolAddress(SERVER_2, LEFT, "dedicated")),
  );
  const there = await onOrigin(() =>
    staff(() =>
      assignAddress({ serverId: SERVER_2, address: LEFT, teamId: TEAM_A }),
    ),
  );
  const here = await give(GONE);
  await staff(() => removeServer(SERVER_2));
  assert.notEqual((await rowOf(there)).releasedAt, null);
  assert.ok((await rowOf(there)).releasedBy, "says who removed it");
  assert.equal((await rowOf(here)).releasedAt, null);
});

test("an App handed to another team leaves its address behind, and the dialog says so", async () => {
  withOrigin();
  await joinB();
  const own = await giveApp("prj_web");
  const info = await asOwner(() => appTransferInfo("prj_web"));
  assert.deepEqual(info.dedicatedIps, [GONE]);
  assert.equal(info.portsClose, true);
  await asOwner(() => transferAppToTeam("prj_web", TEAM_B));
  assert.notEqual((await rowOf(own)).releasedAt, null);
  assert.equal(await markOf(own), null);
  assert.deepEqual(portsOf(rerouted.web, "deplo-web"), []);
  await clientC();
  await giveTo(TEAM_C);
});

test("the generated name of a transferred App leaves the old team's address", async () => {
  await joinB();
  await autoDomain("prj_web", "web");
  await give(GONE);
  const address = async () => {
    const [d] = await db
      .select({ name: domains.name })
      .from(domains)
      .where(eq(domains.appId, "prj_web"));
    return wildcardEmbeddedIp(d!.name);
  };
  assert.equal(await address(), GONE);
  await onOrigin(() =>
    staff(() => setPoolAddress(SERVER_1, LEFT, "dedicated")),
  );
  await giveTo(TEAM_B, LEFT);
  await asOwner(() => transferAppToTeam("prj_web", TEAM_B));
  assert.equal(await address(), LEFT);
});

test("standard profile: the dialog says the address goes and the ports close", async () => {
  await joinB();
  assert.deepEqual(
    (await asOwner(() => appTransferInfo("prj_web"))).dedicatedIps,
    [],
  );
  await giveApp("prj_web");
  const info = await asOwner(() => appTransferInfo("prj_web"));
  assert.deepEqual(info.dedicatedIps, [GONE]);
  assert.equal(info.portsClose, true);
});

test("a compose file naming the old team's address moves off it at the transfer", async () => {
  withOrigin();
  await joinB();
  await seedApp(db, {
    id: "prj_byhand",
    slug: "byhand",
    source: "compose",
    status: "active",
    compose: `services:\n  api:\n    image: nginx\n    ports:\n      - "${GONE}:8081:80"\n`,
  });
  deployed.byhand = `services:\n  api:\n    image: nginx\n    ports:\n      - "${GONE}:8081:80"\n`;
  const team = await give(GONE);
  await asOwner(() => transferAppToTeam("prj_byhand", TEAM_B));
  assert.deepEqual(portsOf(rerouted.byhand, "api"), []);
  assert.equal(await markOf(team), null);
  assert.equal((await rowOf(team)).releasedAt, null, "the team keeps it");
});

test("an App that cannot leave the old team's address is stopped, and the address waits for it", async () => {
  await joinB();
  deployed.stack = COMPOSE;
  const team = await give(GONE);
  upFails.add("stack");
  await asOwner(() => transferAppToTeam("prj_stack", TEAM_B));
  assert.ok(calls.includes("stop stack"), calls.join());
  assert.equal(await statusOf("prj_stack"), "error");
  const [said] = await db
    .select({ message: activities.message })
    .from(activities)
    .where(
      and(
        eq(activities.teamId, TEAM_B),
        eq(activities.messageKey, "teams.stoppedOffIp"),
      ),
    );
  assert.match(said!.message, /203\.0\.113\.40/);

  await release(team);
  await clientC();
  await assert.rejects(giveTo(TEAM_C), blockedBy(/prj_stack/));
  const heard = await db
    .select({ message: activities.message })
    .from(activities)
    .where(eq(activities.messageKey, "teams.ipPortsNotMoved"));
  assert.deepEqual(heard, [], "another team's App is not named to this one");
  upFails.clear();
  await rerouteApp("prj_stack");
  await giveTo(TEAM_C);
});

test("a stopped App transferred holds nothing once its old address goes", async () => {
  await joinB();
  await db
    .update(appsTable)
    .set({ status: "idle" })
    .where(eq(appsTable.id, "prj_web"));
  const team = await give(GONE);
  await asOwner(() => transferAppToTeam("prj_web", TEAM_B));
  assert.ok(!calls.includes("stop web"));
  await release(team);
  await clientC();
  await giveTo(TEAM_C);
});

const connection = async () => {
  const [main] = await db
    .select({ conn: databasesTable.connectionStringEnc })
    .from(databasesTable)
    .where(eq(databasesTable.id, "db_main"));
  return /@([^:/]+):(\d+)\//.exec(decryptSecret(main!.conn))!.slice(1);
};

test("a public database handed to another team stops naming the old team's address", async () => {
  withOrigin();
  await joinB();
  await give(GONE);
  await onOrigin(() =>
    staff(() => setPoolAddress(SERVER_1, LEFT, "dedicated")),
  );
  await giveTo(TEAM_B, LEFT);
  await asOwner(() => transferDatabaseToTeam("db_main", TEAM_B));
  assert.deepEqual(await connection(), [LEFT, "25432"]);
});

test("a database that cannot leave the old team's address is stopped", async () => {
  await joinB();
  const team = await give(GONE);
  upFails.add("db-main");
  await asOwner(() => transferDatabaseToTeam("db_main", TEAM_B));
  assert.ok(calls.includes("stop db-main"), calls.join());
  assert.deepEqual(await markOf(team), { apps: [], databases: ["db_main"] });
});

async function backupOfStack(): Promise<void> {
  const destinationId = await seedS3(db, { id: "dst_1" });
  await seedRun(db, {
    id: "run_1",
    destinationId,
    targetKind: "app",
    appId: "prj_stack",
  });
  archived.stack = COMPOSE;
  agentCapabilities.push("backup", "backup-encrypt-s3", "backup-s3-args");
}

test("a password rotated while a database is rendered again is never written back", async () => {
  await give(GONE);
  const rotated = encryptSecret("postgres://app:new@db-main:5432/db-main");
  during.reroute = async () => {
    await db
      .update(databasesTable)
      .set({ connectionStringEnc: rotated })
      .where(eq(databasesTable.id, "db_main"));
  };
  await rerouteDatabase("db_main");
  const [main] = await db
    .select({ conn: databasesTable.connectionStringEnc })
    .from(databasesTable)
    .where(eq(databasesTable.id, "db_main"));
  assert.equal(main!.conn, rotated);
});

test("Origin: a closed port is never shown on the server's address", async () => {
  withOrigin();
  const shown = async () => {
    const [row] = await db
      .select()
      .from(databasesTable)
      .where(eq(databasesTable.id, "db_main"));
    return databasePublicHost(assembleDatabase(row!), "10.0.0.1");
  };
  assert.equal(await shown(), "", "no address, so no port open");
  await rerouteDatabase("db_main");
  assert.deepEqual(await connection(), ["db-main", "5432"]);
  await give(GONE);
  assert.equal(await shown(), "", "not published there yet");
  assert.deepEqual(await connection(), ["db-main", "5432"]);
  await rerouteDatabase("db_main");
  assert.equal(await shown(), GONE);
  assert.deepEqual(await connection(), [GONE, "25432"]);
});

test("a restore that brings an App up on another client's address moves it off", async () => {
  withOrigin();
  const old = await give(GONE);
  await release(old);
  await rerouteApp("prj_web");
  await rerouteApp("prj_stack");
  await giveToB();
  await backupOfStack();
  await asOwner(() => restoreBackup("run_1"));
  assert.deepEqual(portsOf(rerouted.stack, "api"), []);
  assert.ok(!calls.includes("stop stack"));
});

test("a restored App that stays on another client's address is stopped", async () => {
  const old = await give(GONE);
  await release(old);
  const theirs = await giveToB();
  await backupOfStack();
  upFails.add("stack");
  await asOwner(() => restoreBackup("run_1"));
  assert.ok(calls.includes("stop stack"), calls.join());
  assert.equal(await statusOf("prj_stack"), "error");
  assert.deepEqual(await markOf(theirs), {
    apps: ["prj_stack"],
    databases: [],
  });
});

test("with no address ever given, a transfer and a restore ask the server nothing more", async () => {
  await joinB();
  await backupOfStack();
  upFails.add("stack");
  unreachable.add("web");
  await asOwner(() => restoreBackup("run_1"));
  await asOwner(() => transferAppToTeam("prj_web", TEAM_B));
  assert.ok(!calls.some((c) => c.startsWith("stop")), calls.join());
  assert.equal(await statusOf("prj_stack"), "active");
  assert.equal(
    (
      await db
        .select({ id: ipAssignments.id })
        .from(ipAssignments)
        .where(isNull(ipAssignments.releasedAt))
    ).length,
    0,
  );
});
