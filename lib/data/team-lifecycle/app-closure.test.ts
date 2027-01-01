import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { backupRuns } from "../../db/schema/control-plane/backups";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { __settleAlertsForTest } from "../../notify/dispatch";
import { nowIso } from "../../ids";
import { invalidateFrozen } from "../deplo-move/freeze";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { getAppBySlug, listApps } from "../apps/listing";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedApp } from "../app-graph-test-helpers";
import { withKeyedLock } from "../keyed-mutex";
import { lifecycleLock, suspendTeam } from "./suspension";
import { setTeamClosureGraceDays } from "./closure";
import {
  cancelAppClosure,
  closeApp,
  reactivateApp,
  runDueAppClosures,
  scheduleAppClosure,
  suspendApp,
} from "./app-suspension";
import { markTeamDeleteWhenEmpty } from "./empty-team";
import { listInstanceTeamApps } from "./list";
import { runLifecycleSweep } from "./sweep";
import {
  DAY,
  appIds,
  appLifecycleFixture,
  as,
  db,
  deleted,
  fake,
  later,
  racing,
  refusal,
  staff,
  status,
  teamIds,
} from "./app-lifecycle-test-helpers";

appLifecycleFixture();

describe("closing one App (DEP-279)", () => {
  test("suspends now, deletes it with its backups after the grace period; an unmarked team stays", async () => {
    await staff(() => setTeamClosureGraceDays(2));
    const at = await staff(() => closeApp("prj_web"));
    const days = (Date.parse(at) - Date.now()) / DAY;
    assert.ok(days > 1.99 && days <= 2, `closes in ${days} days`);
    assert.equal(await status("prj_web"), "idle", "closing suspends");
    await assert.rejects(
      staff(() => reactivateApp("prj_web")),
      refusal("apps.closing.cancelFirst"),
    );

    assert.equal(await runDueAppClosures(new Date()), 0, "not due yet");
    assert.equal(await runDueAppClosures(later(3)), 1);
    assert.deepEqual(await appIds(), ["prj_other"]);
    assert.deepEqual(deleted, ["deplo/team_a/app/t/r_web.gz"]);
    assert.equal((await db.select().from(backupRuns)).length, 0);

    await staff(() => closeApp("prj_other"));
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await teamIds(), [TEAM_A, TEAM_B].sort());
  });

  test("hides the App from its team like a deleted one; staff still see it", async () => {
    const listed = async () =>
      (await as(USER_1, () => listApps())).map((a) => a.id).sort();
    await staff(() => closeApp("prj_web"));
    assert.deepEqual(await listed(), ["prj_other"]);
    assert.equal(await as(USER_1, () => getAppBySlug("web")), null);
    await assert.rejects(
      as(USER_1, () => requireAppCapability("prj_web", "view")),
      refusal("apps.notFound"),
    );
    const row = (await staff(() => listInstanceTeamApps(TEAM_A))).find(
      (a) => a.id === "prj_web",
    );
    assert.ok(row?.closesAt);

    await staff(() => cancelAppClosure("prj_web"));
    assert.deepEqual(await listed(), ["prj_other", "prj_web"]);
    assert.equal(
      await as(USER_1, () => hasAppCapability("prj_web", "view")),
      true,
    );
    assert.equal(
      await as(USER_1, () => hasAppCapability("prj_web", "deploy_apps")),
      false,
      "back as suspended",
    );
  });

  test("a cancelled closure deletes nothing and the App stays suspended", async () => {
    await staff(() => closeApp("prj_web"));
    await staff(() => cancelAppClosure("prj_web"));
    assert.equal(await runDueAppClosures(later(30)), 0);
    const [row] = await db
      .select({ s: appsTable.suspendedAt, at: appsTable.terminateAfter })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_web"));
    assert.ok(row.s);
    assert.equal(row.at, null);
    await staff(() => reactivateApp("prj_web"));
  });

  test("a cancel landing after the sweep's list is caught by the row lock", async () => {
    await staff(() => closeApp("prj_web"));
    const { result, raced } = await racing(
      (target) =>
        target
          .update(appsTable)
          .set({ terminateAfter: null })
          .where(eq(appsTable.id, "prj_web")),
      () => runDueAppClosures(later(30)),
    );
    assert.ok(raced, "the list let it through");
    assert.equal(result, 0);
    assert.ok((await appIds()).includes("prj_web"));
    assert.deepEqual(deleted, [], "no backup removed");
    assert.equal((await db.select().from(backupRuns)).length, 1);
  });

  test("a keep landing after the sweep claimed the App is refused", async () => {
    await staff(() => closeApp("prj_web"));
    const { result } = await racing(
      (target) =>
        target
          .update(appsTable)
          .set({ deletingAt: nowIso() })
          .where(eq(appsTable.id, "prj_web")),
      () =>
        staff(() => cancelAppClosure("prj_web")).then(
          () => null,
          (e: unknown) => e,
        ),
    );
    assert.ok(result && refusal("apps.beingDeleted")(result), "refused");
    const [row] = await db
      .select({ at: appsTable.terminateAfter })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_web"));
    assert.ok(row.at, "still closing");
  });

  test("a destination that always refuses leaves its backups behind, said to staff; the App goes anyway (operator, 2026-12-25)", async (t) => {
    const warn = t.mock.method(console, "warn", () => {});
    await staff(() => closeApp("prj_web"));
    fake.refuseDeletes = true;
    assert.equal(await runDueAppClosures(later(30)), 1);
    await __settleAlertsForTest();
    assert.deepEqual(await appIds(), ["prj_other"]);
    assert.deepEqual(deleted, []);
    const said = warn.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(
      said.some(
        (m) =>
          m.startsWith(
            "[app-closure] Could not remove a deleted App's backups",
          ) &&
          m.includes("AccessDenied") &&
          m.includes("deplo/team_a/app/prj_web/"),
      ),
      said.join("\n"),
    );
  });

  test("the lifecycle sweep lands it, and does nothing while this Deplo is frozen", async () => {
    await staff(() => closeApp("prj_web"));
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
    await runLifecycleSweep(later(30));
    assert.ok((await appIds()).includes("prj_web"));
    await db.delete(deploMoves);
    invalidateFrozen();
    await runLifecycleSweep(later(30));
    assert.deepEqual(await appIds(), ["prj_other"]);
  });

  test("an App closed before this Deplo was copied is held with its backup files; cancelled and closed again, it goes", async () => {
    const held = async () =>
      (await staff(() => listInstanceTeamApps(TEAM_A))).map((a) => [
        a.id,
        a.closureHeld,
      ]);
    await staff(() => closeApp("prj_web"));
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_old",
      side: "source",
      state: "done",
      startedBy: "test",
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await new Promise((r) => setTimeout(r, 5));
    await staff(() => closeApp("prj_other"));
    assert.deepEqual((await held()).sort(), [
      ["prj_other", false],
      ["prj_web", true],
    ]);
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await appIds(), ["prj_web"]);
    assert.deepEqual(deleted, []);

    await staff(() => cancelAppClosure("prj_web"));
    const [web] = await db
      .select({ since: appsTable.closingSince })
      .from(appsTable);
    assert.equal(web!.since, null);
    await staff(() => closeApp("prj_web"));
    assert.equal(await runDueAppClosures(later(30)), 1);
    assert.deepEqual(await appIds(), []);
  });

  test("an App closing with no decision date is held only on a copied Deplo", async () => {
    await staff(() => closeApp("prj_web"));
    await db.update(appsTable).set({ closingSince: null });
    const now = nowIso();
    await db.insert(deploMoves).values({
      id: "dmove_old",
      side: "source",
      state: "done",
      startedBy: "test",
      finishedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    assert.equal(await runDueAppClosures(later(30)), 0);
    await db.delete(deploMoves);
    assert.equal(await runDueAppClosures(later(30)), 1);
  });

  test("staff cannot close the last App of the only team they are in", async () => {
    await markTeamDeleteWhenEmpty(TEAM_B, true);
    await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
    await assert.rejects(
      staff(() => closeApp("prj_b")),
      refusal("teams.closing.onlyTeam"),
    );
    const [app] = await db
      .select({ s: appsTable.suspendedAt })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_b"));
    assert.equal(app.s, null, "nothing was stopped");
    // One App of two empties nothing.
    await seedApp(db, { id: "prj_b2", slug: "b2", teamId: TEAM_B });
    await staff(() => closeApp("prj_b"));
  });
});

