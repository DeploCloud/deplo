import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { runWithIdentity, type TokenGrant } from "../../auth/request-context";
import { DEFAULT_BRAND } from "../../branding/current";
import { __resetTestDb, __setTestDb } from "../../db/client";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
} from "../../db/schema/control-plane/extensions";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import type { Activity } from "../../types/activity";
import { ALL_CAPABILITIES } from "../../types/identity";
import {
  ACTOR_SYSTEM,
  activityCountsByActor,
  activityCountsByType,
  listActivity,
  listActivityActors,
  localizeActivity,
  type ActivityFilter,
} from "./index";
import { listActivityExtensions, listRunSteps } from "./runs";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedActivity } from "../infra-test-helpers";

const PLAIN = "user_plain";
const APP_1 = "prj_one";
const APP_2 = "prj_two";
const at = (minute: number) =>
  `2026-05-01T10:${String(minute).padStart(2, "0")}:00.000Z`;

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
      { id: PLAIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: APP_1 });
  await seedApp(db, { id: APP_2 });
  for (const [id, name, removedAt] of [
    ["ext_up", "Uptime", null],
    ["ext_old", "Old", at(0)],
  ] as const)
    await db.insert(extensionInstallations).values({
      id,
      slug: name.toLowerCase(),
      version: "1.0.0",
      manifest: { slug: name.toLowerCase(), name, version: "1.0.0" },
      status: removedAt ? "removed" : "active",
      installedAt: at(0),
      removedAt,
    });
});

type Step = {
  teamId: string | null;
  action?: string;
  target?: string;
  reason?: string;
};

async function seedRun(
  id: string,
  minute: number,
  steps: Step[],
  over: Partial<typeof extensionRuns.$inferInsert> = {},
) {
  await db.insert(extensionRuns).values({
    id,
    installationId: "ext_up",
    teamId: null,
    trigger: "cron",
    mainAction: "check",
    startedAt: at(minute),
    ...over,
  });
  for (const [i, s] of steps.entries())
    await db.insert(extensionDecisions).values({
      id: `${id}_${i}`,
      runId: id,
      teamId: s.teamId,
      action: s.action ?? "apps.deploy",
      target: s.target ?? null,
      decision: s.reason ? "deny" : "allow",
      reason: s.reason ?? null,
      createdAt: at(minute),
    });
}

const as = <T>(
  userId: string,
  fn: () => Promise<T>,
  teamId = TEAM_A,
  token?: TokenGrant,
) => runWithIdentity({ userId, teamId, token }, fn);
const list = (f: ActivityFilter = {}, limit = 50) =>
  listActivity(limit, { runs: true, ...f });
const ids = (rows: Activity[]) => rows.map((r) => r.id);

test("runs and the log's entries page together, newest first, with nothing lost or twice", async () => {
  await seedActivity(db, { id: "act_1", teamId: TEAM_A, createdAt: at(1) });
  await seedActivity(db, { id: "act_2", teamId: TEAM_A, createdAt: at(2) });
  await seedRun("run_1", 1, [{ teamId: TEAM_A }]);
  await seedRun("run_2", 2, [{ teamId: TEAM_A }]);
  await seedRun("run_2b", 2, [{ teamId: TEAM_A }]);
  await seedRun("run_3", 3, [{ teamId: TEAM_A }]);
  await as(USER_1, async () => {
    const all = ["run_3", "act_2", "run_2", "run_2b", "act_1", "run_1"];
    assert.deepEqual(ids(await list()), all);
    for (const size of [1, 2, 4]) {
      const got: string[] = [];
      let cursor: ActivityFilter["cursor"];
      for (;;) {
        const page = await list({ cursor }, size);
        got.push(...ids(page));
        if (page.length < size) break;
        const last = page.at(-1)!;
        cursor = { createdAt: last.createdAt, seq: last.seq };
      }
      assert.deepEqual(got, all, `pages of ${size}`);
    }
    assert.deepEqual(ids(await listActivity(50)), ["act_2", "act_1"]);
  });
});

