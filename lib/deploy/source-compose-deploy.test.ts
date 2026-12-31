import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import { appBuild, apps } from "../db/schema/control-plane/apps";
import {
  deploymentLogs,
  deployments,
} from "../db/schema/control-plane/deployments";
import { domains } from "../db/schema/control-plane/domains";
import {
  BuildKind,
  ContractVersion,
  type DeployEvent,
  type DeployRequest,
} from "../agent/gen/index.deplo.agent.v1";
import { runDeploymentGuarded } from "./build/deploy-run";

const SHA = "c".repeat(40);
const COMPOSE = `services:
  web:
    build: ./web
    image: postgres:16
    ports: ["8080:3000"]
    volumes: ["./data:/data"]
  cache:
    image: redis:7-alpine
`;
let db: TestDb;
let pg: PGlite;
let sent: DeployRequest[] = [];
const CAPS = [
  "deploy.network",
  "git.commit",
  "git.submodules",
  "deploy.railpack",
  "deploy.compose.multi",
  "deploy.compose.source",
  "build.auto-method",
  "deploy.ready-check",
];
let caps = CAPS;
let answer: (req: DeployRequest) => DeployEvent["result"];
const realFetch = globalThis.fetch;

// What each server was asked, in order: `srv_1:stopStack`, `srv_2:deploy`.
let calls: string[] = [];
const fakeAgent = (serverId = "") =>
  new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") return undefined;
        if (prop !== "close" && prop !== "hello")
          calls.push(`${serverId}:${prop}`);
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
            yield { seq: 1, result: answer(req) };
          };
        if (prop === "exportFiles")
          return async function* () {
            yield gzipSync(Buffer.alloc(1024));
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
  __setAgentConnectorForTest(async (serverId) => fakeAgent(serverId));
});

after(async () => {
  globalThis.fetch = realFetch;
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  sent = [];
  calls = [];
  caps = CAPS;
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
  await seedDeployment(db, { id: "dpl_1", appId: "prj_1", status: "queued" });
});

test("a repository's compose file is read, then deployed as a stack under its own agent deploy id", async () => {
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: { path: "docker-compose.yml", content: COMPOSE },
        };
  await runDeploymentGuarded("dpl_1");

  assert.equal(sent.length, 2, "one read, one deploy");
  const [read, stack] = sent;
  assert.equal(read.buildKind, BuildKind.BUILD_KIND_RAILPACK);
  assert.equal(read.buildSpec?.autoMethod, true);
  // The agent replays an id it already ran, so the stack leg must not reuse it.
  assert.notEqual(stack.deployId, read.deployId);
  assert.equal(stack.buildKind, BuildKind.BUILD_KIND_COMPOSE);
  assert.equal(stack.git?.commit, SHA, "the stack is the commit that was read");
  assert.match(stack.composeYaml, /\/data\/stacks\/shop\.src\/web/);
  assert.match(stack.composeYaml, /\/data\/stacks\/shop\.src\/data:\/data/);
  assert.doesNotMatch(stack.composeYaml, /8080:3000/);
  assert.doesNotMatch(stack.composeYaml, /image: postgres:16/);
  assert.equal(stack.ready?.service, "web");
  assert.equal(stack.ready?.port, 3000);

  const dep = (
    await db.select().from(deployments).where(eq(deployments.id, "dpl_1"))
  )[0];
  assert.equal(dep.status, "ready");
  assert.equal(
    dep.imageRef,
    null,
    "a stack has no single image to roll back to",
  );
  const app = (await db.select().from(apps).where(eq(apps.id, "prj_1")))[0];
  assert.match(app.compose ?? "", /deplo\/shop-web:/);
  const build = (
    await db.select().from(appBuild).where(eq(appBuild.appId, "prj_1"))
  )[0];
  assert.equal(build.buildMethod, "compose");
  assert.equal(build.buildMethodAuto, true, "still Detect automatically");
  const dom = (
    await db.select().from(domains).where(eq(domains.id, "dom_1"))
  )[0];
  assert.equal(dom.service, "web");
});

