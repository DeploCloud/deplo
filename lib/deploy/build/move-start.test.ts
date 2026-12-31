import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { seedApp, seedDeployment } from "../../data/app-graph-test-helpers";
import {
  APP,
  REAL,
  SLUG,
  SRV_A,
  SINGLE_YAML,
  SRV_B,
  T0,
  VOL,
  db,
  fleet,
  host,
  pg,
  row,
  seedMovable,
  serverMoveFixture,
  tarWith,
  type Host,
} from "../../data/apps/server-move-test-helpers";
import { loadDeploymentLogs } from "../../data/deployments/logs";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { runDeploymentGuarded } from "./deploy-run";

serverMoveFixture();

const VOLUME = `deplo-${SLUG}_app-build`;
const FILES = tarWith("files/package.json", "{}");
const COMPOSE = `services:
  web:
    image: oven/bun:1
    volumes:
      - ./:/src:ro
      - app-build:/app
volumes:
  app-build: {}
`;
const ON_A = "mv-word-0a000001.deplo.site";
const ON_B = "mv-word-0a000002.deplo.site";

/** The App as the Move button leaves it: on B, its deploy queued, its data still on A. */
async function movedToB(compose: string, a: Partial<Host>, b: Partial<Host>) {
  await seedApp(db, {
    id: APP,
    slug: SLUG,
    source: "compose",
    repo: null,
    serverId: SRV_B,
    compose,
  });
  return queuedOnB({ stackYaml: compose, files: FILES, ...a }, b);
}

async function queuedOnB(a: Partial<Host>, b: Partial<Host>) {
  await db
    .update(appsTable)
    .set({ migrateFromServerId: SRV_A, productionUrl: `https://${ON_B}` })
    .where(eq(appsTable.id, APP));
  await db.insert(domainsTable).values({
    id: "dom_1",
    appId: APP,
    name: ON_B,
    status: "valid",
    isPrimary: true,
    ssl: false,
    source: "auto",
    createdAt: T0,
  });
  await seedDeployment(db, {
    id: "dpl_mv",
    appId: APP,
    status: "queued",
    serverId: SRV_B,
    environment: "production",
  });
  await db.update(appsTable).set({ latestDeploymentId: "dpl_mv" });
  const A = host({ running: true, ...a });
  const B = host(b);
  fleet({ [SRV_A]: A, [SRV_B]: B });
  return { A, B };
}

const deployed = async () => {
  await runDeploymentGuarded("dpl_mv");
  const [dep] = await db
    .select({ status: deploymentsTable.status })
    .from(deploymentsTable)
    .where(eq(deploymentsTable.id, "dpl_mv"));
  const lines = (await loadDeploymentLogs("dpl_mv")).map((l) => l.text);
  return { status: dep!.status, log: lines.join("\n") };
};

async function assertBackOnA(A: Host, B: Host, log: string) {
  const r = await row();
  assert.deepEqual(
    [r.serverId, r.migrateFromServerId, r.status, r.productionUrl],
    [SRV_A, null, "active", `https://${ON_A}`],
    log,
  );
  const [dom] = await db.select().from(domainsTable);
  assert.equal(dom!.name, ON_A);
  assert.equal(A.running, true);
  assert.ok(A.files?.equals(FILES), "its files are where they were");
  assert.equal(B.stackYaml, null, "nothing of it is left on the new server");
  assert.equal(B.running, false);
}

test("a stack that cannot start without its files and volumes finds both on the new server", async () => {
  const { A, B } = await movedToB(
    COMPOSE,
    { volumes: new Map([[VOLUME, REAL]]) },
    {
      boots: () =>
        !A.running &&
        Boolean(B.files?.equals(FILES)) &&
        Boolean(B.volumes.get(VOLUME)?.equals(REAL)),
    },
  );
  const { status, log } = await deployed();
  assert.equal(status, "ready", log);
  assert.equal(B.running, true);
  assert.equal(A.stackYaml, null, "the old stack is gone");
  assert.equal(
    B.calls.filter((c) => c.startsWith("import:")).length,
    1,
    "the data is copied once",
  );
  assert.equal(B.calls.includes(`stop:${SLUG}`), false, "and it stays up");
  const r = await row();
  assert.deepEqual(
    [r.serverId, r.migrateFromServerId, r.status],
    [SRV_B, null, "active"],
  );
});

test("a file only the old server holds is there before the stack that mounts it starts", async () => {
  const { A, B } = await movedToB(
    "services:\n  web:\n    image: nginx:1\n    volumes: ['./app.conf:/etc/app.conf:ro']\n",
    {},
    { boots: () => A.running && Boolean(B.files?.equals(FILES)) },
  );
  const { status, log } = await deployed();
  assert.equal(status, "ready", log);
  assert.equal(A.stackYaml, null);
  assert.equal((await row()).migrateFromServerId, null);
});

test("a move whose deploy fails goes back: server, address and all, and nothing stays on the new one", async () => {
  const { A, B } = await movedToB(
    COMPOSE,
    { volumes: new Map([[VOLUME, REAL]]) },
    { boots: () => false },
  );
  const { status, log } = await deployed();
  assert.equal(status, "error");
  assert.match(log, /move did not finish, so .* is back on srv_1/);
  await assertBackOnA(A, B, log);
  assert.ok(A.volumes.get(VOLUME)?.equals(REAL));
  assert.equal(B.volumes.size, 0);
});

test("data that cannot be copied stops the move before anything is deployed", async () => {
  const { A, B } = await movedToB(
    COMPOSE,
    { volumes: new Map([[VOLUME, REAL]]) },
    { boots: () => true, fail: { import: "disk full" } },
  );
  const { status, log } = await deployed();
  assert.equal(status, "error");
  assert.match(log, /disk full.*rolled back/);
  assert.equal(B.calls.includes(`deploy:${SLUG}`), false);
  await assertBackOnA(A, B, log);
});

test("a deploy stopped by hand sends the app back too", async () => {
  const { A, B } = await movedToB(
    COMPOSE,
    { volumes: new Map([[VOLUME, REAL]]) },
    {
      boots: async () => {
        await db
          .update(deploymentsTable)
          .set({ status: "canceled" })
          .where(eq(deploymentsTable.id, "dpl_mv"));
        return false;
      },
    },
  );
  const { status, log } = await deployed();
  assert.equal(status, "canceled");
  await assertBackOnA(A, B, log);
});

test("the old server not answering, a failed move keeps waiting for it on the new one", async () => {
  await movedToB(COMPOSE, { fail: { dial: "down" } }, { boots: () => false });
  const { status } = await deployed();
  assert.equal(status, "error");
  const r = await row();
  assert.deepEqual([r.serverId, r.migrateFromServerId], [SRV_B, SRV_A]);
});

test("a volume the App got during its deploy is looked for on the old server, whose volumes are then kept", async () => {
  await seedMovable(SRV_B);
  const { A, B } = await queuedOnB(
    { stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) },
    {
      boots: async () => {
        await pg.exec(
          `insert into app_volumes (volume_id, app_id, position, type, name, mount_path, read_only)
             values ('vol_2', '${APP}', 1, 'named', 'late', '/late', false)`,
        );
        return true;
      },
    },
  );
  const { status, log } = await deployed();
  assert.equal(status, "ready", log);
  assert.match(log, /deplo-mv-late was not on srv_1/);
  assert.ok(A.calls.includes(`destroy:${SLUG}:keep`), A.calls.join());
  assert.ok(B.volumes.get(VOL)?.equals(REAL));
  assert.equal(B.running, true);
});
