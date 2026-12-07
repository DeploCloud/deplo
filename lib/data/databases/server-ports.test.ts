import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { eq } from "drizzle-orm";
import { users } from "../../db/schema/control-plane/identity";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import { generateAvailableDbPort } from "./server-ports";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, {
    users: [
      { id: "u_owner", teamId: TEAM_A, role: "owner" },
      {
        id: "u_viewer",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view"],
      },
    ],
  });
  // Holds the port grant, so only the missing Capability can refuse it.
  await db
    .update(users)
    .set({ canExposePorts: true })
    .where(eq(users.id, "u_viewer"));
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

test("generateAvailableDbPort: needs create_databases, as its field says", async () => {
  await assert.rejects(
    runWithIdentity({ userId: "u_viewer", teamId: TEAM_A }, () =>
      generateAvailableDbPort({}),
    ),
    /Create databases/i,
  );
});