test("a team sees a run through its own steps, and only those", async () => {
  await seedRun("run_both", 1, [
    { teamId: TEAM_A, target: APP_1 },
    { teamId: TEAM_B, target: "prj_beta" },
    { teamId: null, action: "net.fetch", target: "https://a.example/x" },
  ]);
  await seedRun("run_b", 2, [{ teamId: TEAM_B }]);
  await seedRun("run_none", 3, [{ teamId: null }]);
  const steps = (instance?: boolean) =>
    listRunSteps("run_both", instance).then((s) => s.map((x) => x.target));

  await as(PLAIN, async () => {
    assert.deepEqual(ids(await list()), ["run_both"]);
    assert.deepEqual(await steps(), [APP_1]);
    assert.deepEqual(await listRunSteps("run_b"), []);
    assert.deepEqual(await list({ instance: true }), [], "not an admin");
    assert.deepEqual(await steps(true), []);
  });
  await as(USER_1, async () => {
    assert.deepEqual(ids(await list()), ["run_both"]);
    assert.deepEqual(ids(await list({ instance: true })), [
      "run_none",
      "run_both",
    ]);
    assert.deepEqual(await steps(true), ["https://a.example/x"]);
  });
  await as(
    "user_b",
    async () => {
      assert.deepEqual(ids(await list()), ["run_b", "run_both"]);
      assert.deepEqual(await steps(), ["prj_beta"]);
    },
    TEAM_B,
  );
});

test("the instance filter leaves out what the team itself did", async () => {
  await seedActivity(db, { id: "act_team", teamId: TEAM_A, createdAt: at(1) });
  await seedActivity(db, { id: "act_inst", teamId: null, createdAt: at(2) });
  await as(USER_1, async () =>
    assert.deepEqual(ids(await list({ instance: true })), ["act_inst"]),
  );
});

test("a run that failed before any step is seen where it was triggered; one that asked nothing is not", async () => {
  const failed = { failure: "crash", error: "boom" };
  await seedRun("run_team", 1, [], {
    ...failed,
    teamId: TEAM_A,
    trigger: "ui",
    triggeredByUser: PLAIN,
  });
  await seedRun("run_cron", 2, [], failed);
  await seedRun("run_quiet", 3, []);
  await as(PLAIN, async () => {
    const [run, ...rest] = await list();
    assert.equal(run?.id, "run_team");
    assert.equal(run.run?.failure, "crash");
    assert.equal(run.run.error, "boom");
    assert.deepEqual(rest, []);
  });
  await as(USER_1, async () =>
    assert.deepEqual(ids(await list({ instance: true })), ["run_cron"]),
  );
});

test("a click that was refused says so", async () => {
  const click = { trigger: "ui", triggeredByUser: PLAIN, teamId: TEAM_A };
  const step = { teamId: TEAM_A, action: "check" };
  await seedRun("run_no", 1, [{ ...step, reason: "no permission" }], click);
  await seedRun(
    "run_yes",
    2,
    [step, { teamId: TEAM_A, reason: "not in the manifest" }],
    click,
  );
  await as(USER_1, async () => {
    const denied = (await list()).map((r) => [r.id, r.run!.denied]);
    assert.deepEqual(denied, [
      ["run_yes", false],
      ["run_no", true],
    ]);
  });
});

test("an error of a run outside the team stays with the instance admin", async () => {
  await seedRun("run_1", 1, [{ teamId: TEAM_A }], {
    failure: "exception",
    error: "names another team",
  });
  const error = async () => (await list())[0]?.run?.error;
  assert.equal(await as(PLAIN, error), null);
  assert.equal(await as(USER_1, error), "names another team");
});

test("a reader narrowed to one app sees only the steps on it", async () => {
  await seedRun("run_mixed", 1, [
    { teamId: TEAM_A, target: APP_1 },
    { teamId: TEAM_A, target: APP_2 },
    { teamId: TEAM_A },
  ]);
  await seedRun("run_other", 2, [{ teamId: TEAM_A, target: APP_2 }]);
  await seedRun("run_failed", 3, [], {
    failure: "crash",
    teamId: TEAM_A,
    trigger: "ui",
    triggeredByUser: PLAIN,
  });
  const token: TokenGrant = {
    id: "tok_test",
    capabilities: [...ALL_CAPABILITIES],
    instanceAdmin: false,
    scope: {
      teamIds: [TEAM_A],
      wholeTeamIds: [],
      projectIds: [],
      folderIds: [],
      appIds: [APP_1],
      appProjectIds: [],
    },
  };
  await as(
    PLAIN,
    async () => {
      assert.deepEqual(ids(await list()), ["run_mixed"]);
      const steps = await listRunSteps("run_mixed");
      assert.deepEqual(
        steps.map((s) => s.target),
        [APP_1],
      );
      assert.deepEqual(await listRunSteps("run_other"), []);
      assert.deepEqual(await activityCountsByType({ runs: true }), [
        { type: "extension", count: 1 },
      ]);
    },
    TEAM_A,
    token,
  );
});

