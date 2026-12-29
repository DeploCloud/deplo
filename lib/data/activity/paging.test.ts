import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  folders as foldersTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { activities as activitiesTable } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { TRUNCATE_INFRA, seedActivity } from "../infra-test-helpers";
import {
  TRUNCATE_PROJECT_GRAPH,
  seedApp,
  seedServer,
} from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { DEFAULT_BRAND, setCurrentBrand } from "../../branding/current";
import {
  ACTOR_SYSTEM,
  activityCountsByType,
  listActivity,
  listActivityActors,
  recordActivity,
  type ActivityFilter,
} from "./index";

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

const T0 = "2026-01-01T00:00:00.000Z";
const MAY = "2026-05-10T12:00:00.000Z";
const AUG = "2026-08-10T12:00:00.000Z";

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    ${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
    ],
  });
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function pageThrough(
  size: number,
  filter: ActivityFilter = {},
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: ActivityFilter["cursor"];
  for (;;) {
    const page = await listActivity(size, { ...filter, cursor });
    ids.push(...page.map((a) => a.id));
    if (page.length < size) return ids;
    const last = page[page.length - 1]!;
    cursor = { createdAt: last.createdAt, seq: last.seq };
  }
}

test("paging: the cursor walks a same-instant tie without skipping or repeating", async () => {
  for (let i = 1; i <= 5; i++)
    await seedActivity(db, { id: `act_${i}`, teamId: TEAM_A, createdAt: T0 });

  await asUser1(async () => {
    const ids = await pageThrough(2);
    assert.deepEqual(
      ids,
      ["act_5", "act_4", "act_3", "act_2", "act_1"],
      "every row exactly once, newest-first",
    );
  });
});

test("paging: the cursor crosses a timestamp boundary cleanly", async () => {
  await seedActivity(db, { id: "act_old", teamId: TEAM_A, createdAt: MAY });
  await seedActivity(db, { id: "act_a", teamId: TEAM_A, createdAt: AUG });
  await seedActivity(db, { id: "act_b", teamId: TEAM_A, createdAt: AUG });

  await asUser1(async () => {
    assert.deepEqual(await pageThrough(2), ["act_b", "act_a", "act_old"]);
    assert.deepEqual(await pageThrough(1), ["act_b", "act_a", "act_old"]);
  });
});

test("paging: a cursor never reaches another team's rows", async () => {
  await seedActivity(db, { id: "act_a", teamId: TEAM_A, createdAt: AUG });
  await seedActivity(db, { id: "act_b", teamId: TEAM_B, createdAt: AUG });
  await asUser1(async () => {
    assert.deepEqual(await pageThrough(1), ["act_a"]);
  });
});

test("filters: types keeps only the picked kinds", async () => {
  await seedActivity(db, { id: "a_app", teamId: TEAM_A, type: "app" });
  await seedActivity(db, { id: "a_sec", teamId: TEAM_A, type: "security" });
  await seedActivity(db, { id: "a_srv", teamId: TEAM_A, type: "server" });

  await asUser1(async () => {
    const list = await listActivity(50, { types: ["security", "server"] });
    assert.deepEqual(
      new Set(list.map((a) => a.id)),
      new Set(["a_sec", "a_srv"]),
    );
  });
});

test("filters: actorUserIds picks people, and ACTOR_SYSTEM picks what has none", async () => {
  await seedActivity(db, {
    id: "a_me",
    teamId: TEAM_A,
    actor: "Ada",
    actorUserId: USER_1,
  });
  await seedActivity(db, {
    id: "a_sys",
    teamId: TEAM_A,
    actor: "Deplo",
    actorUserId: null,
  });

  await asUser1(async () => {
    assert.deepEqual(
      (await listActivity(50, { actorUserIds: [USER_1] })).map((a) => a.id),
      ["a_me"],
    );
    assert.deepEqual(
      (await listActivity(50, { actorUserIds: [ACTOR_SYSTEM] })).map(
        (a) => a.id,
      ),
      ["a_sys"],
    );
    assert.equal(
      (await listActivity(50, { actorUserIds: [USER_1, ACTOR_SYSTEM] })).length,
      2,
    );
  });
});

