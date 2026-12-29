import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { graphql } from "graphql";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { getCurrentUser } from "../auth/current-user";
import { getActiveTeamId, reachableCapabilities } from "../membership";
import { teamBounds } from "../data/team-lifecycle/bounds";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../data/identity-test-helpers";
import { schema } from "./schema";
import type { GraphQLContext } from "./context";

let db: TestDb;
let pg: PGlite;
const MEMBER = "user_member";
const VIEWER = "user_viewer";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db, {
    users: [
      {
        id: MEMBER,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "deploy_apps", "rollback_apps"],
      },
      { id: VIEWER, teamId: TEAM_A, role: "member", capabilities: ["view"] },
    ],
  });
});

const errors = (source: string, userId = MEMBER) =>
  runWithIdentity({ userId, teamId: TEAM_A }, async () => {
    const teamId = await getActiveTeamId();
    const ctx: GraphQLContext = {
      viewer: await getCurrentUser(),
      teamId,
      capabilities: await reachableCapabilities(),
      via: "cookie",
      identity: null,
      teamSuspended: teamId ? (await teamBounds(teamId)).suspended : false,
    };
    const res = await graphql({ schema, source, contextValue: ctx });
    return (res.errors ?? []).map((e) => e.message);
  });

const SUSPENDED =
  "This team is suspended, so nothing in it can be changed. Its backups can still be downloaded.";
// One field names its own refusal, the other leaves it to the builder.
const REDEPLOY = `mutation { redeploy(id: "prj_x") { id } }`;
const ROLLBACK = `mutation { rollbackDeployment(deploymentId: "dep_x") { id } }`;

test("a suspended team's member is told the team is suspended, not to ask for a role", async () => {
  await pg.exec(`update teams set suspended_at = now() where id = '${TEAM_A}'`);
  assert.deepEqual(await errors(REDEPLOY), [SUSPENDED]);
  assert.deepEqual(await errors(ROLLBACK), [SUSPENDED]);
});

test("outside a suspension the role's own refusal stays", async () => {
  assert.match(
    (await errors(REDEPLOY, VIEWER))[0],
    /with your role in this team/,
  );
});
