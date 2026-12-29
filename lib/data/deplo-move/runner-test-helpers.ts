import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { runWithIdentity } from "../../auth/request-context";
import { getDb } from "../../db/client";
import type { TestDb } from "../../db/test-harness";
import type { MoveWorkloadInfo } from "../../deplo-move/protocol";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import {
  __resetMigrationFetchForTest,
  __setMigrationFetchForTest,
} from "../../migration/transport";
import { seedApp, seedDeployment } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import { invalidateFrozen } from "./freeze";
import type { RestoreOptions } from "./restore";
import {
  __setAfterMoveForTest,
  __setRestorerForTest,
  __waitForMoveForTest,
} from "./runner";
import { invalidateSchedulesPaused } from "./schedules";
import { startMove } from "./target";
import { connectMove } from "./target-connect";
import {
  MOVE_CODE,
  OLD,
  SELF_IP,
  dumpOf,
  fakeAgents,
  fakeOldDeplo,
  helloOf,
  summary,
  tarGz,
  workloadInfo,
  type FakeOldDeplo,
} from "./target-test-helpers";
import { __setDeployStarterForTest } from "./workload-copy";

let db: TestDb;
let pg: PGlite;
export let agents: ReturnType<typeof fakeAgents>;
export let old: FakeOldDeplo;
export let afterMoves = 0;
export let restored: RestoreOptions[] = [];
export let deploys: {
  appId: string;
  rollbackOf: string | null;
  image: string | null;
  pastSuspension: boolean;
}[] = [];
let deployStatus = "ready";
// Apps whose first deploy here fails, as one that needs its data to start does.
export const failsAtFirst = new Set<string>();
// Runs after the stub copy lands, to give one test rows of its own.
let afterRestore: (opts: RestoreOptions) => Promise<void> = async () => {};

export function setDeployStatus(status: string): void {
  deployStatus = status;
}

export function setAfterRestore(
  fn: (opts: RestoreOptions) => Promise<void>,
): void {
  afterRestore = fn;
}

export const T0 = "2026-01-01T00:00:00.000Z";
export const DB_VOLUME = "deplo-db-main_db-main-data";
export const WEB_IMAGE = "deplo/web:dpl_web1";
const UPLOAD_PATH = "/data/uploads/prj_site/upl_abc/archive.tar.gz";

const WORKLOADS: MoveWorkloadInfo[] = [
  workloadInfo({
    kind: "database",
    id: "db_main",
    name: "main",
    slug: "db-main",
    volumes: [DB_VOLUME],
  }),
  workloadInfo({
    kind: "app",
    id: "prj_web",
    name: "web",
    slug: "web",
    volumes: ["deplo-web_data"],
    files: true,
    hostPaths: [{ path: "/srv/web-uploads", allowFile: false }],
    image: { ref: WEB_IMAGE, deploymentId: "dpl_web1" },
  }),
  workloadInfo({
    kind: "app",
    id: "prj_site",
    name: "site",
    slug: "site",
    running: false,
    upload: { filename: "site.tar.gz" },
  }),
];

export const DATA = {
  [`volume:${DB_VOLUME}`]: tarGz("PG_VERSION", "16"),
  "volume:deplo-web_data": tarGz("index.html", "<h1>hi</h1>"),
  "files:prj_web": tarGz("files/notes.txt", "notes"),
  "hostpath:/srv/web-uploads": tarGz("photo.jpg", "jpeg"),
  [`image:${WEB_IMAGE}`]: Buffer.from("image-bytes"),
  "upload:prj_site": Buffer.from("archive-bytes"),
};

