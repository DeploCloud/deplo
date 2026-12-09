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
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../../data/app-graph-test-helpers";
import { apps } from "../../db/schema/control-plane/apps";
import {
  deploymentLogs,
  deployments,
} from "../../db/schema/control-plane/deployments";
import {
  ContractVersion,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import { REPLICAS_DATA_MESSAGE } from "../replicas";
import { runDeploymentGuarded } from "./deploy-run";

const COMPOSE = `services:
  web:
    image: nginx:1.27
    volumes:
      - data:/data
  worker:
    image: busybox:1.36
`;
let db: TestDb;
let pg: PGlite;
let sent: DeployRequest[] = [];
let caps: string[] = [];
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
            capabilities: caps,
          });
        if (prop === "deploy")
          return async function* (req: DeployRequest) {
            sent.push(req);
            yield { seq: 1, result: { ready: true, error: "", commitSha: "" } };
          };
        return async () => ({ ok: true, exists: false, yaml: "", error: "" });
      },
    },
  ) as unknown as AgentConnection;

const outcome = async (id: string) => ({
  status: (await db.select().from(deployments).where(eq(deployments.id, id)))[0]
    .status,
  log: (
    await db
      .select()
      .from(deploymentLogs)
      .where(eq(deploymentLogs.deploymentId, id))
  )
    .map((l) => l.text)
    .join("\n"),
});

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  globalThis.fetch = (async () =>
    new Response("offline", { status: 503 })) as typeof fetch;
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
  caps = ["deploy.network", "deploy.compose.multi", "deploy.ready-check"];
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, {
    id: "prj_1",
    teamId: TEAM_A,
    slug: "shop",
    source: "compose",
    repo: null,
    compose: COMPOSE,
  });
});

test("extra flags that scale a service keeping data stop the stack before the agent sees it", async () => {
  // Saved while `web` had no volume: the deploy holds the rule against today's YAML.
  await db
    .update(apps)
    .set({ composeUpArgs: "--scale web=3" })
    .where(eq(apps.id, "prj_1"));
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "queued" });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 0);
  const refused = await outcome("dpl_1");
  assert.equal(refused.status, "error");
  assert.ok(refused.log.includes(REPLICAS_DATA_MESSAGE), refused.log);

  await db
    .update(apps)
    .set({ composeUpArgs: "--scale worker=3" })
    .where(eq(apps.id, "prj_1"));
  await seedDeployment(db, { id: "dpl_2", appId: "prj_1", status: "queued" });
  await runDeploymentGuarded("dpl_2");
  assert.equal(sent.length, 1);
  assert.equal((await outcome("dpl_2")).status, "ready");
});

test("a server agent too old for stacks fails the deploy by name, with nothing sent", async () => {
  caps = ["deploy.network"];
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "queued" });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 0);
  const failed = await outcome("dpl_1");
  assert.equal(failed.status, "error");
  assert.match(failed.log, /too old to run multi-service compose stacks/);
});