test("an App born while its team was about to close keeps the team", async () => {
  await markTeamDeleteWhenEmpty(TEAM_B, true);
  await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  let born: Promise<void> | undefined;
  await scheduleAppClosure("prj_b", {
    actor: "x",
    graceDays: 0,
    // Queued while the App's closure holds the team's lock, so ahead of the team's own.
    onSaved: () => {
      born = withKeyedLock(lifecycleLock(TEAM_B), async () => {
        await new Promise((r) => setTimeout(r, 150));
        await seedApp(db, { id: "prj_new", slug: "new", teamId: TEAM_B });
      });
    },
  });
  await born;
  const [team] = await db
    .select({ at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, TEAM_B));
  assert.equal(team.at, null);
});

test("the last live App closed at once leaves the closing ones their days", async () => {
  await markTeamDeleteWhenEmpty(TEAM_A, true);
  const kept = await scheduleAppClosure("prj_web", { actor: "x" });
  await scheduleAppClosure("prj_other", { actor: "x", graceDays: 0 });
  await runLifecycleSweep(later(1));
  assert.deepEqual(await appIds(), ["prj_web"]);
  const [team] = await db
    .select({ at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, TEAM_A));
  assert.equal(team.at, kept);
});

test("reactivating an App whose closure took its team along starts both; a team staff stopped stays", async () => {
  const teamStop = async () => {
    const [team] = await db
      .select({ s: teamsTable.suspendedAt })
      .from(teamsTable)
      .where(eq(teamsTable.id, TEAM_A));
    return team.s;
  };
  await staff(() => setTeamDeleteWhenEmpty(TEAM_A, true));
  for (const id of ["prj_web", "prj_other"]) await staff(() => closeApp(id));
  for (const id of ["prj_web", "prj_other"])
    await staff(() => cancelAppClosure(id));
  assert.ok(await teamStop(), "a cancelled closure leaves the team suspended");

  await staff(() => reactivateApp("prj_web"));
  assert.equal(await teamStop(), null);
  assert.equal(await status("prj_web"), "active");
  assert.equal(await status("prj_other"), "idle", "still suspended on its own");

  await staff(() => reactivateApp("prj_other"));
  await staff(() => suspendApp("prj_web"));
  await staff(() => suspendTeam(TEAM_A));
  await staff(() => reactivateApp("prj_web"));
  assert.ok(
    await teamStop(),
    "another App was running: staff stopped it whole",
  );
  assert.equal(await status("prj_web"), "idle");
});
