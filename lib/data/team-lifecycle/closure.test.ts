import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { type TestDb } from "../../db/test-harness";
import { __setTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { memberships } from "../../db/schema/control-plane/access-control";
import { activities } from "../../db/schema/control-plane/activity";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import {
  hasCapability,
  membershipFor,
  requireCapability,
  teamsForUser,
  teamsWhereUserHolds,
} from "../../membership";
import { tokenReach } from "../tokens/reach";
import { invalidateFrozen } from "../deplo-move/freeze";
import { purgeTeam } from "../teams/delete";
import { nowIso } from "../../ids";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { reactivateTeam } from "./suspension";
import {
  cancelTeamClosure,
  closeTeam,
  closureHeld,
  myClosingTeams,
  runDueTeamClosures,
  setTeamClosureGraceDays,
} from "./closure";
import { runLifecycleSweep } from "./sweep";
import { withRequestCache } from "../../request-cache";
import { listInstanceTeams } from "./list";
import {
  ALSO_B,
  MEMBER,
  ONLY_HERE,
  STAFF,
  as,
  asOrigin,
  db,
  instanceActivity,
  refusal,
  staff,
  teamLifecycleFixture,
} from "./team-lifecycle-test-helpers";

teamLifecycleFixture();

const DAY = 86_400_000;

const waitForTeardowns = async () => {
  // The stacks go in the background: wait, or that write lands in the next file's database.
  for (let i = 0; i < 200 && (await db.$count(pendingTeardowns)) > 0; i++)
    await new Promise((r) => setTimeout(r, 25));
  assert.equal(await db.$count(pendingTeardowns), 0, "every stack torn down");
};

describe("closure (DEP-279)", () => {
  test("suspends now, and on a Deplo with Origin deletes after the grace period with whoever is left with no team", async () => {
    await staff(() => setTeamClosureGraceDays(3));
    const at = await staff(() => closeTeam(TEAM_A));
    const days = (Date.parse(at) - Date.now()) / DAY;
    assert.ok(days > 2.99 && days <= 3, `closes in ${days} days`);
    const [t] = await db
      .select({ s: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.ok(t.s, "closing suspends");
    await assert.rejects(
      staff(() => reactivateTeam(TEAM_A)),
      refusal("teams.closing.cancelFirst"),
    );

    assert.equal(await runDueTeamClosures(new Date()), 0, "not due yet");
    asOrigin();
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 4 * DAY)), 1);
    await waitForTeardowns();
    const left = await db.select({ id: teamsTable.id }).from(teamsTable);
    assert.deepEqual(
      left.map((x) => x.id),
      [TEAM_B],
    );
    assert.equal(
      (await db.select().from(appsTable).where(eq(appsTable.teamId, TEAM_A)))
        .length,
      0,
    );
    const people = (await db.select({ id: usersTable.id }).from(usersTable))
      .map((u) => u.id)
      .sort();
    assert.deepEqual(people, [ALSO_B, STAFF].sort(), "the team-less are gone");
  });

  test("a standard Deplo deletes the closed team but keeps every account", async () => {
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 8 * DAY)), 1);
    await waitForTeardowns();
    assert.deepEqual(
      (await db.select({ id: teamsTable.id }).from(teamsTable)).map(
        (x) => x.id,
      ),
      [TEAM_B],
    );
    const people = (await db.select({ id: usersTable.id }).from(usersTable))
      .map((u) => u.id)
      .sort();
    assert.deepEqual(people, [ALSO_B, MEMBER, ONLY_HERE, STAFF, USER_1].sort());
  });

  test("a purge for a due closure keeps a team whose closure was cancelled meanwhile", async () => {
    await staff(() => closeTeam(TEAM_A));
    // A cancel from another process: no lock of this one is held.
    await db
      .update(teamsTable)
      .set({ terminateAfter: null })
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(
      await purgeTeam(TEAM_A, new Date(Date.now() + 30 * DAY)),
      false,
    );
    assert.equal((await db.select().from(teamsTable)).length, 2);
    assert.equal(await db.$count(pendingTeardowns), 0, "nothing torn down");
  });

  test("a cancel landing after the first read is caught by the row lock", async () => {
    await staff(() => closeTeam(TEAM_A));
    let cancelled = false;
    // The cancel lands just before the delete's transaction: past the first read, before the locked one.
    const racing = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== "transaction") return Reflect.get(target, key, receiver);
        return async (...args: Parameters<TestDb["transaction"]>) => {
          if (!cancelled) {
            cancelled = true;
            await target
              .update(teamsTable)
              .set({ terminateAfter: null })
              .where(eq(teamsTable.id, TEAM_A));
          }
          return target.transaction(...args);
        };
      },
    });
    __setTestDb(racing);
    try {
      assert.equal(
        await purgeTeam(TEAM_A, new Date(Date.now() + 30 * DAY)),
        false,
      );
    } finally {
      __setTestDb(db);
    }
    assert.ok(cancelled, "the first read let it through");
    assert.equal((await db.select().from(teamsTable)).length, 2);
    assert.equal(await db.$count(pendingTeardowns), 0, "nothing torn down");
  });

  test("changing the grace period is in the activity", async () => {
    await staff(() => setTeamClosureGraceDays(3));
    const [row] = await db
      .select({ key: activities.messageKey, teamId: activities.teamId })
      .from(activities)
      .where(eq(activities.type, "instance"));
    assert.deepEqual(row, { key: "teams.graceDaysSet", teamId: null });
  });

  test("the sweep purges a team past terminate_after", async () => {
    await staff(() => closeTeam(TEAM_A));
    await runLifecycleSweep(new Date(Date.now() + 6 * DAY));
    assert.equal((await db.select().from(teamsTable)).length, 2, "in grace");
    await runLifecycleSweep(new Date(Date.now() + 8 * DAY));
    await waitForTeardowns();
    const left = await db.select({ id: teamsTable.id }).from(teamsTable);
    assert.deepEqual(
      left.map((x) => x.id),
      [TEAM_B],
    );
  });

  test("hides the team from its members like one they are not in, until it is cancelled", async () => {
    const ids = async (userId: string) =>
      (await teamsForUser(userId)).map((t) => t.id);
    await staff(() => closeTeam(TEAM_A));
    assert.deepEqual(await ids(MEMBER), []);
    assert.deepEqual(await ids(ALSO_B), [TEAM_B]);
    assert.equal(await membershipFor(USER_1, TEAM_A), null);
    assert.equal(
      (await teamsWhereUserHolds(USER_1, "view")).has(TEAM_A),
      false,
    );
    assert.deepEqual(await tokenReach(USER_1), [], "the bearer API too");
    await assert.rejects(as(MEMBER, () => requireCapability("view")));
    assert.deepEqual(
      (await as(MEMBER, () => myClosingTeams())).map((t) => t.id),
      [TEAM_A],
    );
    const row = (await staff(() => listInstanceTeams())).find(
      (r) => r.id === TEAM_A,
    );
    assert.ok(row?.closesAt, "staff still see and manage it");

    await staff(() => cancelTeamClosure(TEAM_A));
    assert.deepEqual(await ids(MEMBER), [TEAM_A]);
    assert.deepEqual(await as(MEMBER, () => myClosingTeams()), []);
    assert.equal(await as(USER_1, () => hasCapability("view")), true);
    assert.equal(
      await as(USER_1, () => hasCapability("deploy_apps")),
      false,
      "back as suspended",
    );
  });

  test("cancelTeamClosure inside grace restores the team", async () => {
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));
    const [t] = await db
      .select({ at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(t.at, null);
    assert.deepEqual(
      (await teamsForUser(MEMBER)).map((x) => x.id),
      [TEAM_A],
    );
    assert.deepEqual((await instanceActivity(TEAM_A)).sort(), [
      "teams.closing",
      "teams.closingCancelled",
      "teams.suspended",
    ]);
  });

  test("a cancelled closure deletes nothing and stays suspended", async () => {
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 30 * DAY)), 0);
    const [t] = await db
      .select({ s: teamsTable.suspendedAt, at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.ok(t.s);
    assert.equal(t.at, null);
    await staff(() => reactivateTeam(TEAM_A));
  });

  test("the sweep does nothing while this Deplo is frozen for a move", async () => {
    await staff(() => closeTeam(TEAM_A));
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_1",
      side: "target",
      state: "copying",
      startedBy: "test",
      createdAt: now,
      updatedAt: now,
    });
    invalidateFrozen();
    assert.equal(await runDueTeamClosures(new Date(Date.now() + 30 * DAY)), 0);
    assert.equal((await db.select().from(teamsTable)).length, 2);
  });

  const copied = (
    id: string,
    state: string,
    finishedAt: string | null = null,
  ) => {
    const now = nowIso();
    return db
      .insert(deploMoves)
      .values({
        id,
        side: "source",
        state,
        startedBy: "test",
        finishedAt,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: deploMoves.id,
        set: { state, finishedAt },
      });
  };
  const hourAgo = () => new Date(Date.now() - 3_600_000).toISOString();
  const due = () => new Date(Date.now() + 30 * DAY);
  const held = async () =>
    (await staff(() => listInstanceTeams())).find((t) => t.id === TEAM_A)
      ?.closureHeld;

  test("while this Deplo is being copied no closure runs; a code nobody used or a cancelled copy holds none", async () => {
    await staff(() => closeTeam(TEAM_A));
    await copied("dmove_old", "copying");
    await runLifecycleSweep(due());
    assert.equal(await runDueTeamClosures(due()), 0);
    // The date stands: a cancelled copy lets the closure run.
    assert.equal(await held(), false);
    for (const state of ["armed", "bound", "cancelled"]) {
      await copied("dmove_old", state);
      assert.equal(await closureHeld(null), false, state);
    }
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure decided before the copy ended is held, and runs once cancelled and closed again", async () => {
    await staff(() => closeTeam(TEAM_A));
    await copied("dmove_old", "done", nowIso());
    await runLifecycleSweep(due());
    assert.equal(await runDueTeamClosures(due()), 0);
    assert.equal(await held(), true);

    // Closing it again without cancelling keeps the first decision, as it keeps its date.
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), true);

    await new Promise((r) => setTimeout(r, 5));
    await staff(() => cancelTeamClosure(TEAM_A));
    const [cancelled] = await db
      .select({ since: teamsTable.closingSince })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    assert.equal(cancelled!.since, null);
    assert.equal(await held(), false);
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure decided after one copy is held by the next, and a cancelled copy changes nothing", async () => {
    await copied("dmove_1", "done", hourAgo());
    await staff(() => closeTeam(TEAM_A));
    assert.equal(await held(), false);
    await copied("dmove_2", "copying");
    assert.equal(await runDueTeamClosures(due()), 0);
    await copied("dmove_2", "done", nowIso());
    assert.equal(await held(), true);
    assert.equal(await runDueTeamClosures(due()), 0);
    await copied("dmove_2", "cancelled");
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("a closure with no decision date is held only on a copied Deplo", async () => {
    await staff(() => closeTeam(TEAM_A));
    await db.update(teamsTable).set({ closingSince: null });
    await copied("dmove_old", "done", hourAgo());
    assert.equal(await held(), true);
    assert.equal(await runDueTeamClosures(due()), 0);
    await db.delete(deploMoves);
    assert.equal(await held(), false);
    assert.equal(await runDueTeamClosures(due()), 1);
    await waitForTeardowns();
  });

  test("staff cannot close the only team they are in; another admin can, and with a second team they can too", async () => {
    await assert.rejects(
      staff(() => closeTeam(TEAM_B)),
      refusal("teams.closing.onlyTeam"),
    );
    const [b] = await db
      .select({ s: teamsTable.suspendedAt, at: teamsTable.terminateAfter })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_B));
    assert.deepEqual(b, { s: null, at: null }, "nothing was stopped");

    // Not in it: closing it takes no team from them.
    await staff(() => closeTeam(TEAM_A));
    await staff(() => cancelTeamClosure(TEAM_A));

    await db.insert(memberships).values({
      id: "mem_staff_in_a",
      userId: STAFF,
      teamId: TEAM_A,
      role: "member",
      createdAt: nowIso(),
    });
    // One request closing both: the second sees what the first did.
    const both = await staff(() =>
      withRequestCache(async () => {
        const at = await closeTeam(TEAM_B);
        await assert.rejects(
          closeTeam(TEAM_A),
          refusal("teams.closing.onlyTeam"),
        );
        // Asked again for a team already closing: its date, as before.
        assert.equal(await closeTeam(TEAM_B), at);
        return at;
      }),
    );
    assert.ok(both);
    assert.deepEqual(
      (await teamsForUser(STAFF)).map((t) => t.id),
      [TEAM_A],
    );
  });

  test("only an instance admin closes or cancels", async () => {
    await assert.rejects(as(USER_1, () => closeTeam(TEAM_A)));
    await staff(() => closeTeam(TEAM_A));
    await assert.rejects(as(USER_1, () => cancelTeamClosure(TEAM_A)));
  });
});
