import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import {
  teamRoleCapabilities,
  teamRoles,
} from "../../db/schema/control-plane/access-control";
import type { Capability } from "../../types/identity";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import { matchTeamRole } from "./role-assignment";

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

const SET: Capability[] = ["view", "deploy_apps"];

async function role(
  id: string,
  opts: { teamId?: string; builtinKey?: string; scoped?: boolean } = {},
): Promise<void> {
  await db.insert(teamRoles).values({
    id,
    teamId: opts.teamId ?? TEAM_A,
    builtinKey: opts.builtinKey ?? null,
    name: id,
    description: null,
    requireTwoFactor: false,
    scoped: opts.scoped ?? false,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await db
    .insert(teamRoleCapabilities)
    .values(SET.map((capability) => ({ roleId: id, capability })));
}

beforeEach(async () => {
  await pg.exec(TRUNCATE_IDENTITY);
  await seedIdentity(db);
  // Inserted before the rank's own role, so only the ordering can pick the right one.
  await role("role_custom");
  await role("role_scoped", { scoped: true });
  await role("role_member", { builtinKey: "member" });
  await role("role_b", { teamId: TEAM_B, builtinKey: "member" });
});

test("a hand-picked set lands on the rank's own role first, then any unscoped one, never a scoped one", async () => {
  const match = (caps: Capability[]) =>
    matchTeamRole(getDb(), TEAM_A, "member", caps);

  assert.equal((await match(["deploy_apps", "view"]))?.id, "role_member");
  assert.equal(await match([...SET, "view_logs"]), null);

  await db.delete(teamRoles).where(eq(teamRoles.id, "role_member"));
  assert.equal((await match(SET))?.id, "role_custom");

  await db.delete(teamRoles).where(eq(teamRoles.id, "role_custom"));
  assert.equal(
    await match(SET),
    null,
    "a scoped role, or another team's, was matched",
  );
});
