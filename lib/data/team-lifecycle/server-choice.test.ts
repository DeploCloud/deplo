import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { MANAGED_CEILING } from "../../capabilities";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { moveAppToServer } from "../apps/source";
import { setAppBuildServer } from "../apps/build-settings";
import { updateDatabase } from "../databases/server-move";
import { createDestination } from "../destinations/create";
import { setAppPreviewSettings } from "../previews";
import type { ExtensionBadge } from "../../auth/request-context";
import { capsServerChoice, writeTeamCeiling } from "./ceiling";

// Design §6.2, decision 2026-12-25: in a hosting Deplo, Deplo picks where a capped team runs.
const PROFILE = Symbol.for("deplo.instance-profile");
const OURS = ["teams.ceiling.serverChoice", "teams.ceiling.serverDestination"];

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  __setAgentConnectorForTest(
    async () =>
      ({
        stopStack: async () => ({ ok: true, error: "" }),
        startStack: async () => ({ ok: true, error: "" }),
        readStack: async () => ({ exists: false, yaml: "" }),
        destroyStack: async () => ({ ok: true, error: "" }),
        listInstances: async () => [],
        reroute: async () => ({ ok: true, error: "" }),
        close() {},
      }) as unknown as AgentConnection,
  );
});
after(async () => {
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  await pg.exec(`${TRUNCATE_BACKUPS}
    ${TRUNCATE_PROJECT_GRAPH}
    truncate table team_ceilings restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await seedServer(db, "srv_1", { provisioned: true });
  await seedServer(db, "srv_2", { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web", serverId: "srv_1" });
  await seedDatabase(db, { id: "db_main", name: "main", serverId: "srv_1" });
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const [CHOICE, DISK] = OURS;
const choices: [string, () => Promise<unknown>, string][] = [
  ["moving an App", () => moveAppToServer("prj_web", "srv_2"), CHOICE],
  [
    "moving a database",
    () =>
      updateDatabase("db_main", { exposedPublicly: false, serverId: "srv_2" }),
    CHOICE,
  ],
  [
    "picking the build server",
    () => setAppBuildServer("prj_web", { buildServerId: "srv_2" }),
    CHOICE,
  ],
  [
    "picking the preview server",
    () => setAppPreviewSettings("prj_web", { serverId: "srv_2" }),
    CHOICE,
  ],
  [
    "a backup destination on a server's disk",
    () =>
      createDestination({ name: "disk", kind: "server", serverId: "srv_2" }),
    DISK,
  ],
];
const keyOf = (e: unknown) => (e as { key?: string }).key;

test("hosting: a member of a team with a ceiling picks no server", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  for (const [name, fn, key] of choices)
    await assert.rejects(asOwner(fn), (e) => keyOf(e) === key, name);
});

// Every door above asks this one gate, so its answer is theirs.
test("hosting: a team with no ceiling still picks its servers", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  assert.equal(await asOwner(() => capsServerChoice(TEAM_A)), false);
});

test("standard: a ceiling leaves the server choice alone", async () => {
  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  assert.equal(await asOwner(() => capsServerChoice(TEAM_A)), false);
});

test("an unchanged server is not a choice", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  await asOwner(() => setAppBuildServer("prj_web", { buildFallback: true }));
  await asOwner(() => setAppPreviewSettings("prj_web", { serverId: "srv_1" }));
  await asOwner(() =>
    updateDatabase("db_main", { exposedPublicly: false, serverId: "srv_1" }),
  ).catch((e) => assert.ok(!OURS.includes(keyOf(e)!), keyOf(e)));
});

test("hosting: a capped team cannot undo the build server staff picked", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  const builder = async () =>
    (
      (
        await pg.query(
          `select build_server_id b from apps where id = 'prj_web'`,
        )
      ).rows as { b: string | null }[]
    )[0]!.b;
  // No ceiling yet: the same person still picks, and picks nothing.
  await asOwner(() => setAppBuildServer("prj_web", { buildServerId: "srv_2" }));
  await asOwner(() => setAppBuildServer("prj_web", { buildServerId: null }));
  assert.equal(await builder(), null);
  await asOwner(() => setAppBuildServer("prj_web", { buildServerId: "srv_2" }));

  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  for (const buildServerId of [null, ""])
    await assert.rejects(
      asOwner(() => setAppBuildServer("prj_web", { buildServerId })),
      (e) => keyOf(e) === CHOICE,
    );
  await asOwner(() =>
    setAppBuildServer("prj_web", {
      buildServerId: "srv_2",
      buildFallback: false,
    }),
  );
  assert.equal(await builder(), "srv_2");
});

test("hosting: saving an automatic build server unchanged is not a choice", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  await asOwner(() =>
    setAppBuildServer("prj_web", { buildServerId: null, buildFallback: true }),
  );
});

// Decision 2: the ceiling never bounds an extension acting alone, so its own badge and the suspension decide.
test("hosting: an extension alone still moves a capped team's preview server", async () => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = "hosting";
  await writeTeamCeiling(TEAM_A, MANAGED_CEILING, { actor: "test" });
  const badge: ExtensionBadge = {
    slug: "ops",
    installationId: "inst_ops",
    capability: "manage_previews",
    scope: null,
  };
  const alone = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ teamId: TEAM_A, extension: badge }, fn);
  assert.equal(await alone(() => capsServerChoice(TEAM_A)), false);
  await alone(() => setAppPreviewSettings("prj_web", { serverId: "srv_2" }));
  const [row] = (
    await pg.query(`select preview_server_id from apps where id = 'prj_web'`)
  ).rows as { preview_server_id: string | null }[];
  assert.equal(row!.preview_server_id, "srv_2");
  assert.equal(await asOwner(() => capsServerChoice(TEAM_A)), true);
});
