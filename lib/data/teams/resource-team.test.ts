import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { teams } from "../../db/schema/control-plane/identity";
import {
  currentIdentity,
  runWithIdentity,
  type RequestIdentity,
} from "../../auth/request-context";
import { requireActiveTeamId, TwoFactorRequiredError } from "../../membership";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase, seedRun, seedS3 } from "../backup-test-helpers";
import { inTeamOf } from "./resource-team";

let db: TestDb;
let pg: PGlite;
const BOTH = "u_both";
const STRANGER = "u_stranger";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: BOTH, teamId: TEAM_A, role: "owner" },
      { id: STRANGER, teamId: TEAM_B, role: "owner" },
    ],
  });
  await db.insert(memberships).values({
    id: "mem_both_b",
    userId: BOTH,
    teamId: TEAM_B,
    role: "member",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_a", slug: "a", teamId: TEAM_A });
  await seedDatabase(db, { id: "db_a" });
  await seedS3(db, { id: "s3_a" });
  await seedRun(db, { id: "run_a", databaseId: "db_a", destinationId: "s3_a" });
});

const onTeamB = <T>(
  userId: string,
  fn: () => Promise<T>,
  rest: Partial<RequestIdentity> = {},
) => runWithIdentity({ userId, teamId: TEAM_B, ...rest }, fn);

const RESOURCES = [
  ["app", "prj_a"],
  ["database", "db_a"],
  ["backupRun", "run_a"],
] as const;

test("a resource is reached in its own team, whatever team the last tab opened", async () => {
  for (const [kind, id] of RESOURCES)
    assert.equal(
      await onTeamB(BOTH, () => inTeamOf(kind, id, requireActiveTeamId)),
      TEAM_A,
      kind,
    );
});

test("someone outside the team, or an unknown id, stays in the team they have open", async () => {
  for (const [kind, id] of RESOURCES) {
    assert.equal(
      await onTeamB(STRANGER, () => inTeamOf(kind, id, requireActiveTeamId)),
      TEAM_B,
      kind,
    );
    assert.equal(
      await onTeamB(BOTH, () => inTeamOf(kind, "gone", requireActiveTeamId)),
      TEAM_B,
      kind,
    );
  }
});

test("the resource's team keeps its two-factor rule", async () => {
  await db
    .update(teams)
    .set({ requireTwoFactor: true })
    .where(eq(teams.id, TEAM_A));
  await assert.rejects(
    onTeamB(BOTH, () => inTeamOf("app", "prj_a", requireActiveTeamId)),
    TwoFactorRequiredError,
  );
});

test("the sign-in and any token limits go along", async () => {
  const token: RequestIdentity["token"] = {
    id: "tok_1",
    capabilities: ["view"],
    scope: null,
    instanceAdmin: false,
  };
  const inside = await onTeamB(
    BOTH,
    () => inTeamOf("app", "prj_a", async () => currentIdentity()),
    { sessionId: "ses_1", token },
  );
  assert.deepEqual(inside, {
    userId: BOTH,
    teamId: TEAM_A,
    sessionId: "ses_1",
    token,
  });
});
