import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import type { TestDb } from "../../db/test-harness";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appBasicAuthUsers } from "../../db/schema/control-plane/domains";
import { runWithIdentity } from "../../auth/request-context";
import { encryptSecret } from "../../crypto";
import { insertEnvVars } from "../app-graph-load";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { __resetExportTrailForTest } from "./export";
import { storeUpload } from "../../deploy/upload";

export const USER_NO_REVEAL = "user_no_reveal";
const USER_B = "user_b";
export const INTRUDER = "user_intruder";
export const T0 = "2026-01-01T00:00:00.000Z";

let db: TestDb;
let pg: PGlite;

export async function uploadArchive(appId: string, bytes: string) {
  const stored = await storeUpload({
    appId,
    filename: "site.tar.gz",
    ext: ".tar.gz",
    body: new Blob([bytes]).stream(),
  });
  await db
    .update(appsTable)
    .set({
      source: "upload",
      uploadId: stored.id,
      uploadFilename: stored.filename,
      uploadPath: stored.path,
      uploadSize: stored.size,
      uploadUploadedAt: stored.uploadedAt,
    })
    .where(eq(appsTable.id, appId));
  return stored;
}

export const as = <T>(userId: string, teamId: string, fn: () => Promise<T>) =>
  runWithIdentity({ userId, teamId }, fn);

// Each export test file's beforeEach: two teams, a compose app with secrets, one database.
export async function resetExportFixture(
  testDb: TestDb,
  testPg: PGlite,
): Promise<void> {
  db = testDb;
  pg = testPg;
  __resetExportTrailForTest();
  await pg.exec(`${TRUNCATE_BACKUPS}
    truncate table activities, git_connections, registries, app_build_method_settings, app_build, apps,
      servers, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: USER_NO_REVEAL,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_env", "configure_apps"],
      },
      { id: USER_B, teamId: TEAM_B, role: "owner" },
      { id: INTRUDER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
  await seedServer(db);
  await seedApp(db, {
    id: "prj_web",
    teamId: TEAM_A,
    compose: "services:\n  web:\n    image: nginx\n",
    source: "compose",
    repo: null,
  });
  await seedApp(db, { id: "prj_other", teamId: TEAM_B });
  await insertEnvVars(db as unknown as Parameters<typeof insertEnvVars>[0], [
    {
      id: "env_plain",
      appId: "prj_web",
      key: "PUBLIC_URL",
      valueEnc: encryptSecret("https://example.com"),
      targets: ["production", "preview"],
      type: "plain",
      databaseId: null,
      databaseUnlinked: false,
      note: null,
      createdByUserId: null,
      updatedByUserId: null,
      createdAt: T0,
      updatedAt: T0,
    },
    {
      id: "env_secret",
      appId: "prj_web",
      key: "API_KEY",
      valueEnc: encryptSecret("s3cr3t"),
      targets: ["production"],
      type: "secret",
      databaseId: null,
      databaseUnlinked: false,
      note: null,
      createdByUserId: null,
      updatedByUserId: null,
      createdAt: T0,
      updatedAt: T0,
    },
  ]);
  await db.insert(appBasicAuthUsers).values({
    id: "bau_1",
    appId: "prj_web",
    username: "alice",
    passwordEnc: encryptSecret("hunter22"),
    createdAt: T0,
    updatedAt: T0,
  });
  await seedDatabase(db, { id: "db_main", name: "main" });
}
