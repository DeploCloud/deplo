import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import { apiTokens } from "../../db/schema/control-plane/api-tokens";
import { folders } from "../../db/schema/control-plane/projects";
import { users } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import type { Capability } from "../../types/identity";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../leaf-test-helpers";
import { TRUNCATE, alsoMemberOfB, asUser1 } from "./tokens-test-helpers";
import {
  loadScope,
  resolveScopeInput,
  validateScope,
  writeScope,
} from "./scope";

let db: TestDb;
let pg: PGlite;
const T0 = "2026-01-01T00:00:00.000Z";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const folder = (id: string, parentId: string | null = null) => ({
  id,
  teamId: TEAM_A,
  name: id,
  parentId,
  color: null,
  ownerUserId: USER_1,
  projectId: null,
  createdAt: T0,
  updatedAt: T0,
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE} truncate table servers restart identity cascade;`);
  await seedIdentity(db);
  await seedServer(db);
  await db
    .insert(folders)
    .values([folder("fld_a"), folder("fld_a_child", "fld_a"), folder("fld_b")]);
  await seedApp(db, { id: "prj_in", folderId: "fld_a_child" });
  await seedApp(db, { id: "prj_out", slug: "out" });
});

test("a token either administers the instance or is limited, and only an instance admin may ask for the first", async () => {
  await asUser1(async () => {
    await assert.rejects(
      () => validateScope({ instanceAdmin: true, folderIds: ["fld_a"] }),
      /can't administer the instance/,
    );
    assert.deepEqual(await validateScope({ instanceAdmin: true }), {
      scoped: false,
      instanceAdmin: true,
    });
    assert.deepEqual(await validateScope({ appIds: ["prj_in"] }), {
      scoped: true,
      instanceAdmin: false,
    });
  });
  await db.update(users).set({ isInstanceAdmin: false });
  await assert.rejects(
    () => asUser1(() => validateScope({ instanceAdmin: true })),
    /Only an instance admin/,
  );
});

test("a token limited to a folder mints only inside that folder's subtree", async () => {
  const fromFolderToken = <T>(fn: () => Promise<T>) =>
    runWithIdentity(
      {
        userId: USER_1,
        teamId: TEAM_A,
        token: {
          id: "tok_folder",
          capabilities: ["view", "manage_tokens"] as Capability[],
          instanceAdmin: false,
          scope: {
            teamIds: [TEAM_A],
            wholeTeamIds: [],
            projectIds: [],
            folderIds: ["fld_a", "fld_a_child"],
            appIds: [],
            appProjectIds: [],
          },
        },
      },
      fn,
    );
  const resolve = (input: Parameters<typeof resolveScopeInput>[0]) =>
    fromFolderToken(() => resolveScopeInput(input, USER_1));

  assert.deepEqual((await resolve({ appIds: ["prj_in"] })).teamsReached, [
    TEAM_A,
  ]);
  await resolve({ folderIds: ["fld_a_child"] });
  await assert.rejects(
    () => resolve({ appIds: ["prj_out"] }),
    /outside its own scope/,
  );
  await assert.rejects(
    () => resolve({ folderIds: ["fld_b"] }),
    /outside its own scope/,
  );
});

test("a written scope loads back with a ticked team narrowed by its own parts only", async () => {
  await alsoMemberOfB(db);
  await db.insert(apiTokens).values({
    id: "tok_1",
    userId: USER_1,
    name: "ci",
    tokenHash: "hash",
    prefix: "deplo_x",
    scoped: true,
    createdAt: T0,
  });
  await getDb().transaction((tx) =>
    writeScope(tx, "tok_1", {
      teamIds: [TEAM_A, TEAM_B],
      projectIds: [],
      folderIds: ["fld_a"],
      appIds: [],
      teamsReached: [TEAM_A, TEAM_B],
    }),
  );
  const scope = await loadScope("tok_1");
  assert.deepEqual(scope.wholeTeamIds, [TEAM_B]);
  assert.deepEqual(scope.teamIds.sort(), [TEAM_A, TEAM_B]);
  assert.deepEqual(scope.folderIds.sort(), ["fld_a", "fld_a_child"]);
  assert.deepEqual(scope.appIds, []);
});