test("filters: from is inclusive and to is exclusive at the instant", async () => {
  await seedActivity(db, { id: "a_may", teamId: TEAM_A, createdAt: MAY });
  await seedActivity(db, { id: "a_aug", teamId: TEAM_A, createdAt: AUG });

  await asUser1(async () => {
    assert.deepEqual(
      (await listActivity(50, { from: MAY })).map((a) => a.id),
      ["a_aug", "a_may"],
      "from includes the row at the boundary",
    );
    assert.deepEqual(
      (await listActivity(50, { to: AUG })).map((a) => a.id),
      ["a_may"],
      "to excludes the row at the boundary",
    );
  });
});

test("filters: resourceIds resolves an app, its folder and its project", async () => {
  await seedServer(db);
  await db.insert(foldersTable).values({
    id: "fld_1",
    teamId: TEAM_A,
    name: "Team",
    createdAt: T0,
    updatedAt: T0,
  });
  await db.insert(projectsTable).values({
    id: "prc_1",
    teamId: TEAM_A,
    name: "Platform",
    slug: "platform",
    createdAt: T0,
    updatedAt: T0,
  });
  await seedApp(db, { id: "prj_in", folderId: "fld_1", projectId: "prc_1" });
  await seedApp(db, { id: "prj_out" });

  await seedActivity(db, { id: "a_in", teamId: TEAM_A, appId: "prj_in" });
  await seedActivity(db, { id: "a_out", teamId: TEAM_A, appId: "prj_out" });
  await seedActivity(db, { id: "a_team", teamId: TEAM_A, appId: null });

  await asUser1(async () => {
    for (const [what, id] of [
      ["the app itself", "prj_in"],
      ["its folder", "fld_1"],
      ["its project", "prc_1"],
    ] as const)
      assert.deepEqual(
        (await listActivity(50, { resourceIds: [id] })).map((a) => a.id),
        ["a_in"],
        `${what} reaches the app's rows, and nothing else`,
      );
    assert.equal(
      (await listActivity(50, { resourceIds: ["prj_in"] })).some(
        (a) => a.id === "a_team",
      ),
      false,
    );
  });
});

test("filters: resourceIds reaches a database, which is not an app", async () => {
  await seedServer(db);
  await seedApp(db, { id: "prj_1" });
  await seedDatabase(db, { id: "db_1" });
  await seedDatabase(db, { id: "db_2" });

  await seedActivity(db, { id: "a_db1", teamId: TEAM_A, databaseId: "db_1" });
  await seedActivity(db, { id: "a_db2", teamId: TEAM_A, databaseId: "db_2" });
  await seedActivity(db, { id: "a_app", teamId: TEAM_A, appId: "prj_1" });

  await asUser1(async () => {
    assert.deepEqual(
      (await listActivity(50, { resourceIds: ["db_1"] })).map((a) => a.id),
      ["a_db1"],
    );
    assert.deepEqual(
      (await listActivity(50, { resourceIds: ["db_1", "prj_1"] })).map(
        (a) => a.id,
      ),
      ["a_app", "a_db1"],
    );
  });
});

test("filters: another team's database id reaches none of this team's rows", async () => {
  await seedServer(db);
  await seedDatabase(db, { id: "db_b", teamId: TEAM_B });
  await seedActivity(db, { id: "a_a", teamId: TEAM_A, databaseId: null });
  await asUser1(async () => {
    assert.deepEqual(await listActivity(50, { resourceIds: ["db_b"] }), []);
  });
});

test("filters: an unknown resource id matches nothing rather than everything", async () => {
  await seedActivity(db, { id: "a_1", teamId: TEAM_A });
  await asUser1(async () => {
    assert.deepEqual(await listActivity(50, { resourceIds: ["prj_nope"] }), []);
  });
});

test("filters: another team's app id reaches none of this team's rows", async () => {
  await seedServer(db);
  await seedApp(db, { id: "prj_b", teamId: TEAM_B });
  await seedActivity(db, { id: "a_a", teamId: TEAM_A, appId: null });
  await asUser1(async () => {
    assert.deepEqual(await listActivity(50, { resourceIds: ["prj_b"] }), []);
  });
});

