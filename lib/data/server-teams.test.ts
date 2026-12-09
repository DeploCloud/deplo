import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "./identity-test-helpers";
import {
  seedServer,
  seedApp,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import { seedDatabase, seedDestination } from "./backup-test-helpers";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { listServersForTeam, getServerById } from "./servers/roster";
import {
  setServerTeams,
  getServerTeamIds,
  getServerTeams,
} from "./servers/team-access";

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
    truncate table registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
      { id: "user_member", teamId: TEAM_A, role: "member" },
    ],
  });
  await seedServer(db);
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const has = (servers: { id: string }[], id: string): boolean =>
  servers.some((s) => s.id === id);

test("an all_teams server is visible to every team", async () => {
  assert.ok(has(await listServersForTeam(TEAM_A), SERVER_1));
  assert.ok(has(await listServersForTeam(TEAM_B), SERVER_1));
});

test("setServerTeams restricts the server to the selected teams only", async () => {
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
  );

  assert.ok(
    has(await listServersForTeam(TEAM_A), SERVER_1),
    "granted team sees it",
  );
  assert.ok(
    !has(await listServersForTeam(TEAM_B), SERVER_1),
    "excluded team does not",
  );
  assert.deepEqual(await getServerTeamIds(SERVER_1), [TEAM_A]);
  assert.equal((await getServerById(SERVER_1))!.allTeams, false);
});

test("widening back to all teams clears the specific grants", async () => {
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
  );
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: true, teamIds: [] }),
  );

  assert.equal((await getServerById(SERVER_1))!.allTeams, true);
  assert.deepEqual(await getServerTeamIds(SERVER_1), []);
  assert.ok(has(await listServersForTeam(TEAM_B), SERVER_1));
});

test("setServerTeams dedupes team ids", async () => {
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A, TEAM_A] }),
  );
  assert.deepEqual(await getServerTeamIds(SERVER_1), [TEAM_A]);
});

test("restricting is BLOCKED when an excluded team has a PROJECT on the server", async () => {
  await seedApp(db, { id: "prj_b", teamId: TEAM_B, serverId: SERVER_1 });

  await assert.rejects(
    asUser1(() =>
      setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
    ),
    /apps, databases or backup destinations/,
  );
  assert.equal((await getServerById(SERVER_1))!.allTeams, true);
});

test("restricting is BLOCKED when an excluded team runs PREVIEWS on the server", async () => {
  await seedServer(db, "srv_2");
  await seedApp(db, {
    id: "prj_b",
    teamId: TEAM_B,
    serverId: "srv_2",
  });
  await db
    .update(appsTable)
    .set({ previewServerId: SERVER_1 })
    .where(eq(appsTable.id, "prj_b"));

  await assert.rejects(
    asUser1(() =>
      setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
    ),
    /apps, databases or backup destinations/,
  );
  assert.equal((await getServerById(SERVER_1))!.allTeams, true);
});

test("restricting is BLOCKED when an excluded team BUILDS on the server", async () => {
  await seedServer(db, "srv_2");
  await seedApp(db, {
    id: "prj_b",
    teamId: TEAM_B,
    serverId: "srv_2",
    buildServerId: SERVER_1,
  });

  await assert.rejects(
    asUser1(() =>
      setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
    ),
    /apps, databases or backup destinations/,
  );
  assert.equal((await getServerById(SERVER_1))!.allTeams, true);
});

test("restricting is BLOCKED when an excluded team has a DATABASE on the server", async () => {
  await seedDatabase(db, { id: "db_b", teamId: TEAM_B, serverId: SERVER_1 });

  await assert.rejects(
    asUser1(() =>
      setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
    ),
    /apps, databases or backup destinations/,
  );
});

test("restricting SUCCEEDS when the team with workloads stays included", async () => {
  await seedApp(db, { id: "prj_b", teamId: TEAM_B, serverId: SERVER_1 });

  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A, TEAM_B] }),
  );
  assert.deepEqual(
    [...(await getServerTeamIds(SERVER_1))].sort(),
    [TEAM_A, TEAM_B].sort(),
  );
});

test("setServerTeams requires instance admin", async () => {
  await assert.rejects(
    runWithIdentity({ userId: "user_member", teamId: TEAM_A }, () =>
      setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
    ),
    /instance admin/i,
  );
});

test("a team with a backup destination on the server cannot lose its access to it", async () => {
  await seedDestination(db, {
    id: "dest_b",
    kind: "server",
    serverId: SERVER_1,
    teamId: TEAM_B,
  });
  await assert.rejects(
    () =>
      asUser1(() =>
        setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A] }),
      ),
    /backup destinations on this server/,
  );
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A, TEAM_B] }),
  );
});

test("only an instance admin sees which other teams share a server", async () => {
  await asUser1(() =>
    setServerTeams(SERVER_1, { allTeams: false, teamIds: [TEAM_A, TEAM_B] }),
  );
  const ids = (teams: { id: string }[]) => teams.map((t) => t.id).sort();
  assert.deepEqual(
    ids(await asUser1(() => getServerTeams(SERVER_1))),
    [TEAM_A, TEAM_B].sort(),
  );
  assert.deepEqual(
    ids(
      await runWithIdentity({ userId: "user_member", teamId: TEAM_A }, () =>
        getServerTeams(SERVER_1),
      ),
    ),
    [TEAM_A],
    "a team's own member never reads the other tenant",
  );
});

test("servers created in the same instant list in one fixed order", async () => {
  await seedServer(db, "srv_z");
  await seedServer(db, "srv_m");
  assert.deepEqual(
    (await listServersForTeam(TEAM_A)).map((s) => s.id),
    [SERVER_1, "srv_m", "srv_z"],
  );
});