test("an explicit Compose app whose file reaches the server is refused before anything runs", async () => {
  await db
    .update(appBuild)
    .set({ buildMethodAuto: false, buildMethod: "compose" })
    .where(eq(appBuild.appId, "prj_1"));
  answer = () => ({
    ready: false,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "",
    listeningPorts: [],
    imageVolumes: [],
    quotaFailure: 0,
    sourceCompose: {
      path: "compose.yaml",
      content: "services:\n  web:\n    build: .\n    privileged: true\n",
    },
  });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 1, "only the read reached the agent");
  const dep = (
    await db.select().from(deployments).where(eq(deployments.id, "dpl_1"))
  )[0];
  assert.equal(dep.status, "error");
});

test("Detect automatically records the Dockerfile the agent found", async () => {
  answer = () => ({
    ready: true,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "dockerfile",
    listeningPorts: [3000],
    imageVolumes: [],
    quotaFailure: 0,
  });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 1);
  const build = (
    await db.select().from(appBuild).where(eq(appBuild.appId, "prj_1"))
  )[0];
  assert.equal(build.buildMethod, "dockerfile");
  assert.equal(build.buildMethodAuto, true);
});

test("a port the app really listens on is adopted, with its domains", async () => {
  answer = () => ({
    ready: true,
    error: "",
    commitSha: SHA,
    observedPort: 8080,
    builtWith: "railpack",
    listeningPorts: [8080],
    imageVolumes: [],
    quotaFailure: 0,
  });
  await runDeploymentGuarded("dpl_1");
  const build = (
    await db.select().from(appBuild).where(eq(appBuild.appId, "prj_1"))
  )[0];
  assert.equal(build.port, 8080);
  const dom = (
    await db.select().from(domains).where(eq(domains.id, "dom_1"))
  )[0];
  assert.equal(dom.port, 8080);
  assert.equal(sent[0].ready?.port, 3000);
  assert.equal(sent[0].ready?.portRequired, true);
});

test("a compose file of images only falls back to Railpack under Detect automatically", async () => {
  answer = (req) =>
    req.buildSpec?.autoMethod
      ? {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: {
            path: "docker-compose.yml",
            content: "services:\n  mysql:\n    image: mysql:9\n",
          },
        }
      : {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [3000],
          imageVolumes: [],
          quotaFailure: 0,
        };
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 2);
  const [, railpack] = sent;
  assert.equal(railpack.buildKind, BuildKind.BUILD_KIND_RAILPACK);
  assert.equal(railpack.buildSpec?.autoMethod, false);
  assert.equal(railpack.git?.commit, SHA);
  assert.notEqual(railpack.deployId, sent[0].deployId);
  const dep = (
    await db.select().from(deployments).where(eq(deployments.id, "dpl_1"))
  )[0];
  assert.equal(dep.status, "ready");
  const build = (
    await db.select().from(appBuild).where(eq(appBuild.appId, "prj_1"))
  )[0];
  assert.equal(build.buildMethod, "railpack");
  const app = (await db.select().from(apps).where(eq(apps.id, "prj_1")))[0];
  assert.equal(app.compose, null, "no stack was stored");
});

test("a repository's traefik labels never route, even when an admin saved labels for the app", async () => {
  await db
    .update(apps)
    .set({ traefikLabelsBy: USER_1 })
    .where(eq(apps.id, "prj_1"));
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: {
            path: "compose.yaml",
            content:
              'services:\n  web:\n    build: .\n    expose: ["3000"]\n    labels:\n      - traefik.http.routers.evil.rule=Host(`victim.example.com`)\n',
          },
        };
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 2);
  assert.doesNotMatch(sent[1].composeYaml, /victim\.example\.com/);
});

