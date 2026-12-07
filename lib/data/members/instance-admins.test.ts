import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { instanceAdminNames } from "./instance-admins";

describe("instanceAdminNames", () => {
  let pg: PGlite;
  before(async () => {
    const t = await makeTestDb();
    pg = t.pg;
    __setTestDb(t.db);
    await seedIdentity(t.db, {
      users: [
        { id: "ada", teamId: TEAM_A, role: "owner" },
        { id: "bob", teamId: TEAM_A, role: "member" },
        { id: "cy", teamId: TEAM_B, role: "owner", suspended: true },
        { id: "dee", teamId: TEAM_B, role: "owner" },
      ],
    });
  });
  after(async () => {
    __resetTestDb();
    await pg.close();
  });

  it("lists the active instance admins of every team to a member", async () => {
    const names = await runWithIdentity({ userId: "bob", teamId: TEAM_A }, () =>
      instanceAdminNames(),
    );
    assert.deepEqual([...names].sort(), ["ada", "dee"]);
  });
});
