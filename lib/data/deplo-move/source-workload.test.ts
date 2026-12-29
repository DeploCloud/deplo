import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_PUBLIC_URL = "https://old.example";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps, appVolumes } from "../../db/schema/control-plane/apps";
import type { WorkloadRef } from "../../deplo-move/protocol";
import { seedApp } from "../app-graph-test-helpers";
import { moveHostPath } from "./source-streams";
import { MoveRefusedError } from "./source-row";
import { moveWorkload } from "./source-workload";
import {
  MAIN,
  MAIN_VOLUME,
  SRV,
  WEB,
  agent,
  copying,
  resetSourceFixture,
  seedMain,
  seedWeb,
  text,
  undoSourceFixture,
  unreachable,
} from "./source-test-helpers";

let db: TestDb;
let pg: PGlite;
let dataDir: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  dataDir = mkdtempSync(join(tmpdir(), "deplo-move-source-"));
});

after(async () => {
  undoSourceFixture();
  __resetTestDb();
  await pg.close();
  rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => resetSourceFixture(db, pg, dataDir));

test("an app's workload is read live: running, present volumes, host paths, its image", async () => {
  await seedWeb();
  const caller = await copying();
  agent.running.set("web", true);
  assert.deepEqual(await moveWorkload(caller, WEB), {
    kind: "app",
    id: WEB.id,
    name: WEB.id,
    slug: "web",
    serverId: SRV,
    running: true,
    volumes: ["deplo-web-data"],
    files: false,
    hostPaths: [{ path: "/srv/web-uploads", allowFile: true }],
    skippedHostPaths: ["/var/run/docker.sock"],
    image: { ref: "deplo/web:1", deploymentId: "dep_build" },
    upload: null,
  });

  agent.capabilities = [];
  const old = await moveWorkload(caller, WEB);
  assert.deepEqual(
    old.volumes,
    ["deplo-web-data", "deplo-web-cache"],
    "an agent that cannot say which exist lists them all",
  );
});

test("an app on its way to another server is refused until it lands", async () => {
  await seedWeb();
  const caller = await copying();
  await db
    .update(apps)
    .set({ migrateFromServerId: SRV })
    .where(eq(apps.id, WEB.id));
  await assert.rejects(
    moveWorkload(caller, WEB),
    (e) => e instanceof MoveRefusedError && e.status === 409,
  );
});

test("a compose app's volumes come from its live stack, and its files come too", async () => {
  const compose = `services:
  api:
    image: api
    volumes:
      - pgdata:/var/lib/postgresql/data
      - /srv/data:/data
      - ./conf:/etc/conf
volumes:
  pgdata: {}
  shared:
    external: true
`;
  await seedApp(db, {
    id: "prj_stack",
    slug: "stack",
    serverId: SRV,
    source: "compose",
    repo: null,
    compose,
  });
  const caller = await copying();
  agent.stacks.set("stack", compose);
  agent.present.add("deplo-stack_pgdata");
  const info = await moveWorkload(caller, { kind: "app", id: "prj_stack" });
  assert.deepEqual(info.volumes, ["deplo-stack_pgdata"]);
  assert.equal(info.files, true);
  assert.deepEqual(info.hostPaths, [{ path: "/srv/data", allowFile: true }]);
  assert.deepEqual(info.skippedHostPaths, []);
  assert.equal(info.image, null, "a compose stack builds no image of its own");
});

test("a database's workload is its data volume", async () => {
  await seedMain();
  const caller = await copying();
  assert.deepEqual(await moveWorkload(caller, MAIN), {
    kind: "database",
    id: MAIN.id,
    name: "main",
    slug: "db-main",
    serverId: SRV,
    running: false,
    volumes: [MAIN_VOLUME],
    files: false,
    hostPaths: [],
    skippedHostPaths: [],
    image: null,
    upload: null,
  });
  await assert.rejects(moveWorkload(caller, { kind: "app", id: "nope" }), {
    status: 404,
  });
  await assert.rejects(
    moveWorkload(caller, { kind: "server" as never, id: SRV }),
    { status: 400 },
  );
  unreachable();
  await assert.rejects(moveWorkload(caller, MAIN), {
    status: 424,
    message: /^main: /,
  });
});

test("a server's own paths and read-only binds are never copied, and the step refuses them", async () => {
  const compose = `services:
  api:
    image: api
    volumes:
      - /srv/certs:/certs:ro
      - /srv/shared:/a:ro
      - type: bind
        source: /srv/ro-long
        target: /x
        read_only: true
  worker:
    image: worker
    volumes:
      - /srv/shared:/b
      - /var/lib/docker:/docker
`;
  await seedApp(db, {
    id: "prj_sys",
    slug: "sys",
    serverId: SRV,
    source: "compose",
    repo: null,
    compose,
  });
  const host = (
    position: number,
    hostPath: string,
    readOnly = false,
  ): typeof appVolumes.$inferInsert => ({
    appId: "prj_sys",
    position,
    volumeId: `vol_${position}`,
    type: "host",
    name: `v${position}`,
    hostPath,
    mountPath: `/m${position}`,
    readOnly,
  });
  await db
    .insert(appVolumes)
    .values([
      host(0, "/srv/media"),
      host(1, "/var"),
      host(2, "/etc/nginx"),
      host(3, "/srv/../etc/passwd"),
      host(4, "/opt/deplo/data"),
      host(5, "/data/uploads"),
      host(6, "/lib64"),
      host(7, "/run/secrets"),
      host(8, "/srv/config", true),
      host(9, "/proc/1"),
    ]);
  const sys: WorkloadRef = { kind: "app", id: "prj_sys" };
  const caller = await copying();
  const info = await moveWorkload(caller, sys);
  assert.deepEqual(
    info.hostPaths.map((h) => h.path).sort(),
    ["/srv/media", "/srv/shared"],
    "a path one service writes is data, even if another reads it",
  );
  assert.deepEqual(info.skippedHostPaths?.sort(), [
    "/data/uploads",
    "/etc/nginx",
    "/etc/passwd",
    "/lib64",
    "/opt/deplo/data",
    "/proc/1",
    "/run/secrets",
    "/srv/certs",
    "/srv/config",
    "/srv/ro-long",
    "/var",
    "/var/lib/docker",
  ]);

  for (const path of [
    "/var/lib/docker",
    "/var",
    "/srv/../etc/passwd",
    "/srv/certs",
  ])
    await assert.rejects(
      moveHostPath(caller, { ...sys, path, allowFile: true }),
      { status: 409, message: /is not copied/ },
      path,
    );
  await assert.rejects(moveHostPath(caller, { ...sys, path: "/srv/certs" }), {
    message: "/srv/certs is only mounted read-only, so it is not copied.",
  });
  assert.equal(
    await text(moveHostPath(caller, { ...sys, path: "/srv/media" })),
    "hostpath:/srv/media:false|end",
  );
  assert.deepEqual(
    agent.calls.filter((c) => c.startsWith("hostpath")),
    ["hostpath:/srv/media:false"],
  );
});

test("a folder named by a variable, by ~ or by .. is listed as not copied", async () => {
  await seedApp(db, {
    id: "prj_env",
    slug: "env",
    serverId: SRV,
    source: "compose",
    repo: null,
    compose: `services:
  api:
    image: api
    volumes:
      - \${DATA_DIR}/x:/config
      - \${MEDIA:-/srv/media}/tv:/tv:ro
      - /srv/$NAME/y:/y
      - ~/home:/home
      - ../shared:/shared
      - ./conf:/etc/conf
      - named:/named
      - /srv/plain:/plain
      - type: bind
        source: \${LONG}
        target: /long
volumes:
  named: {}
`,
  });
  const caller = await copying();
  const info = await moveWorkload(caller, { kind: "app", id: "prj_env" });
  assert.deepEqual(info.hostPaths, [{ path: "/srv/plain", allowFile: true }]);
  assert.deepEqual(info.skippedHostPaths?.sort(), [
    "${DATA_DIR}/x",
    "${LONG}",
    "${MEDIA:-/srv/media}/tv",
    "../shared",
    "/srv/$NAME/y",
    "~/home",
  ]);
});
