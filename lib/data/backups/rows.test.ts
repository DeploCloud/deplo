import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  backupDestination,
  backupRuns,
  backups,
} from "../../db/schema/control-plane/backups";
import { databases } from "../../db/schema/control-plane/databases";
import { decryptSecret, encryptSecret } from "../../crypto";
import type { Backup, BackupDestination, BackupRun } from "../../types/backup";
import type { Database } from "../../types/database";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { TRUNCATE_BACKUPS } from "../backup-test-helpers";
import {
  assembleBackup,
  assembleBackupRun,
  assembleDatabase,
  assembleDestination,
  backupRunToRow,
  backupToRow,
  databaseToRow,
  destinationToRow,
} from "./rows";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_BACKUPS}
    truncate table app_build_method_settings, app_build, apps, servers,
      users, teams restart identity cascade;`);
  await seedIdentity(db);
  await seedServer(db, "srv_1");
  await seedServer(db, "srv_2");
});

const at = (day: number) =>
  `2026-03-${String(day).padStart(2, "0")}T00:00:00.000Z`;

// Every field distinct, so a mapper that swaps two columns of one type fails.
const destination: BackupDestination = {
  id: "dst_1",
  teamId: TEAM_A,
  name: "Offsite",
  kind: "s3",
  provider: "aws",
  endpoint: "https://s3.example.com",
  region: "eu-west-1",
  bucket: "bucket-1",
  accessKeyEnc: encryptSecret("access-plain"),
  secretKeyEnc: encryptSecret("secret-plain"),
  serverId: null,
  path: "/backups",
  ageRecipient: "age1recipient",
  ageIdentityEnc: encryptSecret("AGE-SECRET-KEY-plain"),
  recoveryKeySavedAt: at(1),
  allowPrivateEndpoint: true,
  s3ExtraArgs: "--no-verify-ssl",
  status: "unverified",
  createdAt: at(2),
  lastTestAt: at(3),
  lastTestError: "timeout",
  lastTestServerId: "srv_2",
  lastTestMs: 41,
  lastFreeBytes: 1000,
  lastTotalBytes: 2000,
  resolvedPath: "/srv/backups",
};

test("a destination's encrypted keys come back exactly as stored, each in its own field", async () => {
  await db.insert(backupDestination).values(destinationToRow(destination));
  const [row] = await db.select().from(backupDestination);
  const back = assembleDestination(row);
  assert.deepEqual(back, destination);
  assert.equal(decryptSecret(back.accessKeyEnc!), "access-plain");
  assert.equal(decryptSecret(back.secretKeyEnc!), "secret-plain");
  assert.equal(decryptSecret(back.ageIdentityEnc!), "AGE-SECRET-KEY-plain");
});

test("a database keeps its encrypted connection string and its limits through the row", async () => {
  const base: Database = {
    id: "db_1",
    teamId: TEAM_A,
    environmentId: null,
    name: "main",
    logo: "data:image/png;base64,AA",
    type: "postgres",
    version: "16",
    username: "app",
    dbName: "appdb",
    status: "running",
    dataCopyError: "copy failed",
    migrationRunId: "mrun_1",
    serverId: "srv_2",
    host: "db-main",
    port: 5432,
    connectionStringEnc: encryptSecret("postgres://app:pw@db-main/appdb"),
    exposedPublicly: true,
    exposedPort: 15432,
    resources: {
      memoryMb: 1,
      memoryReservationMb: 2,
      swapMb: 3,
      cpuMilli: 4,
      cpuShares: 5,
      cpuset: "0-1",
      pidsLimit: 6,
      shmSizeMb: 7,
      storageGb: 8,
      nofile: 9,
      nproc: 10,
      oomScoreAdj: 11,
    },
    customImage: "postgres:16-alpine",
    customCommand: "postgres -c fsync=on",
    cronEnabled: true,
    restartLoopGuard: false,
    restartLoopStoppedAt: at(4),
    mounts: [],
    sizeMb: 512,
    createdAt: at(5),
  };
  const mounts = [
    { filePath: "init.sql", content: "select 1", mountPath: "/x" },
  ];
  await db.insert(databases).values(databaseToRow(base));
  await db
    .insert(databases)
    .values(
      databaseToRow({ ...base, id: "db_2", name: "bare", resources: null }),
    );

  const rows = await db.select().from(databases);
  const one = assembleDatabase(
    rows.find((r) => r.id === "db_1")!,
    mounts,
  );
  assert.deepEqual(one, { ...base, mounts });
  assert.equal(
    decryptSecret(one.connectionStringEnc),
    "postgres://app:pw@db-main/appdb",
  );
  const bare = assembleDatabase(rows.find((r) => r.id === "db_2")!);
  assert.equal(bare.resources, null, "no limits read back as no limits");
});

test("a backup schedule and its run round-trip through their rows", async () => {
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await db.insert(backupDestination).values(destinationToRow(destination));
  const backup: Backup = {
    id: "bkp_1",
    teamId: TEAM_A,
    name: "Nightly",
    targetKind: "app",
    databaseId: null,
    appId: "prj_1",
    destinationId: "dst_1",
    schedule: "0 3 * * *",
    timezone: "Europe/Rome",
    retentionCount: 9,
    lastRunAt: at(6),
    lastStatus: "failed",
    enabled: false,
    createdAt: at(7),
  };
  const run: BackupRun = {
    id: "run_1",
    teamId: TEAM_A,
    backupId: "bkp_1",
    targetKind: "app",
    databaseId: null,
    appId: "prj_1",
    destinationId: "dst_1",
    targetId: "prj_1",
    objectKey: "alpha/prj_1/run_1.tar.gz.age",
    sizeBytes: 123,
    decryptedSizeBytes: 456,
    heldMs: 789,
    sha256: "f".repeat(64),
    orphanedAt: at(8),
    status: "success",
    error: "late warning",
    startedAt: at(9),
    finishedAt: at(10),
  };
  await db.insert(backups).values(backupToRow(backup));
  await db.insert(backupRuns).values(backupRunToRow(run));

  assert.deepEqual(
    assembleBackup((await db.select().from(backups))[0]),
    backup,
  );
  assert.deepEqual(
    assembleBackupRun((await db.select().from(backupRuns))[0]),
    run,
  );
});