test("a stack's real port is adopted from the port its check used", async () => {
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 8080,
          builtWith: "",
          listeningPorts: [8080],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: { path: "docker-compose.yml", content: COMPOSE },
        };
  await runDeploymentGuarded("dpl_1");
  const dom = (
    await db.select().from(domains).where(eq(domains.id, "dom_1"))
  )[0];
  assert.equal(dom.service, "web");
  assert.equal(dom.port, 8080);
});

test("a single-image deploy drops the stack a source deployed before", async () => {
  await db.update(apps).set({ compose: COMPOSE }).where(eq(apps.id, "prj_1"));
  await db
    .update(appBuild)
    .set({ buildMethodAuto: false, buildMethod: "railpack" })
    .where(eq(appBuild.appId, "prj_1"));
  answer = () => ({
    ready: true,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "",
    listeningPorts: [3000],
    imageVolumes: [],
    quotaFailure: 0,
  });
  await runDeploymentGuarded("dpl_1");
  const app = (await db.select().from(apps).where(eq(apps.id, "prj_1")))[0];
  assert.equal(app.compose, null);
});

test("a stack that fails is not stored as the app's stack", async () => {
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: false,
          error: "Service web keeps restarting (exit code 1)",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: { path: "docker-compose.yml", content: COMPOSE },
        };
  await runDeploymentGuarded("dpl_1");
  const app = (await db.select().from(apps).where(eq(apps.id, "prj_1")))[0];
  assert.equal(app.compose, null);
  const logs = (
    await pg.query<{ text: string }>(
      "select text from deployment_logs order by id",
    )
  ).rows.map((r) => r.text);
  assert.ok(logs.some((l) => /keeps restarting/.test(l)));
  assert.ok(
    !logs.some((l) => /Stack did not reach a running state/.test(l)),
    "the agent's reason is the last word",
  );
});

test("the app's submodules setting reaches the agent on both legs of a stack", async () => {
  await db
    .update(apps)
    .set({ repoSubmodules: true })
    .where(eq(apps.id, "prj_1"));
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: { path: "docker-compose.yml", content: COMPOSE },
        };
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 2);
  assert.equal(sent[0].git?.submodules, true);
  assert.equal(sent[1].git?.submodules, true);
});

test("an agent too old for submodules builds without them and says so", async () => {
  caps = CAPS.filter((c) => c !== "git.submodules");
  await db
    .update(apps)
    .set({ repoSubmodules: true })
    .where(eq(apps.id, "prj_1"));
  answer = () => ({
    ready: true,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "",
    listeningPorts: [3000],
    imageVolumes: [],
    quotaFailure: 0,
  });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent[0].git?.submodules, false);
  const logs = (
    await pg.query<{ text: string }>(
      "select text from deployment_logs order by id",
    )
  ).rows.map((r) => r.text);
  assert.ok(logs.some((l) => /too old to check out git submodules/.test(l)));
});

test("a compose file Detect automatically could not deploy falls back to Railpack and says why", async () => {
  answer = (req) =>
    req.buildSpec?.autoMethod
      ? {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: {
            path: "docker-compose.yml",
            content:
              'services:\n  app:\n    build: .\n    extra_hosts: ["host.docker.internal:host-gateway"]\n',
          },
        }
      : {
          ready: true,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [3000],
          imageVolumes: [],
          quotaFailure: 0,
        };
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 2);
  assert.equal(sent[1].buildKind, BuildKind.BUILD_KIND_RAILPACK);
  assert.notEqual(sent[1].deployId, sent[0].deployId);
  const dep = (
    await db.select().from(deployments).where(eq(deployments.id, "dpl_1"))
  )[0];
  assert.equal(dep.status, "ready");
  const logs = (
    await pg.query<{ text: string }>(
      "select text from deployment_logs order by id",
    )
  ).rows.map((r) => r.text);
  assert.ok(
    logs.some((l) =>
      /docker-compose\.yml can't be deployed from the repository/.test(l),
    ),
  );
});

