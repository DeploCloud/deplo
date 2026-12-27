import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedIdentity, TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../../data/app-graph-test-helpers";
import {
  appPreviews,
  deployments,
} from "../../db/schema/control-plane/deployments";
import {
  ContractVersion,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import { withKeyedLock } from "../../data/keyed-mutex";
import { stopDeploymentRun } from "../../data/deployments/cancel-and-delete";
import { until } from "../agent-deploy-test-helpers";
import { runDeploymentGuarded } from "./deploy-run";

const APPROVED = "a".repeat(40);
const MOVED = "b".repeat(40);
let db: TestDb;
let pg: PGlite;
let sent: DeployRequest[] = [];
let destroyed: [string, boolean | undefined][] = [];
let cloned = APPROVED;
let branchTip: string | null = null;
const realFetch = globalThis.fetch;

const fakeAgent = () =>
  new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") return undefined;
        if (prop === "close") return () => {};
        if (prop === "hello")
          return async () => ({
            contractVersion: ContractVersion.CONTRACT_VERSION_V1,
            dockerAvailable: true,
            agentVersion: "9.9.9",
            capabilities: ["deploy.network", "git.commit", "deploy.railpack"],
          });
        if (prop === "deploy")
          return async function* (req: DeployRequest) {
            sent.push(req);
            yield {
              seq: 1,
              result: { ready: true, error: "", commitSha: cloned },
            };
          };
        if (prop === "destroyStack")
          return async (key: string, removeVolumes?: boolean) => {
            destroyed.push([key, removeVolumes]);
            return { ok: true, error: "" };
          };
        return async () => ({ ok: true, exists: false, yaml: "", error: "" });
      },
    },
  ) as unknown as AgentConnection;

const status = async (id = "dpl_1") =>
  (await db.select().from(deployments).where(eq(deployments.id, id)))[0].status;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    branchTip && String(input).includes("/branches/")
      ? Response.json({ commit: { sha: branchTip } })
      : new Response("rate limited", { status: 403 })) as typeof fetch;
  __setAgentConnectorForTest(async () => fakeAgent());
});

after(async () => {
  globalThis.fetch = realFetch;
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  sent = [];
  destroyed = [];
  cloned = APPROVED;
  branchTip = null;
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams, github_apps restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, {
    id: "prj_1",
    teamId: TEAM_A,
    slug: "web",
    repo: {
      provider: "github",
      url: "https://github.com/acme/repo",
      repo: "acme/repo",
      branch: "main",
    },
  });
  await seedPreview(db, {
    id: "prv_1",
    appId: "prj_1",
    prNumber: 1,
    isFork: true,
    approvedAt: "2026-01-01T00:00:00.000Z",
  });
  await db
    .update(appPreviews)
    .set({
      headCloneUrl: "https://github.com/someone/repo.git",
      approvedSha: APPROVED,
    })
    .where(eq(appPreviews.id, "prv_1"));
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_1",
    status: "queued",
    previewId: "prv_1",
    prNumber: 1,
    deployKey: "web__pr-1",
  });
});

test("a fork preview that cloned a commit nobody approved is torn down with its data", async () => {
  cloned = MOVED;
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 1);
  assert.deepEqual(destroyed, [["web__pr-1", true]]);
  assert.equal(await status(), "error");

  // The control: the approved commit builds and stays up.
  await seedDeployment(db, {
    id: "dpl_2",
    appId: "prj_1",
    status: "queued",
    previewId: "prv_1",
    prNumber: 1,
    deployKey: "web__pr-1",
  });
  cloned = APPROVED;
  destroyed = [];
  await runDeploymentGuarded("dpl_2");
  assert.deepEqual(destroyed, []);
  assert.equal(await status("dpl_2"), "ready");
});

test("a fork whose branch already moved past the approved commit never reaches the agent", async () => {
  branchTip = MOVED;
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 0);
  assert.equal(await status(), "error");
});

test("a build stopped while it waits for its app's turn never reaches the agent", async () => {
  await seedDeployment(db, { id: "dpl_3", appId: "prj_1", status: "queued" });
  let release = () => {};
  const held = withKeyedLock(
    "app-lifecycle:prj_1",
    () => new Promise<void>((r) => (release = r)),
  );
  let now = "queued";
  const run = runDeploymentGuarded("dpl_3");
  const poll = setInterval(async () => (now = await status("dpl_3")), 5);
  await until(() => now === "building");
  clearInterval(poll);
  assert.equal(await stopDeploymentRun("dpl_3", "prj_1"), true);
  release();
  await Promise.all([held, run]);
  assert.deepEqual(sent, []);
  assert.equal(await status("dpl_3"), "canceled");
});

test("a deploy tried again after a GitHub wait is a new one for the agent, which would replay the old", async () => {
  await seedDeployment(db, { id: "dpl_4", appId: "prj_1", status: "queued" });
  await db
    .update(deployments)
    .set({ waitCount: 2 })
    .where(eq(deployments.id, "dpl_4"));
  await runDeploymentGuarded("dpl_4");
  assert.deepEqual(
    sent.map((r) => r.deployId),
    ["dpl_4-try2"],
  );
  assert.equal(await status("dpl_4"), "ready");
});
