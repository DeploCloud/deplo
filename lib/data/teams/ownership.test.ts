import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
} from "../../db/schema/control-plane/access-control";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { capabilitiesForRole } from "../../membership-shared";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../identity-test-helpers";
import { removeMember } from "../members/removal";
import { transferTeamOwnership } from "./ownership";

let db: TestDb;
let pg: PGlite;

const FOUNDER = "founder1";
const OWNER = "owner2";
const MEMBER = "member3";
const SEEDED_PW = "password1";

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
});

const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

async function seedTeam(opts: { suspendOwner?: boolean } = {}) {
  await seedIdentity(db, {
    teams: [{ id: TEAM_A, slug: "alpha", founderUserId: FOUNDER }],
    users: [
      { id: FOUNDER, teamId: TEAM_A, role: "owner" },
      {
        id: OWNER,
        teamId: TEAM_A,
        role: "owner",
        suspended: opts.suspendOwner,
      },
      { id: MEMBER, teamId: TEAM_A, role: "member" },
    ],
  });
}

const founderOf = async (teamId: string) =>
  (
    await db
      .select({ founderUserId: teamsTable.founderUserId })
      .from(teamsTable)
      .where(eq(teamsTable.id, teamId))
      .limit(1)
  )[0]?.founderUserId ?? null;

test("the founder hands the team to another owner", async () => {
  await seedTeam();
  await asUser(FOUNDER, () =>
    transferTeamOwnership({ userId: OWNER, password: SEEDED_PW }),
  );
  assert.equal(await founderOf(TEAM_A), OWNER);
});

test("an assigned owner cannot hand the team to themselves", async () => {
  await seedTeam();
  await asUser(OWNER, async () => {
    await assert.rejects(
      () => transferTeamOwnership({ userId: MEMBER, password: SEEDED_PW }),
      /Only the team's primary owner/,
    );
  });
  assert.equal(await founderOf(TEAM_A), FOUNDER);
});

test("a wrong password refuses the transfer", async () => {
  await seedTeam();
  await asUser(FOUNDER, async () => {
    await assert.rejects(
      () => transferTeamOwnership({ userId: OWNER, password: "not-it" }),
      /password is not correct/,
    );
  });
  assert.equal(await founderOf(TEAM_A), FOUNDER);
});

test("a plain member is put on the Owner role by the transfer", async () => {
  await seedTeam();
  await asUser(FOUNDER, () =>
    transferTeamOwnership({ userId: MEMBER, password: SEEDED_PW }),
  );
  assert.equal(await founderOf(TEAM_A), MEMBER);

  const m = (
    await db
      .select({
        rank: membershipsTable.role,
        roleId: membershipsTable.roleId,
        granular: membershipsTable.granular,
        custom: membershipsTable.customCapabilities,
      })
      .from(membershipsTable)
      .where(
        and(
          eq(membershipsTable.userId, MEMBER),
          eq(membershipsTable.teamId, TEAM_A),
        ),
      )
      .limit(1)
  )[0]!;
  assert.equal(m.rank, "owner");
  assert.equal(m.granular, false);
  assert.equal(m.custom, false);
  assert.notEqual(m.roleId, null);

  const caps = await db
    .select({ capability: membershipCapabilitiesTable.capability })
    .from(membershipCapabilitiesTable)
    .innerJoin(
      membershipsTable,
      eq(membershipsTable.id, membershipCapabilitiesTable.membershipId),
    )
    .where(
      and(
        eq(membershipsTable.userId, MEMBER),
        eq(membershipsTable.teamId, TEAM_A),
      ),
    );
  assert.deepEqual(
    caps.map((c) => c.capability).sort(),
    [...capabilitiesForRole("owner")].sort(),
  );
});

test("a suspended account can't be handed the team", async () => {
  await seedTeam({ suspendOwner: true });
  await asUser(FOUNDER, async () => {
    await assert.rejects(
      () => transferTeamOwnership({ userId: OWNER, password: SEEDED_PW }),
      /suspended/,
    );
  });
  assert.equal(await founderOf(TEAM_A), FOUNDER);
});

test("somebody outside the team can't be handed it", async () => {
  await seedTeam();
  await asUser(FOUNDER, async () => {
    await assert.rejects(
      () => transferTeamOwnership({ userId: "nobody", password: SEEDED_PW }),
      /aren't a member of this team/,
    );
  });
  assert.equal(await founderOf(TEAM_A), FOUNDER);
});

test("after the transfer, protection follows the crown", async () => {
  await seedTeam();
  await asUser(FOUNDER, () =>
    transferTeamOwnership({ userId: OWNER, password: SEEDED_PW }),
  );

  await asUser(OWNER, async () => {
    await assert.rejects(
      () =>
        runWithIdentity({ userId: FOUNDER, teamId: TEAM_A }, () =>
          removeMember(OWNER),
        ),
      /primary owner can't be removed/,
    );
    await removeMember(FOUNDER);
  });
});

test("an API token can't hand the team over", async () => {
  await seedTeam();
  await assert.rejects(
    () =>
      runWithIdentity(
        {
          userId: FOUNDER,
          teamId: TEAM_A,
          token: {
            id: "tok_1",
            capabilities: ["view", "manage_team"],
            scope: null,
            instanceAdmin: false,
          },
        },
        () => transferTeamOwnership({ userId: OWNER, password: SEEDED_PW }),
      ),
    /API token can't access team ownership/,
  );
  assert.equal(await founderOf(TEAM_A), FOUNDER);
});
