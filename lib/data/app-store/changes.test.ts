import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { StoreRelease } from "../../templates/releases";
import { loadAppGraph } from "../app-graph-load";
import { seedApp, seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { hurry } from "./box-test-helpers";
import { changesFor } from "./changes";
import { waitUntilUp } from "./checks";
import type { Hold } from "./hold";

let db: TestDb;
let pg: PGlite;
before(async () => {
  hurry();
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

const release = (compose: string, config = ""): StoreRelease =>
  ({ template: "notes", compose, config }) as StoreRelease;

test("an update keeps the names this App gave its services, and moves a new one out of the way", async () => {
  await seedApp(db, {
    id: "other",
    source: "compose",
    repo: null,
    compose: "services:\n  web:\n    image: a:1\n  cache:\n    image: c:1\n",
  });
  await seedApp(db, {
    id: "mine",
    source: "compose",
    repo: null,
    compose: "services:\n  web-2:\n    image: notes:1\n",
  });
  const app = (await loadAppGraph("mine"))!;
  const { compose, renames, env } = await changesFor(
    app,
    release("services:\n  web:\n    image: notes:1\n"),
    release(
      "services:\n  web:\n    image: notes:2\n    depends_on: [cache]\n  cache:\n    image: c:2\n",
      '[config.env]\nCACHE = "redis://cache:6379"\n',
    ),
  );
  assert.match(compose, /^ {2}web-2:\n {4}image: notes:2/m);
  assert.match(compose, /^ {2}cache-2:/m);
  assert.match(compose, /depends_on: ?\[? ?-?\s*cache-2/);
  assert.equal(renames.get("web"), "web-2");
  assert.deepEqual(env, [{ key: "CACHE", value: "redis://cache-2:6379" }]);
});

test("a password Deplo no longer knows is never made up again", async () => {
  await seedApp(db, {
    id: "keys",
    source: "compose",
    repo: null,
    compose: "services:\n  k:\n    image: k:1\n",
  });
  const app = (await loadAppGraph("keys"))!;
  const vars = '[variables]\npw = "${password:16}"\n\n[config.env]\n';
  await assert.rejects(
    changesFor(
      app,
      release(
        "services:\n  k:\n    image: k:1\n",
        `${vars}URL = "x:\${pw}@db"`,
      ),
      release(
        "services:\n  k:\n    image: k:2\n",
        `${vars}URL = "x:\${pw}@db"\nPW = "\${pw}"`,
      ),
    ),
    { key: "apps.store.variableUnknown" },
  );
});

const hold = { check: () => {} } as Hold;
const box = { id: "app", slug: "app", serverId: SERVER_1 };
const says = (
  ...services: [
    name: string,
    state: string,
    health?: string,
    restarts?: () => number,
  ][]
) =>
  __setAgentConnectorForTest(
    async () =>
      ({
        close: () => {},
        listInstances: async () =>
          services.map(([service, state, health = "", restarts]) => ({
            name: service,
            service,
            state,
            health,
            running: state === "running" || state === "restarting",
            restartCount: restarts?.() ?? 0,
            startedAtUnix: 1,
          })),
      }) as never,
  );
const stack = `services:
  web: { image: a, restart: always }
  db: { image: b, restart: always, healthcheck: { test: [CMD, "true"] } }
  init: { image: c }
  tool: { image: d, profiles: [debug] }
`;

test("an App is up once each service runs, and each health check passes", async () => {
  says(["web", "running"], ["db", "running", "healthy"], ["init", "exited"]);
  await waitUntilUp(hold, box, stack);
  for (const services of [
    [
      ["web", "running"],
      ["db", "running", "starting"],
      ["init", "exited"],
    ],
    [
      ["web", "running"],
      ["db", "running"],
      ["init", "exited"],
    ],
    [
      ["web", "exited"],
      ["db", "running", "healthy"],
      ["init", "exited"],
    ],
    [
      ["web", "running", "unhealthy"],
      ["db", "running", "healthy"],
    ],
    [
      ["db", "running", "healthy"],
      ["init", "exited"],
    ],
    [],
  ] as Parameters<typeof says>[]) {
    says(...services);
    await assert.rejects(waitUntilUp(hold, box, stack, { within: 10 }), {
      key: "apps.store.notUp",
    });
  }
});

test("a service that keeps crashing ends the wait at once", async () => {
  let n = 0;
  says(["web", "restarting", "", () => n++], ["db", "running", "healthy"]);
  const began = Date.now();
  await assert.rejects(waitUntilUp(hold, box, stack, { within: 60_000 }), {
    params: { part: "web" },
  });
  assert.ok(Date.now() - began < 5_000);
});