test("filters: extension (a removed one too), resource, person, type and date", async () => {
  await seedActivity(db, {
    id: "act_ext",
    teamId: TEAM_A,
    createdAt: at(1),
    actorExtension: "uptime",
  });
  await seedActivity(db, { id: "act_man", teamId: TEAM_A, createdAt: at(1) });
  await seedRun("run_cron", 2, [{ teamId: TEAM_A, target: APP_1 }]);
  await seedRun("run_click", 3, [{ teamId: TEAM_A, target: APP_2 }], {
    trigger: "ui",
    teamId: TEAM_A,
    triggeredByUser: PLAIN,
  });
  await seedRun("run_old", 4, [{ teamId: TEAM_A }], {
    installationId: "ext_old",
  });
  await as(USER_1, async () => {
    const got = async (f: ActivityFilter) => ids(await list(f));
    assert.deepEqual(await got({ extensions: ["uptime"] }), [
      "run_click",
      "run_cron",
      "act_ext",
    ]);
    assert.deepEqual(await got({ extensions: ["old"] }), ["run_old"]);
    assert.deepEqual(await got({ resourceIds: [APP_1] }), ["run_cron"]);
    assert.deepEqual(await got({ actorUserIds: [PLAIN] }), ["run_click"]);
    assert.deepEqual(await got({ types: ["extension"] }), [
      "run_old",
      "run_click",
      "run_cron",
    ]);
    assert.deepEqual(await got({ types: ["app"] }), ["act_man", "act_ext"]);
    assert.deepEqual(await got({ from: at(3), to: at(4) }), ["run_click"]);
    assert.deepEqual(await listActivityExtensions("en"), [
      { slug: "old", name: "Old" },
      { slug: "uptime", name: "Uptime" },
    ]);
  });
  await as(
    "user_b",
    async () => assert.deepEqual(await listActivityExtensions("en"), []),
    TEAM_B,
  );
});

test("counts and people include runs", async () => {
  await seedRun("run_cron", 1, [{ teamId: TEAM_A }]);
  await seedRun("run_click", 2, [{ teamId: TEAM_A }], {
    trigger: "ui",
    teamId: TEAM_A,
    triggeredByUser: PLAIN,
  });
  await as(USER_1, async () => {
    assert.deepEqual(await activityCountsByType({ runs: true }), [
      { type: "extension", count: 2 },
    ]);
    assert.deepEqual(await activityCountsByType(), []);
    assert.deepEqual(await activityCountsByActor({ runs: true }), [
      { actorUserId: ACTOR_SYSTEM, count: 1 },
      { actorUserId: PLAIN, count: 1 },
    ]);
    assert.deepEqual(
      (await listActivityActors()).map((a) => a.value),
      [PLAIN, ACTOR_SYSTEM],
    );
  });
});

test("an entry names who acted: the person, the extension alone, or Deplo", async () => {
  await seedRun("run_cron", 1, [{ teamId: null }]);
  await seedRun("run_setup", 2, [{ teamId: null, action: "storage.schema" }], {
    trigger: "install",
    mainAction: "install",
  });
  await seedRun("run_left", 3, [{ teamId: null, action: "storage.drop" }], {
    installationId: null,
    trigger: "install",
    mainAction: "uninstall",
  });
  await seedRun("run_gone", 4, [{ teamId: null }], {
    trigger: "ui",
    teamId: TEAM_A,
    triggeredByUser: "user_gone",
  });
  await as(USER_1, async () => {
    const rows = await list({ instance: true });
    assert.deepEqual(
      rows
        .map((r) => localizeActivity(r, "it"))
        .map((r) => [r.actor, r.message]),
      [
        ["Utente eliminato", "Eseguita check"],
        [DEFAULT_BRAND.name, "Rimossi i dati lasciati da un'estensione"],
        [DEFAULT_BRAND.name, "Preparati i dati dell'estensione Uptime"],
        ["Uptime", "Eseguito il cron job check"],
      ],
    );
  });
});

