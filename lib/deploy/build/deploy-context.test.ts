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
import { appBuild, apps, appVolumes } from "../../db/schema/control-plane/apps";
import { deployments } from "../../db/schema/control-plane/deployments";
import { domains } from "../../db/schema/control-plane/domains";
import {
  ContractVersion,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import { runDeploymentGuarded } from "./deploy-run";

let db: TestDb;
let pg: PGlite;
let sent: DeployRequest[] = [];
const realFetch = globalThis.fetch;

// The pull request's image declares a volume and listens elsewhere than the app does.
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
            capabilities: [
              "deploy.network",
              "git.commit",
              "deploy.railpack",
              "build.auto-method",
              "deploy.ready-check",
              "volumes.adopt",
              "deploy.image-volumes",
            ],
          });
        if (prop === "deploy")
          return async function* (req: DeployRequest) {
            sent.push(req);
            yield {
              seq: 1,
              result: {
                ready: true,
                error: "",
                commitSha: "c".repeat(40),
                observedPort: 8080,
                builtWith: "dockerfile",
                listeningPorts: [8080],
                imageVolumes: ["/var/lib/app"],
              },
            };
          };
        return async () => ({ ok: true, exists: false, yaml: "", error: "" });
      },
    },
  ) as unknown as AgentConnection;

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
    repo: {
      provider: "github",
      url: "https://github.com/acme/shop",
      repo: "acme/shop",
      branch: "main",
    },
  });
  await db
    .update(appBuild)
    .set({ buildMethodAuto: true })
    .where(eq(appBuild.appId, "prj_1"));
  await db.insert(domains).values({
    id: "dom_1",
    appId: "prj_1",
    name: "shop.example.com",
    status: "valid",
    isPrimary: true,
    ssl: false,
    certProvider: "none",
    port: 3000,
    createdAt: "2026-10-24T00:00:00.000Z",
  });
  await seedPreview(db, { id: "prv_1", appId: "prj_1", prNumber: 7 });
  await seedDeployment(db, {
    id: "dpl_1",
    appId: "prj_1",
    status: "queued",
    environment: "preview",
    previewId: "prv_1",
    prNumber: 7,
    deployKey: "shop__pr-7",
  });
});

test("a preview's image never adds a Volume to the app nor moves its port", async () => {
  const build = async () =>
    (await db.select().from(appBuild).where(eq(appBuild.appId, "prj_1")))[0];
  const portBefore = (await build()).port;

  await runDeploymentGuarded("dpl_1");

  const [dep] = await db
    .select()
    .from(deployments)
    .where(eq(deployments.id, "dpl_1"));
  assert.equal(dep.status, "ready");
  assert.equal(sent.length, 1, "no second start on a kept Volume");
  assert.deepEqual(
    await db.select().from(appVolumes).where(eq(appVolumes.appId, "prj_1")),
    [],
  );
  assert.equal((await build()).port, portBefore);
  const [dom] = await db.select().from(domains).where(eq(domains.id, "dom_1"));
  assert.equal(dom.port, 3000);
});

test("an app that runs an image takes the port the image listens on", async () => {
  await db
    .update(apps)
    .set({ source: "docker-image", dockerImage: "nginx:alpine" })
    .where(eq(apps.id, "prj_1"));
  await seedDeployment(db, {
    id: "dpl_2",
    appId: "prj_1",
    status: "queued",
    environment: "production",
  });

  await runDeploymentGuarded("dpl_2");

  const [build] = await db
    .select()
    .from(appBuild)
    .where(eq(appBuild.appId, "prj_1"));
  assert.equal(build.port, 8080);
  const [dom] = await db.select().from(domains).where(eq(domains.id, "dom_1"));
  assert.equal(dom.port, 8080);
});
