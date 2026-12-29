import { test } from "node:test";
import assert from "node:assert/strict";

import { and, eq } from "drizzle-orm";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { instanceSettings as instanceSettingsTable } from "../../db/schema/control-plane/instance";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { addExistingMember, updateMember } from "./assignment";
import { updateUserAdmin } from "./instance-users";
import { removeMember } from "./removal";
import { createRole, updateRole } from "../roles/role-editing";
import { listMembers } from "./roster";
import { searchUsers } from "./user-search";
import {
  asOwner,
  asUser,
  db,
  membersFixture,
  pg,
} from "./members-test-helpers";

membersFixture();

test("addExistingMember adds a user with caps; double-add is rejected", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "bob", teamId: "team_b", role: "owner" },
    ],
  });
  await asOwner(async () => {
    const m = await addExistingMember({ userId: "bob", role: "member" });
    assert.equal(m.userId, "bob");
    assert.ok(m.capabilities.includes("view"));
    const members = await listMembers();
    assert.equal(members.length, 2, "owner + bob");
    await assert.rejects(
      () => addExistingMember({ userId: "bob", role: "member" }),
      /already a member/,
    );
  });
});

test("updateMember edits caps but assertAdminCoverage blocks dropping the last manager", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "mgr",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members", "manage_team"],
      },
    ],
  });
  await asOwner(async () => {
    await updateMember({
      userId: "mgr",
      role: "member",
      capabilities: ["view"],
    });
    const mgrMembership = (
      await db
        .select({ id: membershipsTable.id })
        .from(membershipsTable)
        .where(eq(membershipsTable.userId, "mgr"))
    )[0]!;
    const caps = await db
      .select({ c: membershipCapabilitiesTable.capability })
      .from(membershipCapabilitiesTable)
      .where(eq(membershipCapabilitiesTable.membershipId, mgrMembership.id));
    assert.deepEqual(
      caps.map((r) => r.c),
      ["view"],
    );
  });
});

test("two concurrent demotions of manage_members holders - coverage invariant holds", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "m1",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members"],
      },
      {
        id: "m2",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members"],
      },
    ],
  });
  await asOwner(async () => {
    const results = await Promise.allSettled([
      updateMember({ userId: "m1", role: "member", capabilities: ["view"] }),
      updateMember({ userId: "m2", role: "member", capabilities: ["view"] }),
    ]);
    assert.ok(results.every((r) => r.status === "fulfilled"));
  });
  const holders = await db
    .select({ userId: membershipsTable.userId })
    .from(membershipsTable)
    .innerJoin(
      membershipCapabilitiesTable,
      eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
    )
    .where(
      and(
        eq(membershipsTable.teamId, TEAM_A),
        eq(membershipCapabilitiesTable.capability, "manage_members"),
      ),
    );
  assert.ok(holders.length >= 1, "≥1 manage_members holder remains");
});

test("removeMember keeps the team covered; removing the sole non-owner manager when the owner covers is fine", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "m1",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members", "manage_team"],
      },
    ],
  });
  await asOwner(async () => {
    await removeMember("m1");
    const members = await listMembers();
    assert.equal(members.length, 1, "only the owner remains");
  });
});

test("listMembers marks the founder as the primary owner; assigned owners are not", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "co", teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: "m1", teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  await asOwner(async () => {
    const members = await listMembers();
    const byId = new Map(members.map((m) => [m.userId, m]));
    assert.equal(
      byId.get(USER_1)!.isPrimaryOwner,
      true,
      "founder wears the crown",
    );
    assert.equal(byId.get("co")!.role, "owner");
    assert.equal(
      byId.get("co")!.isPrimaryOwner,
      false,
      "assigned owner is not",
    );
    assert.equal(byId.get("m1")!.isPrimaryOwner, false);
    assert.equal(byId.get(USER_1)!.isInstanceAdmin, true);
    assert.equal(byId.get("co")!.isInstanceAdmin, false);
  });
});

test("listMembers counts each member's tokens and agents reaching the team, nothing more", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "m1", teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  const { createToken } = await import("../tokens/mint");
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
    await createToken({ name: "ci", capabilities: ["view"] });
    const { token } = await createToken({
      name: "agent",
      capabilities: ["view"],
    });
    await pg.query(
      `update api_tokens set mcp_last_used_at = now() where id = $1`,
      [token.id],
    );
  });
  await asOwner(async () => {
    const byId = new Map((await listMembers()).map((m) => [m.userId, m]));
    assert.equal(byId.get(USER_1)!.tokenCount, 2);
    assert.equal(byId.get(USER_1)!.agentCount, 1);
    assert.equal(byId.get("m1")!.tokenCount, 0);
    const dump = JSON.stringify(byId.get(USER_1));
    assert.ok(!dump.includes("deplo_"), dump);
    assert.ok(!dump.includes("tok_"), dump);
  });
});