test("a compose file of images only is named as the app when Railpack then finds no code", async () => {
  answer = (req) =>
    req.buildSpec?.autoMethod
      ? {
          ready: false,
          error: "",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: {
            path: "compose.yml",
            content:
              "services:\n  plausible:\n    image: ghcr.io/plausible/community-edition:v3\n",
          },
        }
      : {
          ready: false,
          error:
            "Railpack could not determine how to build the app. Railpack does not recognise this folder: set the Root directory, or add a Dockerfile.",
          commitSha: SHA,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        };
  await runDeploymentGuarded("dpl_1");
  const logs = (
    await pg.query<{ level: string; text: string }>(
      "select level, text from deployment_logs order by id",
    )
  ).rows;
  assert.ok(
    logs.some(
      (l) =>
        l.level === "error" &&
        /compose\.yml is the app here/.test(l.text) &&
        /Pick Docker Compose/.test(l.text),
    ),
  );
});

test("a repository's stack with replicas starts beside the live one from the images it just built", async () => {
  caps = [...CAPS, "deploy.overlap", "deploy.replicas", "deploy.overlap.stack"];
  const compose =
    "services:\n  web:\n    build: ./web\n    expose: ['3000']\n    deploy:\n      replicas: 2\n";
  answer = (req) => ({
    ready: req.buildKind === BuildKind.BUILD_KIND_COMPOSE,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "",
    listeningPorts: [],
    imageVolumes: [],
    quotaFailure: 0,
    ...(req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {}
      : { sourceCompose: { path: "compose.yaml", content: compose } }),
  });
  await runDeploymentGuarded("dpl_1");

  assert.equal(sent.length, 2, "one read, one deploy");
  const [read, stack] = sent;
  // Detect automatically may still build one image, so only that image's stand-in rides the read.
  assert.doesNotMatch(read.standInComposeYaml, /web_next/, "no stack yet");
  assert.match(stack.composeYaml, /\n  web:\n/);
  assert.match(stack.composeYaml, /build:/);
  assert.match(stack.standInComposeYaml, /\n  web_next:\n/);
  assert.match(stack.standInComposeYaml, /image: deplo\/shop-web:/);
  // Building twice would be a second copy of the work, and a second image name.
  assert.doesNotMatch(stack.standInComposeYaml, /build:/);
});

test("a built image that declares a volume keeps it as a Volume and starts again on it in the same deploy", async () => {
  caps = [...CAPS, "volumes.adopt", "deploy.image-volumes"];
  answer = (req) => ({
    ready: true,
    error: "",
    commitSha: SHA,
    observedPort: 0,
    builtWith: "dockerfile",
    listeningPorts: [3000],
    // Only the build reads the image: the second leg starts what was built.
    imageVolumes: req.buildSpec ? ["/var/lib/app"] : [],
    quotaFailure: 0,
  });
  await runDeploymentGuarded("dpl_1");
  assert.equal(sent.length, 2, "one build, then one start on the Volume");
  const [, second] = sent;
  assert.equal(second.deployId, "dpl_1-volumes");
  assert.match(second.composeYaml, /\/var\/lib\/app/);
  assert.deepEqual(
    second.adoptVolumes.map((a) => [a.target, a.volume]),
    [["/var/lib/app", "deplo-shop-app"]],
  );
  const [dep] = await db
    .select()
    .from(deployments)
    .where(eq(deployments.id, "dpl_1"));
  assert.equal(dep.status, "ready");

  // The next deploy builds once: the Volume is there already.
  sent = [];
  await seedDeployment(db, { id: "dpl_2", appId: "prj_1", status: "queued" });
  await runDeploymentGuarded("dpl_2");
  assert.equal(sent.length, 1);
});

