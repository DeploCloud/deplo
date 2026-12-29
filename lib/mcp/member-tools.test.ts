import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { runWithIdentity } from "../auth/request-context";
import { getCurrentUser } from "../auth/current-user";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import { authenticateToken } from "../data/tokens/authenticate";
import { createToken } from "../data/tokens/mint";
import { __setTestDb, __resetTestDb } from "../db/client";
import { memberships } from "../db/schema/control-plane/access-control";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { getActiveTeamId, reachableCapabilities } from "../membership";
import { ALL_CAPABILITIES } from "../types/identity";
import { runGraphql } from "./execute";
import { runTool } from "./run-tool-test-helpers";
import { MCP_TOOLS } from "./tools/catalog";

const VIEWER = "user_viewer";
const OUTSIDER = "user_outsider";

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

beforeEach(async () => {
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
      { id: OUTSIDER, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
});

test("save_shared_var changes a value without changing where it applies", async () => {
  const { raw } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () => createToken({ name: "mcp", capabilities: ALL_CAPABILITIES }),
  );
  const identity = (await authenticateToken(raw, null))!;
  const save = async (input: Record<string, unknown>) => {
    const { data, error } = await runTool(identity, "save_shared_var", input);
    assert.equal(error, undefined);
    return (data as { saveSharedVar: { id: string; teamWide: boolean } })
      .saveSharedVar;
  };
  const made = await save({ key: "REGION", value: "eu", teamWide: true });
  assert.equal(made.teamWide, true);
  const edited = await save({ id: made.id, key: "REGION", value: "us" });
  assert.equal(edited.teamWide, true);
});

/** Runs one MCP tool as the Owner's token: its own input schema, variables and document. */
async function call(name: string, input: Record<string, unknown>) {
  const { raw } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () => createToken({ name: "mcp", capabilities: ALL_CAPABILITIES }),
  );
  const identity = await authenticateToken(raw, null);
  assert.ok(identity);
  const tool = MCP_TOOLS.find((t) => t.name === name)!;
  return runWithIdentity(identity, async () =>
    runGraphql(tool.query, tool.variables!(tool.input!.parse(input) as never), {
      viewer: await getCurrentUser(),
      teamId: await getActiveTeamId(),
      capabilities: await reachableCapabilities(),
      via: "token" as const,
      identity,
    }),
  );
}

const rank = async (userId: string) =>
  (
    await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, userId))
  ).map((m) => m.role);

test("add_member and update_member take a hand-picked set with no role", async () => {
  const added = await call("add_member", {
    userId: OUTSIDER,
    capabilities: ["view", "view_logs"],
  });
  assert.equal(added.error, undefined);
  assert.deepEqual(
    (added.data as { addExistingMember: { capabilities: string[] } })
      .addExistingMember.capabilities,
    ["view", "view_logs"],
  );
  assert.deepEqual((await rank(OUTSIDER)).sort(), ["member", "owner"]);

  const updated = await call("update_member", {
    userId: VIEWER,
    capabilities: ["view", "deploy_apps"],
  });
  assert.equal(updated.error, undefined);
  assert.deepEqual(
    (updated.data as { updateMember: { capabilities: string[] } }).updateMember
      .capabilities,
    ["view", "deploy_apps"],
  );
  // The rank was not named, so it stays.
  assert.deepEqual(await rank(VIEWER), ["viewer"]);
});

test("with neither a role nor a capability they still ask for a role", async () => {
  for (const input of [{}, { capabilities: [] }]) {
    const r = await call("update_member", { userId: VIEWER, ...input });
    assert.match(r.error ?? "", /Choose a role for this member/);
  }
});
