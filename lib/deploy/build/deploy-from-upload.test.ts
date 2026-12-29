import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { appBuild, apps } from "../../db/schema/control-plane/apps";
import { deployments } from "../../db/schema/control-plane/deployments";
import {
  ContractVersion,
  type DeployEvent,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import { runDeploymentGuarded } from "./deploy-run";

const MARKER = `marker-${process.pid}-${Date.now()}`;
let db: TestDb;
let pg: PGlite;
let fixtures: string;
let archive: string;
let ready = true;
// Where the control plane had the upload extracted while the agent was building it.
let seenAt: string | null = null;
let contextBytes = 0;
const realFetch = globalThis.fetch;

const extractedCopy = () =>
  readdirSync(tmpdir())
    .filter((d) => d.startsWith("deplo-build-"))
    .map((d) => join(tmpdir(), d))
    .find((d) => existsSync(join(d, MARKER))) ?? null;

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
              "deploy.railpack",
              "build.auto-method",
            ],
          });
        if (prop === "deploy")
          return async function* (
            req: DeployRequest,
          ): AsyncGenerator<DeployEvent> {
            seenAt = extractedCopy();
            contextBytes = req.contextTar?.length ?? 0;
            yield {
              seq: 1,
              result: {
                ready,
                error: ready ? "" : "build failed",
                commitSha: "",
                observedPort: 0,
                builtWith: "dockerfile",
                listeningPorts: [],
                imageVolumes: [],
                quotaFailure: 0,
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
  fixtures = mkdtempSync(join(tmpdir(), "deplo-upload-test-"));
  const src = join(fixtures, "src");
  mkdirSync(src);
  writeFileSync(join(src, "Dockerfile"), "FROM nginx:1.27\n");
  writeFileSync(join(src, MARKER), "");
  archive = join(fixtures, "site.tar.gz");
  const tar = spawnSync("tar", ["-czf", archive, "-C", src, "."]);
  assert.equal(tar.status, 0, String(tar.stderr));
});

after(async () => {
  globalThis.fetch = realFetch;
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
  rmSync(fixtures, { recursive: true, force: true });
});

beforeEach(async () => {
  seenAt = null;
  contextBytes = 0;
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_1", teamId: TEAM_A, slug: "site", repo: null });
  await db
    .update(apps)
    .set({
      source: "upload",
      uploadId: "upl_1",
      uploadFilename: "site.tar.gz",
      uploadPath: archive,
      uploadSize: 1,
      uploadUploadedAt: "2026-01-01T00:00:00.000Z",
    })
    .where(eq(apps.id, "prj_1"));
  await db
    .update(appBuild)
    .set({ buildMethodAuto: true })
    .where(eq(appBuild.appId, "prj_1"));
});

for (const built of [true, false])
  test(`an upload is unpacked only for its build and removed after it, when the build ${built ? "succeeds" : "fails"}`, async () => {
    ready = built;
    await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "queued" });
    await runDeploymentGuarded("dpl_1");

    assert.ok(seenAt, "the agent built while the upload was unpacked");
    assert.ok(contextBytes > 0, "the agent got the unpacked tree");
    assert.equal(
      existsSync(seenAt),
      false,
      "the unpacked upload outlived its build",
    );
    const [dep] = await db
      .select()
      .from(deployments)
      .where(eq(deployments.id, "dpl_1"));
    assert.equal(dep.status, built ? "ready" : "error");
  });