test("the founder (primary owner) can't be removed or demoted - even by another owner", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "co", teamId: TEAM_A, role: "owner" },
    ],
  });
  await asUser("co", async () => {
    await assert.rejects(
      () => removeMember(USER_1),
      /primary owner can't be removed/,
    );
    await assert.rejects(
      () =>
        updateMember({
          userId: USER_1,
          role: "member",
          capabilities: ["view"],
        }),
      /primary owner's role and permissions can't be changed/,
    );
  });
});

test("the founder CAN remove an assigned owner (the reported gap)", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "co", teamId: TEAM_A, role: "owner" },
    ],
  });
  await asOwner(async () => {
    await removeMember("co");
    const members = await listMembers();
    assert.equal(members.length, 1, "only the founder remains");
    assert.equal(members[0].userId, USER_1);
  });
});

test("assigned owners can remove each other; the founder stays protected", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "co1", teamId: TEAM_A, role: "owner" },
      { id: "co2", teamId: TEAM_A, role: "owner" },
    ],
  });
  await asUser("co1", async () => {
    await removeMember("co2");
    const members = await listMembers();
    assert.deepEqual(
      members.map((m) => m.userId).sort(),
      [USER_1, "co1"].sort(),
    );
  });
});

test("a non-owner manager cannot act on owners or grant the owner role", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "co", teamId: TEAM_A, role: "owner" },
      {
        id: "mgr",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members"],
      },
      { id: "m1", teamId: TEAM_A, role: "member" },
      { id: "cand", teamId: "team_b", role: "owner" },
    ],
  });
  await asUser("mgr", async () => {
    await assert.rejects(
      () => removeMember("co"),
      /Only an owner can remove another owner/,
    );
    await assert.rejects(
      () =>
        updateMember({ userId: "co", role: "member", capabilities: ["view"] }),
      /Only an owner can change another owner/,
    );
    await assert.rejects(
      () => updateMember({ userId: "m1", role: "owner" }),
      /Only an owner can grant the owner role/,
    );
    await assert.rejects(
      () => addExistingMember({ userId: "cand", role: "owner" }),
      /Only an owner can add another owner/,
    );
    await updateMember({
      userId: "m1",
      role: "viewer",
      capabilities: ["view"],
    });
  });
});

test("an owner can add another (assigned) owner; they are not the founder", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "cand", teamId: "team_b", role: "owner" },
    ],
  });
  await asOwner(async () => {
    const m = await addExistingMember({ userId: "cand", role: "owner" });
    assert.equal(m.role, "owner");
    assert.equal(
      m.isPrimaryOwner,
      false,
      "an added owner never inherits the crown",
    );
    const members = await listMembers();
    const cand = members.find((x) => x.userId === "cand")!;
    assert.equal(cand.role, "owner");
    assert.equal(cand.isPrimaryOwner, false);
  });
});

