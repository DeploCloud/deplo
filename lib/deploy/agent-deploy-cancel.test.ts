import { describe, before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedServer } from "../data/app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import { holdingAgent, until } from "./agent-deploy-test-helpers";
import { cancelAgentDeploys } from "./agent-deploy-cancel";

let db: TestDb;
let pg: PGlite;
// The wait before a stop is sent again does not hold the process open, so something here must.
let awake: NodeJS.Timeout;

// A canceled deployment used to go live anyway: only its row was flipped, its server agent never heard of it.
describe("stopping a deployment on its server agent", () => {
  before(async () => {
    awake = setInterval(() => {}, 1_000);
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    await seedServer(db);
  });

  after(async () => {
    clearInterval(awake);
    __setAgentConnectorForTest();
    __resetTestDb();
    await pg.close();
  });

  test("each of the deployment's deploys still running is stopped, and nothing else", async () => {
    const agent = holdingAgent();
    const stack = await agent.start("dpl_a-stack");
    const other = await agent.start("dpl_ab");

    await cancelAgentDeploys("dpl_a");
    assert.deepEqual(agent.canceled, ["dpl_a-stack"]);
    const res = await stack.result;
    assert.equal(res.ready, false);
    assert.match(res.error ?? "", /canceled/);

    agent.finish("dpl_ab");
    assert.equal((await other.result).ready, true);
  });

  test("a deploy that already ended is not sent anything", async () => {
    const agent = holdingAgent();
    const run = await agent.start("dpl_done");
    agent.finish("dpl_done");
    await run.result;

    await cancelAgentDeploys("dpl_done");
    assert.deepEqual(agent.canceled, []);
  });

  test("a deploy stopped before its agent heard of it never starts there", async () => {
    const agent = holdingAgent();
    let asked = false;
    let go = () => {};
    const held = new Promise<void>((r) => (go = r));
    agent.beforeHello(async () => {
      asked = true;
      await held;
    });
    const result = agent.run("dpl_early");
    await until(() => asked);
    void cancelAgentDeploys("dpl_early");
    agent.beforeHello(null);
    go();
    assert.equal((await result).ready, false);
    assert.deepEqual(agent.started, []);
  });

  test("a stop that reaches the agent before the deploy does is sent again", async () => {
    const agent = holdingAgent();
    let arrive = () => {};
    agent.beforeRegister(new Promise<void>((r) => (arrive = r)));
    const result = agent.run("dpl_upload");
    await until(() => agent.opened.includes("dpl_upload"));
    const stopping = cancelAgentDeploys("dpl_upload");
    await until(() => agent.canceled.length > 0);
    arrive();
    await stopping;
    assert.equal((await result).ready, false);
  });

  test("an agent without deploy.cancel is never asked, and finishes the deploy as before", async () => {
    const agent = holdingAgent(["deploy.build-only"]);
    const run = await agent.start("dpl_old");

    await cancelAgentDeploys("dpl_old");
    assert.deepEqual(agent.canceled, []);
    agent.finish("dpl_old");
    assert.equal((await run.result).ready, true);
  });

  test("a deploy stopped before its server agent heard of it never starts there", async () => {
    const agent = holdingAgent();
    const result = agent.run("dpl_early");
    await cancelAgentDeploys("dpl_early");
    assert.equal((await result).ready, false);
    assert.equal(agent.isRunning("dpl_early"), false);
  });
});
