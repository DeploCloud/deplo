import { describe, before, after, test } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedServer } from "../data/app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import { cancelAgentDeploys } from "./agent-deploy";
import { holdingAgent } from "./agent-deploy-test-helpers";

let db: TestDb;
let pg: PGlite;

// A canceled deployment used to go live anyway: only its row was flipped, its server agent never heard of it.
describe("stopping a deployment on its server agent", () => {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    await seedServer(db);
  });

  after(async () => {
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
