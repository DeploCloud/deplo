import { test } from "node:test";
import assert from "node:assert/strict";

import { and, eq } from "drizzle-orm";
import { runWithIdentity } from "../../auth/request-context";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp, SERVER_1 } from "../app-graph-test-helpers";
import { memberships as membershipsTable } from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  servers as serversTable,
  serverTeams as serverTeamsTable,
} from "../../db/schema/control-plane/servers";
import { appTransferInfo, transferAppToTeam } from "./team-transfer";
import type { Capability } from "../../types/identity";
import {
  APP,
  T0,
  appRow,
  asOwner,
  asUser,
  db,
  joinTeam,
  teamTransferFixture,
} from "./team-transfer-test-helpers";

teamTransferFixture();

test("refuses a team the caller doesn't belong to, or can't deploy in", async () => {
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /not a member of that team/i,
    );
  });
  await joinTeam(USER_1, TEAM_B, ["view"]);
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /permission to manage apps in that team/i,
    );
  });
});

test("refuses a caller who may deploy here but not read the variables", async () => {
  await joinTeam("user_2", TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asUser("user_2", async () => {
    await assert.rejects(transferAppToTeam(APP, TEAM_B), /permission/i);
  });
  assert.equal((await appRow()).teamId, TEAM_A);
});

test("refuses to strand the app on a server the destination team can't target", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await db
    .update(serversTable)
    .set({ allTeams: false })
    .where(eq(serversTable.id, SERVER_1));
  await db
    .insert(serverTeamsTable)
    .values({ serverId: SERVER_1, teamId: TEAM_A });

  await asOwner(async () => {
    const info = await appTransferInfo(APP);
    assert.equal(info.targets.length, 1);
    assert.equal(info.targets[0].serverAvailable, false);
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /can't use the server/i,
    );
  });
  assert.equal((await appRow()).teamId, TEAM_A);

  await db
    .insert(serverTeamsTable)
    .values({ serverId: SERVER_1, teamId: TEAM_B });
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  assert.equal((await appRow()).teamId, TEAM_B);
});

test("a foreign app id is not found, and its team is never touched", async () => {
  await db.insert(teamsTable).values({
    id: "team_c",
    name: "gamma",
    slug: "gamma",
    plan: "pro",
    founderUserId: null,
    createdAt: T0,
  });
  await seedApp(db, { id: "prj_other", teamId: TEAM_B, slug: "other" });
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam("prj_other", TEAM_B),
      /App not found/i,
    );
  });
});

test("appTransferInfo offers only the viewer's OTHER teams that can deploy", async () => {
  await db.insert(teamsTable).values({
    id: "team_c",
    name: "gamma",
    slug: "gamma",
    plan: "pro",
    founderUserId: null,
    createdAt: T0,
  });
  await joinTeam(USER_1, TEAM_B, ["view", "move_apps", "create_apps"]);
  await joinTeam(USER_1, "team_c", ["view"]);

  await asOwner(async () => {
    const info = await appTransferInfo(APP);
    assert.deepEqual(
      info.targets.map((t) => t.id),
      [TEAM_B],
      "the active team, and a team without deploy, are not offered",
    );
    assert.equal(info.homeLabel, null);
    assert.equal(info.sharedVarCount, 0);
    assert.equal(info.backupCount, 0);
    assert.equal(info.githubConnected, false);
    assert.equal(
      info.targets[0].githubFollows,
      true,
      "an app with no GitHub connection has nothing to lose",
    );
  });
});

test("a scoped API token can't move an app into a team outside its scope", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await seedApp(db, { id: "prj_app2", teamId: TEAM_A });
  await seedApp(db, { id: "prj_app3", teamId: TEAM_A });

  const tokenCaps: Capability[] = [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ];
  const scopeFor = (teamIds: string[]) => ({
    teamIds,
    wholeTeamIds: teamIds,
    projectIds: [],
    folderIds: [],
    appIds: [],
    appProjectIds: [],
  });
  const asToken = <T>(
    scopeTeamIds: string[],
    fn: () => Promise<T>,
  ): Promise<T> =>
    runWithIdentity(
      {
        userId: USER_1,
        teamId: TEAM_A,
        token: {
          id: "tok_1",
          capabilities: tokenCaps,
          instanceAdmin: false,
          scope: scopeFor(scopeTeamIds),
        },
      },
      fn,
    );

  await asToken([TEAM_A], async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /can't move apps into that team/i,
    );
  });
  assert.equal(
    (await appRow()).teamId,
    TEAM_A,
    "the out-of-scope move was blocked",
  );

  await asOwner(() => transferAppToTeam("prj_app2", TEAM_B));
  assert.equal(
    (
      await db
        .select({ teamId: appsTable.teamId })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_app2"))
    )[0].teamId,
    TEAM_B,
    "a cookie session still moves an app",
  );

  await asToken([TEAM_A, TEAM_B], () => transferAppToTeam("prj_app3", TEAM_B));
  assert.equal(
    (
      await db
        .select({ teamId: appsTable.teamId })
        .from(appsTable)
        .where(eq(appsTable.id, "prj_app3"))
    )[0].teamId,
    TEAM_B,
    "an in-scope token still moves an app",
  );
});

test("the destination has to be reached WHOLLY - not through one project, not as a limited member", async () => {
  const caps: Capability[] = ["view", "move_apps", "create_apps", "manage_env"];
  await joinTeam(USER_1, TEAM_B, caps);
  await runWithIdentity(
    {
      userId: USER_1,
      teamId: TEAM_A,
      token: {
        id: "tok_1",
        capabilities: caps,
        instanceAdmin: false,
        scope: {
          teamIds: [TEAM_A, TEAM_B],
          wholeTeamIds: [TEAM_A],
          projectIds: ["prc_b"],
          folderIds: [],
          appIds: [],
          appProjectIds: [],
        },
      },
    },
    async () => {
      await assert.rejects(
        transferAppToTeam(APP, TEAM_B),
        /can't move apps into that team/i,
      );
    },
  );
  await db
    .update(membershipsTable)
    .set({ granular: true })
    .where(
      and(
        eq(membershipsTable.userId, USER_1),
        eq(membershipsTable.teamId, TEAM_B),
      ),
    );
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_B),
      /permission to manage apps in that team/i,
    );
  });
  assert.equal((await appRow()).teamId, TEAM_A, "nothing moved");
});

test("a transfer into the app's own team is refused", async () => {
  await asOwner(async () => {
    await assert.rejects(
      transferAppToTeam(APP, TEAM_A),
      /already in this team/i,
    );
  });
});

test("only the app's own team may transfer it", async () => {
  await joinTeam(USER_1, TEAM_B, [
    "view",
    "move_apps",
    "create_apps",
    "manage_env",
  ]);
  await asOwner(() => transferAppToTeam(APP, TEAM_B));
  await asOwner(async () => {
    await assert.rejects(appTransferInfo(APP), /App not found/i);
    await assert.rejects(transferAppToTeam(APP, TEAM_B), /App not found/i);
  });
  const still = await db
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(and(eq(appsTable.id, APP), eq(appsTable.teamId, TEAM_B)));
  assert.equal(still.length, 1);
});