test("listActivityActors: one row per person, one bucket for everything else", async () => {
  await seedActivity(db, {
    id: "a_1",
    teamId: TEAM_A,
    actor: "Ada",
    actorUserId: USER_1,
  });
  await seedActivity(db, {
    id: "a_2",
    teamId: TEAM_A,
    actor: "Ada",
    actorUserId: USER_1,
  });
  await seedActivity(db, { id: "a_3", teamId: TEAM_A, actor: "Deplo" });
  await seedActivity(db, { id: "a_4", teamId: TEAM_A, actor: "github" });
  await seedActivity(db, { id: "a_b", teamId: TEAM_B, actor: "Other" });

  await asUser1(async () => {
    const actors = await listActivityActors();
    assert.deepEqual(
      actors.map((a) => a.value),
      [USER_1, ACTOR_SYSTEM],
      "the person once, everything faceless folded into one option, last",
    );
    assert.equal(actors[1]!.label, "System");
  });
});

test("types: the four types split out of `member` survive the round trip", async () => {
  await asUser1(async () => {
    for (const type of [
      "security",
      "server",
      "integration",
      "instance",
    ] as const)
      await recordActivity(type, `did ${type}`, "owner", null, TEAM_A);
    const list = await listActivity(50);
    assert.deepEqual(
      new Set(list.map((a) => a.type)),
      new Set(["security", "server", "integration", "instance"]),
    );
  });
});

test("filters: a date that is not a date is refused by name, never sent to SQL", async () => {
  await seedActivity(db, { id: "act_1", teamId: TEAM_A, createdAt: MAY });
  await asUser1(async () => {
    await assert.rejects(
      () => listActivity(5, { from: "x" }),
      /from is not a date/,
    );
    await assert.rejects(
      () => listActivity(5, { to: "1" }),
      /to is not a date/,
    );
    await assert.rejects(
      () => listActivity(5, { cursor: { createdAt: "soon", seq: 1 } }),
      /cursor is not a date/,
    );
    assert.equal(
      (await listActivity(5, { from: "2026-05-01", to: AUG })).length,
      1,
    );
  });
});

test("an instance event has no team, and only an instance admin sees it, in every team", async () => {
  await pg.exec(`truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
      { id: "user_3", teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await recordActivity("server", "Cluster eu: a line for everyone", "Deplo");
  const [row] = await db
    .select({ teamId: activitiesTable.teamId })
    .from(activitiesTable)
    .where(eq(activitiesTable.message, "Cluster eu: a line for everyone"));
  assert.equal(row?.teamId, null);

  const seen = (userId: string, teamId: string) =>
    runWithIdentity({ userId, teamId }, async () => ({
      list: (await listActivity(50)).map((a) => a.message),
      counts: await activityCountsByType(),
    }));
  for (const [user, team] of [
    [USER_1, TEAM_A],
    ["user_2", TEAM_B],
  ] as const) {
    const { list, counts } = await seen(user, team);
    assert.deepEqual(list, ["Cluster eu: a line for everyone"]);
    assert.deepEqual(counts, [{ type: "server", count: 1 }]);
  }
  const member = await seen("user_3", TEAM_A);
  assert.deepEqual(member.list, []);
  assert.deepEqual(member.counts, []);
});

test("what the platform did on its own reads as the instance's brand", async () => {
  await seedActivity(db, { id: "act_sys", teamId: TEAM_A, actor: "Deplo" });
  await seedActivity(db, {
    id: "act_git",
    teamId: TEAM_A,
    actor: "Deplo",
    actorProvider: "github",
  });
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme Cloud" });
  try {
    const rows = await asUser1(() => listActivity(10));
    const actor = (id: string) => rows.find((r) => r.id === id)?.actor;
    assert.equal(actor("act_sys"), "Acme Cloud");
    assert.equal(actor("act_git"), "Deplo");
  } finally {
    setCurrentBrand(DEFAULT_BRAND);
  }
});
