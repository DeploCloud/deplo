import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  deployments as deploymentsTable,
  pendingTeardowns,
} from "../../db/schema/control-plane/deployments";
import {
  ipAssignments,
  ipPortsLeft,
} from "../../db/schema/control-plane/network";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { activities } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
  SERVER_1,
} from "../app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { deleteApp } from "./delete";
import { moveAppToServer, updateAppSource } from "./source";
import { setAppBuildServer } from "./build-settings";
import { withRevokeBeforeTransaction } from "../servers/revoke-test-helpers";
import { completePendingAppMigration } from "./server-move";
import { acceptDataCopyLoss } from "../data-copy";
import { startDeployment } from "../../deploy/build/deploy-start";
import {
  reconcileInFlightDeployments,
  resumeCutMoves,
} from "../../deploy/build/deployment-state";
import { holdKeyedLock } from "../keyed-mutex";
import {
  __setRunnerForTest,
  __resetQueueForTest,
} from "../../deploy/deploy-queue";

let db: TestDb;
let pg: PGlite;

const SRV_A = SERVER_1;
const SRV_B = "srv_b";
const SRV_C = "srv_c";
const APP = "prj_mv";
const SLUG = "mv";
const VOL = "deplo-mv-data";
const T0 = "2026-01-01T00:00:00.000Z";

function tarWith(name: string, content: string): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, "latin1");
  header.write("0000644\0", 100, "latin1");
  header.write("0000000\0", 108, "latin1");
  header.write("0000000\0", 116, "latin1");
  header.write(
    content.length.toString(8).padStart(11, "0") + "\0",
    124,
    "latin1",
  );
  header.write("00000000000\0", 136, "latin1");
  header[156] = 0x30;
  header.write("ustar\0", 257, "latin1");
  header.write("00", 263, "latin1");
  header.write("        ", 148, "latin1");
  let sum = 0;
  for (const b of header) sum += b;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  const body = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  body.write(content, 0, "latin1");
  return gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]));
}
const emptyTar = () => gzipSync(Buffer.alloc(1024));
const REAL = tarWith("data/real.db", "REAL");
const FILES = tarWith("files/config.yml", "CFG");

interface Host {
  stackYaml: string | null;
  volumes: Map<string, Buffer>;
  files: Buffer | null;
  checkout: Buffer | null;
  running: boolean;
  calls: string[];
  onImport?: () => Promise<void>;
  onStart?: () => Promise<void>;
  fail: Partial<
    Record<
      "stop" | "start" | "destroy" | "read" | "import" | "checkout" | "dial",
      string
    >
  >;
}

function host(init: Partial<Host> = {}): Host {
  return {
    stackYaml: null,
    volumes: new Map(),
    files: null,
    checkout: null,
    running: false,
    calls: [],
    fail: {},
    ...init,
  };
}