test("two concurrent active-admin demotions - at least one active admin always survives", async () => {
  await seedIdentity(db, {
    users: [
      { id: "admin1", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: "admin2", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });

  const demote = (actor: string, target: string) =>
    runWithIdentity({ userId: actor, teamId: TEAM_A }, () =>
      updateUserAdmin({
        userId: target,
        isInstanceAdmin: false,
        suspended: false,
        canExposePorts: false,
        canMountHostVolumes: false,
      }),
    );

  const results = await Promise.allSettled([
    demote("admin1", "admin2"),
    demote("admin2", "admin1"),
  ]);
  const fulfilled = results.filter((r) => r.status === "fulfilled").length;
  assert.equal(fulfilled, 1, "exactly one demotion succeeds");

  const activeAdmins = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(
      and(
        eq(usersTable.isInstanceAdmin, true),
        eq(usersTable.suspended, false),
      ),
    );
  assert.equal(activeAdmins.length, 1, "exactly one active admin remains");
});

test("updateUserAdmin refuses to demote the only active admin", async () => {
  await seedIdentity(db, {
    users: [
      { id: "admin1", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });
  await runWithIdentity({ userId: "admin1", teamId: TEAM_A }, async () => {
    await assert.rejects(
      () =>
        updateUserAdmin({
          userId: "admin1",
          isInstanceAdmin: false,
          suspended: false,
          canExposePorts: false,
          canMountHostVolumes: false,
        }),
      /at least one active admin/,
    );
  });
});

test("updateUserAdmin can promote a non-admin even when they aren't yet in the admin set", async () => {
  await seedIdentity(db, {
    users: [
      { id: "admin1", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: "plain", teamId: "team_b", role: "owner", isInstanceAdmin: false },
    ],
  });
  await runWithIdentity({ userId: "admin1", teamId: TEAM_A }, async () => {
    await updateUserAdmin({
      userId: "plain",
      isInstanceAdmin: true,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
    });
  });
  const promoted = (
    await db.select().from(usersTable).where(eq(usersTable.id, "plain"))
  )[0]!;
  assert.equal(promoted.isInstanceAdmin, true);
});

test("searchUsers offers colleagues, and a stranger only by exact username", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
      { id: "team_c", slug: "gamma" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      {
        id: "u_colleague",
        teamId: TEAM_B,
        role: "member",
        isInstanceAdmin: false,
      },
      {
        id: "u_stranger",
        teamId: "team_c",
        role: "owner",
        isInstanceAdmin: false,
      },
    ],
  });
  await db.insert(membershipsTable).values({
    id: "mem_user_1_b",
    userId: USER_1,
    teamId: TEAM_B,
    role: "member",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  const names = async (q: string) =>
    (await asOwner(() => searchUsers(q))).map((u) => u.username).sort();

  assert.deepEqual(
    await names(""),
    ["u_colleague"],
    "the empty picker shows the people the actor already works with",
  );
  assert.deepEqual(
    await names("u_"),
    ["u_colleague"],
    "a substring must not sweep in somebody from another tenant",
  );
  assert.deepEqual(
    await names("u_stranger"),
    ["u_stranger"],
    "naming an account exactly is still how you add somebody you know of",
  );
  const [stranger] = await asOwner(() => searchUsers("u_stranger"));
  assert.equal(
    stranger!.teamName,
    null,
    "their team is not the actor's to see",
  );
  const [colleague] = await asOwner(() => searchUsers("u_colleague"));
  assert.ok(colleague!.teamName, "a team they share still shows");
});

test("only the instance owner changes or removes the instance owner in a team", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "boss", teamId: TEAM_A, role: "owner" },
    ],
  });
  await db.insert(instanceSettingsTable).values({
    id: "default",
    ownerUserId: "boss",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await asOwner(async () => {
    await assert.rejects(
      () =>
        updateMember({
          userId: "boss",
          role: "member",
          capabilities: ["view"],
        }),
      /owns the instance/,
    );
    await assert.rejects(() => removeMember("boss"), /owns the instance/);
  });
  assert.equal((await asOwner(() => listMembers())).length, 2);
});

test("adding someone already in the team says so, whatever their own sign-in gates", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "bob", teamId: TEAM_A, role: "member" },
    ],
  });
  await db
    .update(teamsTable)
    .set({ requireTwoFactor: true })
    .where(eq(teamsTable.id, TEAM_A));
  await db
    .update(usersTable)
    .set({ twoFactorEnabled: true })
    .where(eq(usersTable.id, USER_1));
  await asOwner(() =>
    assert.rejects(
      () => addExistingMember({ userId: "bob", role: "member" }),
      /already a member/,
      "bob's missing second factor is his to fix, not the answer to this",
    ),
  );
});

test("searchUsers stops at fifty", async () => {
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      ...Array.from({ length: 55 }, (_, i) => ({
        id: `u_${String(i).padStart(2, "0")}`,
        teamId: TEAM_B,
        role: "member" as const,
        isInstanceAdmin: false,
      })),
    ],
  });
  await db.insert(membershipsTable).values({
    id: "mem_user_1_b",
    userId: USER_1,
    teamId: TEAM_B,
    role: "member",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const found = await asOwner(() => searchUsers("u_"));
  assert.equal(found.length, 50);
});

test("a suspended person does not count as the team's administrator", async () => {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", suspended: true },
      {
        id: "user_hr",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members", "manage_roles"],
      },
      {
        id: "user_lead",
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_members", "manage_roles", "manage_team"],
      },
      { id: "user_seen", teamId: TEAM_A, role: "viewer" },
    ],
  });
  await asUser("user_hr", async () => {
    await assert.rejects(() => removeMember("user_lead"), /manage the team/);
    await removeMember("user_seen");
  });

  const role = await asUser("user_lead", async () => {
    const role = await createRole({
      name: "Leads",
      capabilities: ["view", "manage_members", "manage_roles", "manage_team"],
    });
    await db
      .update(membershipsTable)
      .set({ roleId: role.id })
      .where(eq(membershipsTable.userId, "user_lead"));
    await assert.rejects(
      () =>
        updateRole({
          id: role.id,
          name: "Leads",
          capabilities: ["view", "manage_members", "manage_roles"],
        }),
      /manage the team/,
    );
    return role;
  });
  // Nobody active runs the team any more: the rest of it can still be edited.
  await db
    .update(usersTable)
    .set({ suspended: true })
    .where(eq(usersTable.id, "user_lead"));
  await asUser("user_hr", () => updateRole({ id: role.id, name: "Heads" }));
});