test("an App in a folder nobody shared stays out of a teammate's Activity", async () => {
  await pg.exec(`
    delete from membership_capabilities where capability = 'manage_team'
      and membership_id in (select id from memberships where user_id = '${PLAIN}');
    insert into folders (id, team_id, name, owner_user_id, created_at, updated_at)
      values ('fld_private', '${TEAM_A}', 'Private', '${USER_1}', now(), now());
    update apps set folder_id = 'fld_private' where id = '${APP_2}';`);
  for (const [id, appId] of [
    ["act_open", APP_1],
    ["act_hidden", APP_2],
    ["act_team", null],
  ] as const)
    await seedActivity(db, { id, teamId: TEAM_A, appId });
  await seedRun("run_hidden", 1, [{ teamId: TEAM_A, target: APP_2 }]);
  await seedRun("run_both", 2, [
    { teamId: TEAM_A, target: APP_1 },
    { teamId: TEAM_A, target: APP_2 },
    { teamId: TEAM_A },
  ]);
  const seenBy = (userId: string) =>
    runWithIdentity({ userId, teamId: TEAM_A }, async () => ({
      ids: (await listActivity(50, { runs: true })).map((a) => a.id).sort(),
      counted: (await activityCountsByType({ runs: true })).reduce(
        (n, r) => n + r.count,
        0,
      ),
      steps: (await listRunSteps("run_both")).map((x) => x.target),
    }));
  assert.deepEqual(await seenBy(PLAIN), {
    ids: ["act_open", "act_team", "run_both"],
    counted: 3,
    steps: [APP_1, null],
  });
  assert.deepEqual(await seenBy(USER_1), {
    ids: ["act_hidden", "act_open", "act_team", "run_both", "run_hidden"],
    counted: 5,
    steps: [APP_1, APP_2, null],
  });
  await pg.exec(
    `insert into folder_grants (folder_id, user_id, capability) values ('fld_private', '${PLAIN}', 'view_logs')`,
  );
  assert.equal((await seenBy(PLAIN)).counted, 5);
});

test("a run carries what it changed, to who may see it", async () => {
  await seedRun("run_1", 1, [
    { teamId: TEAM_A, target: APP_1 },
    { teamId: TEAM_B },
  ]);
  const by = { runId: "run_1", actorExtension: "uptime" };
  await seedActivity(db, {
    ...by,
    id: "act_1",
    teamId: TEAM_A,
    message: "Restarted one",
    appId: APP_1,
  });
  await seedActivity(db, { ...by, id: "act_2", teamId: TEAM_A });
  await seedActivity(db, { ...by, id: "act_b", teamId: TEAM_B });
  await seedActivity(db, { id: "act_ada", teamId: TEAM_A });
  await as(USER_1, async () => {
    const [run, ...rest] = await list({ runs: "only" });
    assert.equal(rest.length, 0, "the log's own entries stay out");
    assert.deepEqual(
      run.run?.changes.map((c) => c.id),
      ["act_1", "act_2"],
    );
    assert.deepEqual(ids(await list({ runs: false })), ["act_ada"]);
    assert.equal((await list()).length, 4);
  });
  await as(
    "user_b",
    async () => {
      const [run] = await list({ runs: "only" });
      assert.deepEqual(
        run.run?.changes.map((c) => c.id),
        ["act_b"],
      );
    },
    TEAM_B,
  );
  await db.delete(extensionDecisions);
  await db.delete(extensionRuns);
  await as(USER_1, async () =>
    assert.equal((await list({ runs: false })).length, 3, "the run was swept"),
  );
});

test("an app lists the run that changed it, whatever its steps name", async () => {
  await seedRun("run_1", 1, [{ teamId: TEAM_A, target: "dpl_1" }]);
  await seedActivity(db, {
    id: "act_1",
    teamId: TEAM_A,
    appId: APP_1,
    runId: "run_1",
  });
  await as(USER_1, async () => {
    const of = (id: string) => list({ runs: "only", resourceIds: [id] });
    assert.deepEqual(ids(await of(APP_1)), ["run_1"]);
    assert.deepEqual(await of(APP_2), []);
  });
});