function fleet(hosts: Record<string, Host>) {
  __setAgentConnectorForTest(async (serverId: string) => {
    const h = hosts[serverId];
    if (!h) throw new AgentUnreachableError(`no host ${serverId}`, 14);
    if (h.fail.dial) throw new AgentUnreachableError(h.fail.dial, 14);
    const conn = {
      hello: async () => ({
        capabilities: [
          "volume-usage",
          "files.source",
          "deploy.compose.checkout",
        ],
      }),
      deploy: async function* (req: { git?: { commit: string } }) {
        h.calls.push(`checkout:${req.git?.commit}`);
        yield { result: { ready: !h.fail.checkout } };
      },
      readStack: async (slug: string) => {
        h.calls.push(`read:${slug}`);
        if (h.fail.read) throw new Error(h.fail.read);
        return { exists: h.stackYaml != null, yaml: h.stackYaml ?? "" };
      },
      stopStack: async (slug: string) => {
        h.calls.push(`stop:${slug}`);
        if (h.fail.stop) return { ok: false, error: h.fail.stop };
        if (h.stackYaml == null) return { ok: false, error: "no such stack" };
        h.running = false;
        return { ok: true, error: "" };
      },
      startStack: async (slug: string) => {
        h.calls.push(`start:${slug}`);
        await h.onStart?.();
        if (h.fail.start) return { ok: false, error: h.fail.start };
        if (h.stackYaml == null) return { ok: false, error: "no such stack" };
        h.running = true;
        return { ok: true, error: "" };
      },
      destroyStack: async (
        slug: string,
        removeVolumes?: boolean,
        reclaim?: string[],
      ) => {
        h.calls.push(`destroy:${slug}:${removeVolumes ? "v" : "keep"}`);
        if (h.fail.destroy) return { ok: false, error: h.fail.destroy };
        h.stackYaml = null;
        h.checkout = null;
        h.running = false;
        if (removeVolumes) h.volumes.clear();
        for (const n of reclaim ?? []) h.volumes.delete(n);
        return { ok: true, error: "" };
      },
      volumeUsage: async (names: string[]) =>
        new Map(
          names
            .filter((n) => h.volumes.has(n))
            .map((n) => [n, h.volumes.get(n)!.length] as const),
        ),
      exportVolume: async function* (name: string) {
        h.calls.push(`export:${name}`);
        const v = h.volumes.get(name);
        if (!v) {
          const e = new Error(`5 NOT_FOUND: no such volume ${name}`);
          (e as { code?: number }).code = 5;
          throw e;
        }
        yield v;
      },
      importVolume: async (
        name: string,
        _wipe: boolean,
        chunks: AsyncIterable<Buffer>,
      ) => {
        h.calls.push(`import:${name}`);
        await h.onImport?.();
        const parts: Buffer[] = [];
        for await (const c of chunks) parts.push(Buffer.from(c));
        if (h.fail.import)
          return {
            ok: false,
            error: h.fail.import,
            bytesWritten: 0,
            sha256: "",
            dropped: { links: 0, special: 0, names: [] },
          };
        h.volumes.set(name, Buffer.concat(parts));
        return {
          ok: true,
          error: "",
          bytesWritten: 0,
          sha256: "",
          dropped: { links: 0, special: 0, names: [] },
        };
      },
      exportFiles: async function* (slug: string, source?: boolean) {
        h.calls.push(`${source ? "exportCheckout" : "exportFiles"}:${slug}`);
        yield (source ? h.checkout : h.files) ?? emptyTar();
      },
      importFiles: async (
        slug: string,
        _wipe: boolean,
        chunks: AsyncIterable<Buffer>,
        source?: boolean,
      ) => {
        h.calls.push(`${source ? "importCheckout" : "importFiles"}:${slug}`);
        const parts: Buffer[] = [];
        for await (const c of chunks) parts.push(Buffer.from(c));
        h[source ? "checkout" : "files"] = Buffer.concat(parts);
        return { ok: true, error: "" };
      },
      listInstances: async () => [],
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
}

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
});

after(async () => {
  __resetTestDb();
  __setAgentConnectorForTest();
  __resetQueueForTest();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
  await pg.exec(
    `truncate table activities, pending_teardowns, ip_assignments restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, SRV_A);
  await seedServer(db, SRV_B);
  await seedServer(db, SRV_C);
  await db
    .update(serversTable)
    .set({ ip: "10.0.0.2", host: "10.0.0.2" })
    .where(eq(serversTable.id, SRV_B));
  await db
    .update(serversTable)
    .set({ ip: "10.0.0.3", host: "10.0.0.3" })
    .where(eq(serversTable.id, SRV_C));
  __setAgentConnectorForTest();
});

const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

async function row() {
  const [r] = await db.select().from(appsTable).where(eq(appsTable.id, APP));
  return r;
}

async function teardownsQueuedOn(serverId: string) {
  return db
    .select({ key: pendingTeardowns.deployKey })
    .from(pendingTeardowns)
    .where(eq(pendingTeardowns.serverId, serverId));
}

async function seedMovable(serverId = SRV_A) {
  await seedApp(db, { id: APP, slug: SLUG, source: "docker-image", serverId });
  await db
    .update(appsTable)
    .set({ dockerImage: "nginx:1", repoUrl: null, repoRepo: null })
    .where(eq(appsTable.id, APP));
  await pg.exec(
    `insert into app_volumes (volume_id, app_id, position, type, name, mount_path, read_only)
       values ('vol_1', '${APP}', 0, 'named', 'data', '/data', false)`,
  );
}

const move = (serverId: string) =>
  asOwner(() =>
    updateAppSource(APP, {
      source: "docker-image",
      dockerImage: "nginx:1",
      repo: null,
      serverId,
    }),
  );

const SINGLE_YAML = `services:
  app:
    image: nginx:1
    volumes:
      - ${VOL}:/data
volumes:
  ${VOL}:
    name: ${VOL}
`;

const quiet = () => {};
const collect = (into: string[]) => (level: string, text: string) =>
  void into.push(`${level}: ${text}`);

test("a move marks the old server as the data's home and queues the deploy that carries it", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await move(SRV_B);
  const r = await row();
  assert.equal(r.serverId, SRV_B);
  assert.equal(
    r.migrateFromServerId,
    SRV_A,
    "the marker no longer depends on a deployment row still existing",
  );
  const deps = await db
    .select({ serverId: deploymentsTable.serverId })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.deepEqual(deps, [{ serverId: SRV_B }]);
});

test("an edit that is not a move leaves a pending move alone", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await move(SRV_B);
  await asOwner(() =>
    updateAppSource(APP, {
      source: "docker-image",
      dockerImage: "nginx:2",
      repo: null,
    }),
  );
  assert.equal((await row()).migrateFromServerId, SRV_A);
});

test("re-targeting a pending move keeps the data's real source and removes the stray stack", async () => {
  await seedMovable();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: host(), [SRV_B]: B, [SRV_C]: host() });
  await move(SRV_B);
  await move(SRV_C);
  const r = await row();
  assert.equal(r.serverId, SRV_C);
  assert.equal(r.migrateFromServerId, SRV_A, "the data never left A");
  assert.ok(
    B.calls.includes(`destroy:${SLUG}:v`),
    `the half-built stack on B went: ${B.calls}`,
  );
});

test("moving back onto the data's server calls the move off", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host({ fail: { dial: "down" } }) });
  await move(SRV_B);
  await move(SRV_A);
  const r = await row();
  assert.equal(r.serverId, SRV_A);
  assert.equal(r.migrateFromServerId, null);
  assert.equal(
    (await teardownsQueuedOn(SRV_B)).length,
    1,
    "the unreachable intermediate host's stack is queued for teardown",
  );
});

test("a host port already published on the target refuses the move", async () => {
  await seedMovable();
  await seedApp(db, { id: "prj_other", slug: "other", serverId: SRV_B });
  await pg.exec(
    `insert into app_ports (port_id, app_id, position, published, target, protocol)
       values ('prt_1', '${APP}', 0, 8080, 80, 'tcp'),
              ('prt_2', 'prj_other', 0, 8080, 80, 'tcp')`,
  );
  await assert.rejects(() => move(SRV_B), /Port 8080 is already published/);
  assert.equal((await row()).serverId, SRV_A);
});

test("an app whose import copy failed is not moved until that is resolved", async () => {
  await seedMovable();
  await db
    .update(appsTable)
    .set({ dataCopyError: "the source was off" })
    .where(eq(appsTable.id, APP));
  await assert.rejects(() => move(SRV_B), /did not come across/);
});

async function pendingMove(opts: { from?: string; to?: string } = {}) {
  await seedMovable(opts.to ?? SRV_B);
  await db
    .update(appsTable)
    .set({ migrateFromServerId: opts.from ?? SRV_A })
    .where(eq(appsTable.id, APP));
}

// The App may still publish on an address its team gave back on each of these servers.
async function releasedWithPorts(...servers: string[]): Promise<void> {
  await db.insert(ipAssignments).values(
    servers.map((serverId) => ({
      id: `ipa_${serverId}`,
      serverId,
      address: "203.0.113.40",
      teamId: TEAM_A,
      teamName: "A",
      assignedAt: T0,
      assignedBy: "staff",
      releasedAt: T0,
    })),
  );
  await db.insert(ipPortsLeft).values(
    servers.map((serverId) => ({
      assignmentId: `ipa_${serverId}`,
      kind: "app" as const,
      workloadId: APP,
    })),
  );
}
const stillWaiting = async () =>
  (
    await db
      .select({ serverId: ipAssignments.serverId })
      .from(ipPortsLeft)
      .innerJoin(ipAssignments, eq(ipAssignments.id, ipPortsLeft.assignmentId))
  ).map((r) => r.serverId);

test("a move with nothing to copy frees the old server's address, not one released on the new server", async () => {
  await pendingMove();
  await releasedWithPorts(SRV_A, SRV_B);
  const A = host();
  fleet({ [SRV_A]: A, [SRV_B]: host({ stackYaml: SINGLE_YAML }) });
  await completePendingAppMigration(APP, SRV_B, collect([]));
  assert.deepEqual(await stillWaiting(), [SRV_B]);
});

test("the data crosses, the new stack comes back up on it, the old host is torn down", async () => {
  await pendingMove();
  await releasedWithPorts(SRV_A, SRV_B);
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
    files: FILES,
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done");
  assert.ok(
    B.volumes.get(VOL)?.equals(REAL),
    "the volume arrived byte for byte",
  );
  assert.equal(B.running, true);
  assert.equal(A.stackYaml, null, "the old stack is gone");
  assert.ok(A.calls.includes(`destroy:${SLUG}:v`), `${A.calls}`);
  assert.deepEqual(await stillWaiting(), [SRV_B], "and so are its ports there");
  assert.equal((await row()).migrateFromServerId, null);
  assert.equal(
    B.calls.includes(`importFiles:${SLUG}`),
    false,
    "a single-image app without mounts has no files dir to carry",
  );
});

async function latestDeployment(status: "ready" | "building") {
  await seedDeployment(db, {
    id: "dpl_mv",
    appId: APP,
    status,
    serverId: SRV_B,
    environment: "production",
  });
  await db.update(appsTable).set({ latestDeploymentId: "dpl_mv" });
}

test("a restart that cut the copy short: the next start copies the data again", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, FILES]]) });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.deepEqual(await resumeCutMoves(), [APP]);
  assert.ok(B.volumes.get(VOL)?.equals(REAL), "the half copy is replaced");
  assert.equal(B.running, true);
  assert.equal((await row()).migrateFromServerId, null);
  assert.deepEqual(await resumeCutMoves(), [], "nothing is left to resume");
});

test("a move whose data is whole is not copied again, even if its old server is still being cleared", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML });
  A.fail.destroy = "busy";
  fleet({ [SRV_A]: A, [SRV_B]: B });
  await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal((await row()).migrateFromServerId, null);
  assert.deepEqual(await resumeCutMoves(), []);
});

test("a move is over before its app starts: a restart there starts it, and copies nothing again", async () => {
  await pendingMove();
  await latestDeployment("ready");
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  let atStart: unknown;
  B.onStart = async () => {
    const r = await row();
    atStart = {
      from: r.migrateFromServerId,
      status: r.status,
      owed: (await teardownsQueuedOn(SRV_A)).length,
    };
  };
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  assert.deepEqual(atStart, { from: null, status: "starting", owed: 1 });
  assert.equal((await row()).status, "active");

  await db
    .update(appsTable)
    .set({ status: "starting" })
    .where(eq(appsTable.id, APP));
  B.running = false;
  B.volumes.set(VOL, FILES);
  A.calls = [];
  assert.deepEqual(await resumeCutMoves(), []);
  assert.equal(B.running, true);
  assert.equal((await row()).status, "active");
  assert.ok(B.volumes.get(VOL)?.equals(FILES), "what it wrote since is kept");
  assert.deepEqual(A.calls, []);
});

for (const [what, failA, failB] of [
  ["cannot be read", { read: "busy" }, {}],
  ["cannot be handed over", {}, { stop: "busy" }],
] as [string, Host["fail"], Host["fail"]][])
  test(`a move resumed after a restart that ${what} starts the app where its data is`, async () => {
    await pendingMove();
    await latestDeployment("ready");
    // The attempt the restart cut had stopped it there.
    const A = host({
      stackYaml: SINGLE_YAML,
      volumes: new Map([[VOL, REAL]]),
      fail: failA,
    });
    const B = host({ stackYaml: SINGLE_YAML, running: true, fail: failB });
    fleet({ [SRV_A]: A, [SRV_B]: B });
    assert.deepEqual(await resumeCutMoves(), [APP]);
    assert.equal(A.running, true);
    const r = await row();
    assert.equal(r.serverId, SRV_A);
    assert.equal(r.migrateFromServerId, null);
    assert.equal(r.status, "active");
  });

const T1 = "2026-01-02T00:00:00.000Z";
const STACK_YAML = `services:
  web:
    build: .
    image: deplo/mv-web:rel1
    volumes:
      - ./data:/app/data
`;
const WRITTEN = tarWith("files/data/app.db", "ROWS");

// A stack built from its source, writing in its ./data: it ran on A, and its new release is on B.
async function pendingStackMove(commitA: string, commitB: string) {
  await seedApp(db, {
    id: APP,
    slug: SLUG,
    serverId: SRV_B,
    compose: STACK_YAML,
  });
  await db
    .update(appsTable)
    .set({ migrateFromServerId: SRV_A })
    .where(eq(appsTable.id, APP));
  await seedDeployment(db, {
    id: "dpl_a",
    appId: APP,
    serverId: SRV_A,
    commitSha: commitA,
    createdAt: T0,
    startedAt: T0,
  });
  await seedDeployment(db, {
    id: "dpl_b",
    appId: APP,
    serverId: SRV_B,
    commitSha: commitB,
    createdAt: T1,
    startedAt: T1,
  });
  const A = host({ stackYaml: STACK_YAML, running: true, checkout: WRITTEN });
  const B = host({ stackYaml: STACK_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  return { A, B };
}

test("a stack built from its repository takes along what it wrote in its folders", async () => {
  const { A, B } = await pendingStackMove("c1", "c1");
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done", lines.join("\n"));
  assert.ok(B.checkout?.equals(WRITTEN), "./data is on the new server");
  assert.equal(B.running, true);
  assert.equal(A.stackYaml, null, "the old stack is gone");
  assert.equal(B.calls.includes("checkout:c1"), false, "it was whole already");
  assert.equal(
    lines.some((l) => /not copied/.test(l)),
    false,
    lines.join("\n"),
  );
});

test("a move that also deploys a newer commit puts its files over the copied folders", async () => {
  const { A, B } = await pendingStackMove("c1", "c2");
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  const copied = B.calls.indexOf(`importCheckout:${SLUG}`);
  assert.ok(copied >= 0 && B.calls.indexOf("checkout:c2") > copied);
  assert.ok(B.calls.indexOf(`start:${SLUG}`) > B.calls.indexOf("checkout:c2"));
  assert.equal(A.stackYaml, null);
});

test("a newer commit that cannot be checked out there rolls the move back, the folders intact", async () => {
  const { A, B } = await pendingStackMove("c1", "c2");
  B.fail.checkout = "no access";
  assert.equal(
    await completePendingAppMigration(APP, SRV_B, quiet),
    "rolled-back",
  );
  assert.equal(A.running, true);
  assert.ok(A.checkout?.equals(WRITTEN));
  assert.equal((await row()).serverId, SRV_A);
});

test("folders that cannot follow a new archive stay on the old server, its stack stopped and kept", async () => {
  const { A, B } = await pendingStackMove("", "");
  await db
    .update(appsTable)
    .set({
      source: "upload",
      repoProvider: null,
      repoUrl: null,
      repoRepo: null,
      uploadId: "upl_2",
      uploadUploadedAt: T1,
    })
    .where(eq(appsTable.id, APP));
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done", lines.join("\n"));
  assert.equal(B.running, true);
  assert.equal(A.running, false);
  assert.ok(A.checkout?.equals(WRITTEN), "nothing there is removed");
  assert.deepEqual(await teardownsQueuedOn(SRV_A), []);
  assert.ok(
    lines.some((l) => /folder \.\/data .* stays on srv_1/.test(l)),
    lines.join("\n"),
  );
});

test("a restart during the build of a move starts the app again where its data is", async () => {
  await pendingMove();
  await latestDeployment("building");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  fleet({ [SRV_A]: A, [SRV_B]: host() });
  await reconcileInFlightDeployments();
  for (let i = 0; i < 100 && !A.running; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(A.running, true);
  assert.equal((await row()).migrateFromServerId, SRV_A);
});

test("a failed copy rolls the move back: the app is on its old server, running, and the new stack is gone", async () => {
  await pendingMove();
  await db
    .update(appsTable)
    .set({
      buildServerId: SRV_B,
      productionUrl: "https://mv-word-0a000002.deplo.site",
    })
    .where(eq(appsTable.id, APP));
  const dom = {
    appId: APP,
    status: "valid",
    isPrimary: false,
    ssl: false,
    createdAt: T0,
  };
  await db.insert(domainsTable).values([
    {
      ...dom,
      id: "dom_1",
      name: "mv-word-0a000002.deplo.site",
      isPrimary: true,
      source: "auto",
    },
    { ...dom, id: "dom_2", name: "typed-0a000002.deplo.site" },
    {
      ...dom,
      id: "dom_3",
      name: "www.acme.com",
      redirectTo: "typed-0a000002.deplo.site",
    },
  ]);
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({
    stackYaml: SINGLE_YAML,
    running: true,
    fail: { import: "disk full" },
  });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "rolled-back");
  const r = await row();
  assert.equal(r.serverId, SRV_A);
  assert.equal(r.migrateFromServerId, null);
  assert.equal(r.status, "active");
  assert.equal(r.buildServerId, SRV_A, "the build server followed it back");
  assert.equal(r.productionUrl, "https://mv-word-0a000001.deplo.site");
  const doms = await db.select().from(domainsTable).orderBy(domainsTable.id);
  assert.deepEqual(
    doms.map((d) => [d.name, d.redirectTo]),
    [
      ["mv-word-0a000001.deplo.site", null],
      ["typed-0a000001.deplo.site", null],
      ["www.acme.com", "typed-0a000001.deplo.site"],
    ],
    "the names on the server's address too, generated or typed",
  );
  assert.equal(A.running, true, "the old stack was started again");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "and its data is untouched");
  assert.equal(B.stackYaml, null, "the half-built new stack is gone");
  assert.match(lines.at(-1)!, /rolled back.*still on srv_1/);
  assert.equal(
    lines.some((l) => /move the app back/.test(l)),
    false,
    "no advice that would copy the empty side over the full one",
  );
});

test("an unreachable old server holds the move: stopped on the new server, blocked, retried by the next deploy", async () => {
  await pendingMove();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({
    [SRV_A]: host({ fail: { dial: "connect ECONNREFUSED" } }),
    [SRV_B]: B,
  });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "held");
  const r = await row();
  assert.equal(r.serverId, SRV_B, "nothing to go back to");
  assert.equal(
    r.migrateFromServerId,
    SRV_A,
    "the marker survives: A still has the data",
  );
  assert.match(r.dataCopyError, /srv_1 could not be reached/);
  assert.equal(r.status, "error");
  assert.equal(
    B.running,
    false,
    "not serving an empty app as if nothing happened",
  );

  await assert.doesNotReject(() =>
    asOwner(() => startDeployment(APP, { creator: "o" })),
  );
  await db
    .update(appsTable)
    .set({ migrateFromServerId: null })
    .where(eq(appsTable.id, APP));
  await assert.rejects(
    () => asOwner(() => startDeployment(APP, { creator: "o" })),
    /did not come across/,
  );
});

test("accepting the loss of a held move ends it and queues the old host's stack for teardown", async () => {
  await pendingMove();
  fleet({
    [SRV_A]: host({ fail: { dial: "down" } }),
    [SRV_B]: host({ stackYaml: SINGLE_YAML }),
  });
  await completePendingAppMigration(APP, SRV_B, quiet);
  await asOwner(() => acceptDataCopyLoss({ kind: "app", id: APP }));
  const r = await row();
  assert.equal(r.dataCopyError, "");
  assert.equal(r.migrateFromServerId, null);
  assert.equal((await teardownsQueuedOn(SRV_A)).length, 1);
});

test("a retry after a hold copies the data once the old server answers", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
    fail: { dial: "down" },
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "held");
  A.fail = {};
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  const r = await row();
  assert.equal(
    r.dataCopyError,
    "",
    "the hold is lifted by the copy that worked",
  );
  assert.equal(r.migrateFromServerId, null);
  assert.ok(B.volumes.get(VOL)?.equals(REAL));
});

test("a deploy that lands on a server the app has since left removes its stray stack and copies nothing", async () => {
  await pendingMove({ to: SRV_C });
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B, [SRV_C]: host({ stackYaml: SINGLE_YAML }) });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "nothing");
  assert.equal(B.stackYaml, null, "the stray stack on B is gone");
  assert.deepEqual(A.calls, [], "A was not touched");
  assert.equal(
    (await row()).migrateFromServerId,
    SRV_A,
    "the move is still pending",
  );
});

test("a deploy that finishes on the old server after the move keeps the data the move will copy", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host();
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_A, quiet);
  assert.equal(outcome, "nothing");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "the old host keeps its data");
  assert.notEqual(A.stackYaml, null, "the old stack is left for the copy");
  assert.equal((await row()).migrateFromServerId, SRV_A);
});

test("a move re-targeted while its data copies keeps the old server's data and stack", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({
    stackYaml: SINGLE_YAML,
    running: true,
    onImport: async () => {
      await db
        .update(appsTable)
        .set({ serverId: SRV_C })
        .where(eq(appsTable.id, APP));
    },
  });
  fleet({ [SRV_A]: A, [SRV_B]: B, [SRV_C]: host() });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "nothing");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "the old host keeps its data");
  assert.notEqual(A.stackYaml, null, "the old stack stays for the next copy");
  assert.equal(A.running, true, "and runs until then");
  assert.equal(B.calls.includes(`start:${SLUG}`), false, B.calls.join());
  assert.equal((await row()).migrateFromServerId, SRV_A);
  assert.ok(
    lines.some((l) => /moved again/.test(l)),
    lines.join("\n"),
  );
});

test("a server move is refused while a deploy, copy or restore holds the app", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  const release = await holdKeyedLock(`app-lifecycle:${APP}`);
  try {
    await assert.rejects(move(SRV_B), /busy with a deploy/);
  } finally {
    release();
  }
  assert.equal((await row()).serverId, SRV_A);
});

test("an app that never ran on the old server moves without stopping anything", async () => {
  await pendingMove();
  const A = host();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "nothing");
  assert.equal(B.running, true);
  assert.deepEqual(B.calls, [], "the fresh stack was left alone");
  assert.equal((await row()).migrateFromServerId, null);
});

test("an imported app - data on the old host, never deployed there - still carries its volume", async () => {
  await pendingMove();
  const A = host({ volumes: new Map([[VOL, REAL]]) });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "done");
  assert.ok(B.volumes.get(VOL)?.equals(REAL));
  assert.equal(
    A.calls.includes(`stop:${SLUG}`),
    false,
    "no stack to stop there",
  );
  assert.equal(A.volumes.has(VOL), false, "the imported volume was reclaimed");
});

test("a volume not found where Deplo looked keeps the old host's volumes", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([["deplo-mv-other", REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done");
  assert.ok(A.calls.includes(`destroy:${SLUG}:keep`), `${A.calls}`);
  assert.equal(
    A.volumes.has("deplo-mv-other"),
    true,
    "nothing on A was reclaimed",
  );
  assert.ok(lines.some((l) => /was not on srv_1/.test(l)));
});

test("what a move leaves behind on purpose is said in the log", async () => {
  await pendingMove();
  await pg.exec(
    `insert into app_volumes (volume_id, app_id, position, type, name, mount_path, host_path, read_only)
       values ('vol_2', '${APP}', 1, 'host', 'shared', '/mnt/shared', '/srv/shared', false)`,
  );
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  fleet({
    [SRV_A]: A,
    [SRV_B]: host({ stackYaml: SINGLE_YAML, running: true }),
  });
  const lines: string[] = [];
  await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.ok(
    lines.some((l) => /host path \/srv\/shared is not copied/.test(l)),
    lines.join("\n"),
  );
});

test("an empty files dir on the old host never wipes the one the deploy just rendered", async () => {
  await pendingMove();
  await pg.exec(
    `insert into app_mounts (app_id, position, file_path, content)
       values ('${APP}', 0, 'config.yml', 'a: 1')`,
  );
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true, files: FILES });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  assert.equal(B.calls.includes(`importFiles:${SLUG}`), false);
  assert.ok(B.files?.equals(FILES), "B's rendered files are intact");
});

test("deleting an app mid-move tears its stack down on the old host too", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  await asOwner(() => deleteApp(APP));
  assert.equal(A.stackYaml, null, `the old host's stack went too: ${A.calls}`);
  assert.equal(B.stackYaml, null);
});

test("moveAppToServer keeps the source, records the move and redeploys", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  const dom = {
    appId: APP,
    status: "valid",
    isPrimary: false,
    ssl: false,
    createdAt: T0,
  };
  await db.insert(domainsTable).values([
    { ...dom, id: "dom_1", name: "typed-0a000001.deplo.site" },
    { ...dom, id: "dom_2", name: "acme.com" },
  ]);
  await asOwner(() => moveAppToServer(APP, SRV_B));
  const r = await row();
  assert.equal(r.serverId, SRV_B);
  assert.equal(r.migrateFromServerId, SRV_A);
  assert.equal(r.dockerImage, "nginx:1");
  const doms = await db.select().from(domainsTable).orderBy(domainsTable.id);
  assert.deepEqual(
    doms.map((d) => d.name),
    ["typed-0a000002.deplo.site", "acme.com"],
  );
  const deps = await db
    .select({ serverId: deploymentsTable.serverId })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.deepEqual(deps, [{ serverId: SRV_B }]);
  const acts = await db
    .select({ message: activities.message })
    .from(activities);
  assert.ok(
    acts.some((a) => a.message === `Moved ${APP} to ${SRV_B}`),
    JSON.stringify(acts),
  );
});

test("moveAppToServer on an upload app with no archive moves without deploying", async () => {
  await seedApp(db, { id: APP, slug: SLUG, source: "upload", serverId: SRV_A });
  await db
    .update(appsTable)
    .set({ repoUrl: null, repoRepo: null })
    .where(eq(appsTable.id, APP));
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await asOwner(() => moveAppToServer(APP, SRV_B));
  assert.equal((await row()).serverId, SRV_B);
  const deps = await db
    .select()
    .from(deploymentsTable)
    .where(eq(deploymentsTable.appId, APP));
  assert.equal(deps.length, 0);
});

test("a revoke that lands after the roster read still stops the move", async () => {
  await seedMovable();
  fleet({ [SRV_A]: host(), [SRV_B]: host() });
  await assert.rejects(
    withRevokeBeforeTransaction(db, SRV_B, () => move(SRV_B)),
    /isn't available to this team/,
  );
  assert.equal((await row()).serverId, SRV_A);
});

test("a revoke that lands after the roster read keeps builds off that server", async () => {
  await seedMovable();
  await assert.rejects(
    withRevokeBeforeTransaction(db, SRV_B, () =>
      asOwner(() => setAppBuildServer(APP, { buildServerId: SRV_B })),
    ),
    /isn't available to this team/,
  );
  assert.notEqual((await row()).buildServerId, SRV_B);
});
