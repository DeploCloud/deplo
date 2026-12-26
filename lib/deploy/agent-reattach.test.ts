import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedServer, SERVER_1 } from "../data/app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { runAgentDeploy } from "./agent-deploy";

let db: TestDb;
let pg: PGlite;
let agent: "up" | "dark" | "back" = "up";
let reattaches = 0;
const cancels: string[] = [];

const helloOk = async () => ({
  contractVersion: 1,
  dockerAvailable: true,
  agentVersion: "9.9.9",
  capabilities: ["deploy.build-only"],
});

// Follows the deploy, never a count of dials: another file's leftover job may dial too.
const fakeAgent = () => {
  return {
    hello: async () => {
      if (agent === "dark")
        throw new Error("4 DEADLINE_EXCEEDED: Waiting for LB pick");
      return agent === "back"
        ? { ...(await helloOk()), capabilities: ["deploy.cancel"] }
        : helloOk();
    },
    deploy: async function* () {
      yield { log: { level: "info", text: "building" }, seq: 1 };
      agent = "dark";
      throw new Error("14 UNAVAILABLE: Connection dropped");
    },
    reattach: async function* () {
      reattaches++;
    },
    cancelDeploy: async (id: string) => {
      cancels.push(id);
    },
    close: () => {},
  } as unknown as AgentConnection;
};

describe("reattaching to a deploy whose agent went dark", () => {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    await seedServer(db);
    __setAgentConnectorForTest(async () => fakeAgent());
  });

  after(async () => {
    __setAgentConnectorForTest();
    __resetTestDb();
    await pg.close();
  });

  test("gives up on Hello instead of opening a stream that waits out its deadline", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let done = false;
    const run = runAgentDeploy({
      serverId: SERVER_1,
      deployId: "dpl_dark",
      slug: "web",
      appId: "prj_1",
      imageRef: "deplo/web:dpl_dark",
      composeYaml: "services:\n  web:\n    image: deplo/web:dpl_dark\n",
      network: "deplo-team-team_a",
      env: {},
      plan: { kind: "image", image: "nginx", pull: true },
      buildOnly: true,
      sink: {
        log: (_level, text) => {
          if (text.startsWith("Could not reconnect")) agent = "back";
        },
      },
    }).finally(() => (done = true));
    while (!done) {
      await new Promise((r) => setImmediate(r));
      t.mock.timers.tick(1_000);
    }
    assert.deepEqual(await run, { ready: false, commitSha: "" });
    assert.equal(reattaches, 0);
    assert.deepEqual(cancels, ["dpl_dark"], "the deploy it lost is stopped");
  });
});
