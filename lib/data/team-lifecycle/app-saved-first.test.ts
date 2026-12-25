import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import {
  applyAppSuspension,
  cancelScheduledAppClosure,
  releaseAppSuspension,
  scheduleAppClosure,
} from "./app-suspension";

const HOSTING = { actor: "hosting" };
let db: TestDb;
let pg: PGlite;
let calls: string[] = [];
let hold: Promise<void> | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(async () => {
    const act = (what: string) => async (slug: string) => {
      await hold;
      calls.push(`${what} ${slug}`);
      return { ok: true, error: "" };
    };
    return {
      hello: async () => ({ capabilities: [] }),
      stopStack: act("stop"),
      startStack: act("start"),
      readStack: async () => ({ exists: false, yaml: "" }),
      listInstances: async () => [],
      close() {},
    } as unknown as AgentConnection;
  });
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  calls = [];
  hold = null;
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table suspension_running, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db);
  await seedServer(db);
  await seedApp(db, { id: "prj_web", slug: "web", status: "active" });
});

const row = async () =>
  (await db.select().from(appsTable).where(eq(appsTable.id, "prj_web")))[0]!;

/** Runs it with a server that does not answer yet, and what the App's row said when the state was saved. */
async function whileHeld(
  run: (onSaved: () => void) => Promise<unknown>,
): Promise<Awaited<ReturnType<typeof row>>> {
  let free = () => {};
  hold = new Promise((r) => (free = r));
  calls = [];
  let done: Promise<unknown> = Promise.resolve();
  await new Promise<void>((resolve, reject) => {
    done = run(resolve);
    done.catch(reject);
  });
  assert.deepEqual(calls, [], "the server has done nothing yet");
  const saved = await row();
  free();
  await done;
  return saved;
}

test("a suspension and its lift are saved before the server is asked", async () => {
  const off = await whileHeld((onSaved) =>
    applyAppSuspension("prj_web", { ...HOSTING, onSaved }),
  );
  assert.ok(off.suspendedAt);
  assert.deepEqual(calls, ["stop web"]);
  const on = await whileHeld((onSaved) =>
    releaseAppSuspension("prj_web", { ...HOSTING, onSaved }),
  );
  assert.equal(on.suspendedAt, null);
  assert.deepEqual(calls, ["start web"]);
});

test("a closure is saved with its date, whatever stops Deplo while the App stops", async () => {
  let date = "";
  const saved = await whileHeld((onSaved) =>
    scheduleAppClosure("prj_web", {
      ...HOSTING,
      graceDays: 3,
      onSaved: (at) => {
        date = at;
        onSaved();
      },
    }),
  );
  assert.ok(saved.suspendedAt);
  assert.equal(saved.terminateAfter, date);
});

test("a second suspension keeps, replaces or removes the pay link and restarts nothing", async () => {
  const link = async () => (await row()).suspendedPayUrl;
  const again = (payUrl?: string | null) =>
    applyAppSuspension("prj_web", { ...HOSTING, payUrl });
  await again("https://pay.example/one");
  calls = [];
  await again();
  assert.equal(await link(), "https://pay.example/one");
  await again("https://pay.example/two");
  assert.equal(await link(), "https://pay.example/two");
  await assert.rejects(again("http://pay.example"), {
    key: "teams.suspended.payUrlInvalid",
  });
  await again(null);
  assert.equal(await link(), null);
  assert.deepEqual(calls, []);
  const said = await db.select({ key: activities.messageKey }).from(activities);
  assert.deepEqual(
    said.map((r) => r.key),
    ["apps.suspended", "apps.payUrlChanged", "apps.payUrlRemoved"],
  );
});

test("an App kept while its emptied team was closing keeps the team", async () => {
  await db
    .update(teamsTable)
    .set({ deleteWhenEmpty: true })
    .where(eq(teamsTable.id, TEAM_A));
  let free = () => {};
  const closing = scheduleAppClosure("prj_web", {
    ...HOSTING,
    onSaved: () => (hold = new Promise((r) => (free = r))),
  });
  await new Promise((r) => setTimeout(r, 50));
  const keeping = cancelScheduledAppClosure("prj_web", HOSTING);
  free();
  await Promise.all([closing, keeping]);
  const [team] = await db
    .select({ at: teamsTable.terminateAfter })
    .from(teamsTable)
    .where(eq(teamsTable.id, TEAM_A));
  assert.equal((await row()).terminateAfter, null);
  assert.equal(team!.at, null);
});
