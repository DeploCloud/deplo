import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import { appBucket, GithubLimitedError } from "../github/limit";
import type { DeployTarget } from "./build/deployment-state";
import {
  cloneWasLimited,
  GithubCloneLimitedError,
  MAX_WAITING,
  waitForGithub,
} from "./github-wait";

let db: TestDb;
let pg: PGlite;

const target: DeployTarget = {
  kind: "app",
  appId: "app_w",
  teamId: TEAM_A,
  name: "web",
  slug: "web",
};
const inTenMinutes = () => new Date(Date.now() + 600_000).toISOString();

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, "srv_w");
  await seedApp(db, { id: "app_w", serverId: "srv_w", status: "building" });
  await seedDeployment(db, {
    id: "d_w",
    appId: "app_w",
    serverId: "srv_w",
    status: "building",
  });
});

const row = async (id = "d_w") =>
  (
    await db
      .select()
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, id))
      .limit(1)
  )[0]!;

test("a used-up budget puts the deploy back in the queue until it resets", async () => {
  const until = inTenMinutes();
  const held = await waitForGithub(
    "d_w",
    target,
    new GithubLimitedError(until, appBucket("ga1")),
  );
  assert.equal(held, true);
  const r = await row();
  assert.equal(r.status, "queued");
  assert.equal(r.waitUntil, until);
  assert.equal(r.waitBucket, "app:ga1");
  assert.equal(r.waitCount, 1);
  assert.match(r.waitReason ?? "", /GitHub App is used up\.$/);
  const [app] = await db
    .select({ status: appsTable.status })
    .from(appsTable)
    .where(eq(appsTable.id, "app_w"));
  assert.equal(app.status, "queued");
});

test("a held-up deploy gives way to a newer one already queued", async () => {
  await seedDeployment(db, {
    id: "d_rollback",
    appId: "app_w",
    serverId: "srv_w",
    status: "queued",
  });
  const held = await waitForGithub(
    "d_w",
    target,
    new GithubLimitedError(inTenMinutes(), appBucket("ga1")),
  );
  assert.equal(held, true);
  assert.equal((await row()).status, "canceled");
  assert.equal((await row("d_rollback")).status, "queued");
});

test("a refused clone waits longer each time, and gives up after five", async () => {
  for (const minutes of [1, 5, 15, 30, 60]) {
    assert.equal(
      await waitForGithub("d_w", target, new GithubCloneLimitedError()),
      true,
    );
    const wait = Date.parse((await row()).waitUntil!) - Date.now();
    assert.ok(Math.abs(wait - minutes * 60_000) < 5_000, `${minutes}: ${wait}`);
    await db
      .update(deploymentsTable)
      .set({ status: "building" })
      .where(eq(deploymentsTable.id, "d_w"));
  }
  assert.equal(
    await waitForGithub("d_w", target, new GithubCloneLimitedError()),
    false,
  );
});

test("the line has an end, a stopped build stays stopped, other failures fail", async () => {
  for (let i = 0; i < MAX_WAITING; i++)
    await seedDeployment(db, {
      id: `d_q${i}`,
      appId: "app_w",
      serverId: "srv_w",
      status: "queued",
      deployKey: `k${i}`,
    });
  await db
    .update(deploymentsTable)
    .set({ waitUntil: inTenMinutes(), waitBucket: "app:ga1" })
    .where(eq(deploymentsTable.status, "queued"));
  const limited = new GithubLimitedError(inTenMinutes(), appBucket("ga1"));
  assert.equal(await waitForGithub("d_w", target, limited), false);

  await pg.exec("delete from deployments where id like 'd_q%'");
  await db
    .update(deploymentsTable)
    .set({ status: "canceled" })
    .where(eq(deploymentsTable.id, "d_w"));
  assert.equal(await waitForGithub("d_w", target, limited), true);
  assert.equal((await row()).status, "canceled");

  assert.equal(await waitForGithub("d_w", target, new Error("boom")), false);
});

test("only git's own 429 from GitHub reads as a refused clone", () => {
  assert.ok(
    cloneWasLimited(
      "fatal: unable to access 'https://github.com/acme/app.git/': The requested URL returned error: 429",
    ),
  );
  assert.ok(
    !cloneWasLimited("curl: (22) The requested URL returned error: 429"),
  );
  assert.ok(
    !cloneWasLimited(
      "fatal: unable to access 'https://gitlab.com/a/b.git/': The requested URL returned error: 429",
    ),
  );
});
