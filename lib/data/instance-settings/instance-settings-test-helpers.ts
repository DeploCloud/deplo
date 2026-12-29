import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../identity-test-helpers";

export let db: TestDb;
export let pg: PGlite;

export const ADMIN = "admin1";
export const MEMBER = "member2";

export const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

/** Registers the database, the fakes and what each test starts from. */
export function instanceSettingsFixture(): void {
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
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      ],
    });
  });
}