const stackAnswer =
  (sha: string, compose = COMPOSE) =>
  (req: DeployRequest) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? {
          ready: true,
          error: "",
          commitSha: sha,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
        }
      : {
          ready: false,
          error: "",
          commitSha: sha,
          observedPort: 0,
          builtWith: "",
          listeningPorts: [],
          imageVolumes: [],
          quotaFailure: 0,
          sourceCompose: { path: "docker-compose.yml", content: compose },
        };

/** Deploys the stack once, then moves the app to srv_2 and deploys it there at `sha`. */
async function moveTo(sha: string, compose = COMPOSE) {
  caps = [...CAPS, "deploy.compose.prebuilt", "files.source"];
  answer = stackAnswer(SHA, compose);
  await runDeploymentGuarded("dpl_1");
  const [app] = await db.select().from(apps).where(eq(apps.id, "prj_1"));
  const live = /deplo\/shop-web:(\w+)/.exec(app.compose ?? "")![1]!;
  await seedServer(db, "srv_2");
  await db
    .update(apps)
    .set({ serverId: "srv_2", migrateFromServerId: "srv_1" })
    .where(eq(apps.id, "prj_1"));
  await seedDeployment(db, { id: "dpl_2", appId: "prj_1", status: "queued" });
  sent = [];
  calls = [];
  answer = stackAnswer(sha, compose);
  await runDeploymentGuarded("dpl_2");
  return { live, stack: sent.at(-1)! };
}

test("a move of a repository's stack carries the running release to the new server instead of building it", async () => {
  const { live, stack } = await moveTo(SHA);
  assert.match(stack.composeYaml, new RegExp(`deplo/shop-web:${live}`));
  const logs = (
    await db
      .select()
      .from(deploymentLogs)
      .where(eq(deploymentLogs.deploymentId, "dpl_2"))
  ).map((l) => l.text);
  assert.ok(
    logs.includes("Copied the running release to the new server."),
    logs.join("\n"),
  );
});

test("a move onto a new commit builds it there", async () => {
  const { live, stack } = await moveTo("d".repeat(40));
  assert.doesNotMatch(stack.composeYaml, new RegExp(`deplo/shop-web:${live}`));
});

const ranBefore = (a: string, b: string) => {
  const i = calls.indexOf(a);
  return i >= 0 && i < calls.indexOf(b);
};

test("a move of a stack that keeps data stops it on its old server before anything else", async () => {
  await moveTo(SHA);
  assert.ok(ranBefore("srv_1:stopStack", "srv_2:deploy"), calls.join("\n"));
});

test("a move that does not finish starts the app on its old server again", async () => {
  const done = stackAnswer(SHA);
  await moveTo(SHA).catch(() => {});
  calls = [];
  await seedDeployment(db, { id: "dpl_3", appId: "prj_1", status: "queued" });
  answer = (req) =>
    req.buildKind === BuildKind.BUILD_KIND_COMPOSE
      ? { ...done(req)!, ready: false, error: "compose up failed" }
      : done(req);
  await seedServer(db, "srv_3");
  await db
    .update(apps)
    .set({ serverId: "srv_3", migrateFromServerId: "srv_2" })
    .where(eq(apps.id, "prj_1"));
  await runDeploymentGuarded("dpl_3");
  assert.ok(ranBefore("srv_2:stopStack", "srv_3:deploy"), calls.join("\n"));
  assert.ok(
    calls.lastIndexOf("srv_2:startStack") > calls.indexOf("srv_3:deploy"),
    calls.join("\n"),
  );
});

test("a move of a stack that keeps no data leaves it answering until the end", async () => {
  await moveTo(SHA, COMPOSE.replace('    volumes: ["./data:/data"]\n', ""));
  const firstDeploy = calls.indexOf("srv_2:deploy");
  assert.ok(firstDeploy >= 0, calls.join("\n"));
  assert.ok(
    !calls.slice(0, firstDeploy).includes("srv_1:stopStack"),
    calls.join("\n"),
  );
});
