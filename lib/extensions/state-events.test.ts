import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../deploy/deploy-queue";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { deleteApp } from "../data/apps/delete";
import { moveAppToServer } from "../data/apps/source";
import { transferAppToTeam } from "../data/apps/team-transfer";
import { seedApp, seedServer } from "../data/app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../data/identity-test-helpers";
import {
  cancelAppClosure,
  closeApp,
  reactivateApp,
  runDueAppClosures,
  suspendApp,
} from "../data/team-lifecycle/app-suspension";
import {
  cancelTeamClosure,
  closeTeam,
  runDueTeamClosures,
} from "../data/team-lifecycle/closure";
import { __resetSuspendedPageForTest } from "../data/team-lifecycle/suspended-page";
import { reactivateTeam, suspendTeam } from "../data/team-lifecycle/suspension";
import { deleteUser } from "../data/users/delete";
import { __settleAlertsForTest } from "../notify/dispatch";
import { packDepx } from "./depx-test-helpers";
import {
  APP_A,
  asAdmin,
  install,
  seedInstance,
} from "./host/host-test-helpers";
import { stopHost } from "./host/process";

const depx = packDepx(
  {
    slug: "listener",
    permissions: [
      "events.subscribe: app.state_changed",
      "events.subscribe: team.state_changed",
    ],
  },
  `const say = (p) => { console.log("got " + JSON.stringify(p)); };
export const events = { "app.state_changed": say, "team.state_changed": say };`,
);
const OTHER = "prj_other";
const log = console.log;

let db: TestDb;
let pg: PGlite;
let got: string[] = [];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  __setAgentConnectorForTest(
    async () =>
      new Proxy(
        {},
        {
          get: (_t, prop: string) =>
            prop === "then"
              ? undefined
              : async () =>
                  prop === "listInstances"
                    ? []
                    : prop === "readStack"
                      ? { exists: false, yaml: "" }
                      : { ok: true, error: "", capabilities: [] },
        },
      ) as unknown as AgentConnection,
  );
});

after(async () => {
  console.log = log;
  stopHost();
  __resetSuspendedPageForTest();
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  console.log = log;
  await truncateAll(pg);
  await seedInstance(db);
  await seedServer(db, "srv_2");
  await seedApp(db, { id: OTHER, slug: "other" });
  await install(depx);
  console.log = (...a: unknown[]) => void got.push(a.join(" "));
});

/** What the extension heard of `fn`, as event, team and App. */
async function heard(fn: () => Promise<unknown>): Promise<string[]> {
  got = [];
  await asAdmin(fn);
  await __settleAlertsForTest();
  return got
    .filter((l) => l.includes("got "))
    .map((l) => JSON.parse(l.slice(l.indexOf("got ") + 4)))
    .map((p) => [p.event, p.teamId, p.appId].join(" "))
    .sort();
}
const joins = (user: string, team: string, role: string) =>
  pg.exec(
    `insert into memberships (id, user_id, team_id, role, created_at) values ('mem_x', '${user}', '${team}', '${role}', now());
    insert into membership_capabilities (membership_id, capability) select 'mem_x', capability from membership_capabilities where membership_id = 'mem_user_1';`,
  );
const ofApp = (app: string, team: string | null = TEAM_A) =>
  `app.state_changed ${team ?? ""} ${app}`;
const ofTeam = (team = TEAM_A) => `team.state_changed ${team} `;
const later = () => new Date(Date.now() + 400 * 86_400_000);

test("an App suspended, reactivated, closing, kept and deleted is told each time, once", async () => {
  const one = [ofApp(APP_A)];
  assert.deepEqual(await heard(() => suspendApp(APP_A)), one);
  assert.deepEqual(await heard(() => suspendApp(APP_A)), [], "nothing changed");
  assert.deepEqual(await heard(() => reactivateApp(APP_A)), one);
  assert.deepEqual(await heard(() => closeApp(APP_A)), one);
  assert.deepEqual(await heard(() => closeApp(APP_A)), [], "the same date");
  assert.deepEqual(await heard(() => cancelAppClosure(APP_A)), one);
  assert.deepEqual(await heard(() => closeApp(APP_A)), one, "suspended before");
  assert.deepEqual(await heard(() => runDueAppClosures(later())), one);
  assert.deepEqual(await heard(() => deleteApp(OTHER)), [ofApp(OTHER)]);
});

test("a team suspended, reactivated, closing, kept and deleted is told each time, once", async () => {
  const one = [ofTeam(TEAM_B)];
  assert.deepEqual(await heard(() => suspendTeam(TEAM_B)), one);
  assert.deepEqual(await heard(() => suspendTeam(TEAM_B)), [], "no change");
  assert.deepEqual(await heard(() => reactivateTeam(TEAM_B)), one);
  assert.deepEqual(await heard(() => closeTeam(TEAM_B)), one);
  assert.deepEqual(await heard(() => cancelTeamClosure(TEAM_B)), one);
  assert.deepEqual(await heard(() => closeTeam(TEAM_B)), one, "suspended");
  assert.deepEqual(await heard(() => runDueTeamClosures(later())), one);
});

test("an App moved to another server, or to another team, is told where it is now", async () => {
  // Nothing uploaded: it moves with no deploy.
  await pg.exec("update apps set source = 'upload'");
  assert.deepEqual(await heard(() => moveAppToServer(APP_A, "srv_2")), [
    ofApp(APP_A),
  ]);
  await joins("user_1", TEAM_B, "owner");
  assert.deepEqual(await heard(() => transferAppToTeam(OTHER, TEAM_B)), [
    ofApp(OTHER, TEAM_B),
  ]);
});

test("a deleted account takes its team along, and the Apps it made elsewhere", async () => {
  await joins("user_b", TEAM_A, "member");
  await pg.exec(
    `update apps set created_by_user_id = 'user_b' where id = '${OTHER}'`,
  );
  const all = {
    deleteCreatedApps: true,
    deleteOwnedWorkspaces: false,
    deleteFoundedTeams: true,
  };
  assert.deepEqual(await heard(() => deleteUser("user_b", all)), [
    ofApp(OTHER, null),
    ofTeam(TEAM_B),
  ]);
});
