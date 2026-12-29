import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import type { Capability } from "../../types/identity";

export let db: TestDb;
let pg: PGlite;

export const T0 = "2026-01-01T00:00:00.000Z";
export const APP = "prj_app";

export const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);
export const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
  asUser(USER_1, fn);

export async function joinTeam(
  userId: string,
  teamId: string,
  capabilities: Capability[],
): Promise<void> {
  const id = `mem_${userId}_${teamId}`;
  await db
    .insert(membershipsTable)
    .values({ id, userId, teamId, role: "member", createdAt: T0 });
  if (capabilities.length > 0)
    await db
      .insert(membershipCapabilitiesTable)
      .values(
        capabilities.map((capability) => ({ membershipId: id, capability })),
      );
}

export const appRow = async () =>
  (
    await db
      .select({
        teamId: appsTable.teamId,
        folderId: appsTable.folderId,
        autoDeploy: appsTable.autoDeploy,
        repoInstallationId: appsTable.repoInstallationId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, APP))
      .limit(1)
  )[0];

/** Registers the database, the fakes and what each test starts from. */
export function teamTransferFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
  });

  after(async () => {
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table workload_transfers, activities, backup_runs, backups, backup_destination restart identity cascade;
    truncate table github_installation, github_apps restart identity cascade;
    truncate table registration_links, membership_capabilities, memberships, users, teams restart identity cascade;`);
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner" },
        {
          id: "user_2",
          teamId: TEAM_A,
          capabilities: ["view", "move_apps", "create_apps"],
        },
      ],
    });
    await seedServer(db);
    await seedApp(db, { id: APP, teamId: TEAM_A });
  });
}