// Stands in for the copy engine: the old Deplo's rows land with their servers mapped onto this one's.
async function sourceRestore(
  lines: AsyncIterable<string>,
  opts: RestoreOptions,
): Promise<{ rows: number; unreadable: number }> {
  restored.push(opts);
  for await (const line of lines) void line;
  await pg.exec(
    "truncate table memberships, membership_capabilities, users, teams cascade",
  );
  await seedIdentity(db, {
    teams: [
      { id: "team_src1", slug: "src1" },
      { id: "team_src2", slug: "src2" },
    ],
    users: [{ id: "user_src", teamId: "team_src1", role: "owner" }],
  });
  const serverId = opts.serverMap.get("srv_web")!;
  await seedDatabase(db, {
    id: "db_main",
    teamId: "team_src1",
    serverId,
    name: "main",
  });
  for (const [id, slug] of [
    ["prj_web", "web"],
    ["prj_site", "site"],
  ])
    await seedApp(db, { id, slug, teamId: "team_src1", serverId });
  await seedDeployment(db, {
    id: "dpl_web1",
    appId: "prj_web",
    imageRef: WEB_IMAGE,
    serverId,
  });
  await seedDeployment(db, { id: "dpl_site1", appId: "prj_site", serverId });
  await seedDeployment(db, {
    id: "dpl_inflight",
    appId: "prj_web",
    status: "queued",
    serverId: "srv_web",
  });
  await pg.exec(`
    update apps set name = slug;
    update apps set latest_deployment_id = 'dpl_web1' where id = 'prj_web';
    update apps set latest_deployment_id = 'dpl_site1', source = 'upload',
      upload_id = 'upl_abc', upload_filename = 'site.tar.gz',
      upload_path = '${UPLOAD_PATH}' where id = 'prj_site';`);
  await afterRestore(opts);
  const copied = { rows: 12, unreadable: 0 };
  await getDb().transaction((tx) => opts.commit!(tx, copied));
  return copied;
}

// Each runner test file's beforeEach: this Deplo empty, the old one faked, agents and deploys stubbed.
export async function resetRunnerFixture(
  testDb: TestDb,
  testPg: PGlite,
): Promise<void> {
  db = testDb;
  pg = testPg;
  await pg.exec(`truncate table deplo_moves, deplo_move_servers,
    deplo_move_workloads, servers, apps, databases, deployments, activities,
    registration_links, membership_capabilities, memberships, users, teams,
    instance_settings, pending_teardowns, migration_runs, extension_installations
    restart identity cascade;`);
  await seedIdentity(db, {
    teams: [{ id: TEAM_A, slug: "alpha" }],
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServerRow(db, {
    id: "srv_self",
    name: "this-machine",
    ip: SELF_IP,
    host: SELF_IP,
  });
  agents = fakeAgents();
  __setAgentConnectorForTest(agents.connector);
  old = fakeOldDeplo({
    hello: helloOf({
      counts: { teams: 2, users: 1, apps: 2, databases: 1, servers: 1 },
      servers: [summary({ id: "srv_web", name: "web", apps: 2, databases: 1 })],
    }),
    dump: dumpOf({}),
    workloads: WORKLOADS,
    data: { ...DATA },
  });
  __setMigrationFetchForTest(old.fetch);
  restored = [];
  __setRestorerForTest(sourceRestore);
  deploys = [];
  deployStatus = "ready";
  failsAtFirst.clear();
  __setDeployStarterForTest(async (appId, opts) => {
    deploys.push({
      appId,
      rollbackOf: opts.rollback?.deploymentId ?? null,
      image: opts.rollback?.imageRef ?? null,
      pastSuspension: opts.pastSuspension ?? false,
    });
    const id = `dpl_move${deploys.length}`;
    await seedDeployment(db, {
      id,
      appId,
      status: (failsAtFirst.delete(appId) ? "error" : deployStatus) as "ready",
      createdAt: new Date().toISOString(),
    });
    return id;
  });
  afterMoves = 0;
  __setAfterMoveForTest(async () => {
    afterMoves += 1;
  });
  afterRestore = async () => {};
  invalidateFrozen();
  invalidateSchedulesPaused();
}

export function undoRunnerFixture(): void {
  __resetMigrationFetchForTest();
  __setAgentConnectorForTest();
  __setRestorerForTest();
  __setAfterMoveForTest();
  __setDeployStarterForTest();
  invalidateFrozen();
  invalidateSchedulesPaused();
}

export const asAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
// An instance admin of the old Deplo, signed in here once the copy landed.
export const asCopiedAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: "user_src", teamId: "team_src1" }, fn);

export async function startedMove(): Promise<string> {
  const preview = await asAdmin(() =>
    connectMove({ url: OLD, code: MOVE_CODE }),
  );
  assert.equal(preview.canStart, true, preview.problems.join(" "));
  await asAdmin(() =>
    startMove(preview.id, [{ from: "srv_web", to: "srv_self" }]),
  );
  await __waitForMoveForTest();
  return preview.id;
}

export const oldDeploGone = () =>
  __setMigrationFetchForTest(async () => {
    throw Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ECONNREFUSED" },
    });
  });
