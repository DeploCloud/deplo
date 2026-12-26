import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { users } from "../../db/schema/control-plane/identity";
import { seedIdentity, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { deleteUsersLeftWithoutTeam } from "./empty-team";

const PROFILE = Symbol.for("deplo.instance-profile");

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
});
after(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  __resetTestDb();
  await pg.close();
});

test("a person given a team while the others go keeps their account", async () => {
  await seedIdentity(db, {
    users: ["user_gone", "user_back"].map((id) => ({
      id,
      teamId: TEAM_A,
      role: "member" as const,
    })),
  });
  await db.delete(memberships);
  // The new team lands between the two deletes.
  await pg.exec(`
    create function rejoin() returns trigger as $$ begin
      insert into memberships (id, user_id, team_id, role, created_at)
        select 'mem_back', id, '${TEAM_B}', 'owner', now() from users
        where id = case old.id when 'user_gone' then 'user_back' else 'user_gone' end;
      return old;
    end $$ language plpgsql;
    create trigger rejoin after delete on users for each row execute function rejoin();`);
  await deleteUsersLeftWithoutTeam(["user_gone", "user_back"]);
  assert.equal((await db.select().from(users)).length, 1);
  assert.equal((await db.select().from(memberships)).length, 1);
});
