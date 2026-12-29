import { before, after, beforeEach } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { and, asc, desc, eq, like } from "drizzle-orm";
import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../../db/client";
import { membershipCapabilities } from "../../db/schema/control-plane/access-control";
import {
  extensionDecisions,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { packDepx } from "../../extensions/depx-test-helpers";
import { judgeClick } from "../../extensions/judge";
import { openRun } from "../../extensions/judge/run";
import { nowIso } from "../../ids";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { ensureTeamRoles } from "./builtin-roles";

export const MEMBER = "user_member";
export const VIEWER = "user_viewer";
export const DEV = "user_dev";

export const INSPECT = "ext.dbg.inspect_app";
export const REPORT = "ext.dbg.read_report";
export const RUN = "ext.dbg.run_suite";

export const DBG_PERMISSIONS = [
  {
    name: INSPECT,
    label: "Inspect one app",
    reach: "resource",
    defaults: { owner: true, member: true, viewer: true },
  },
  {
    name: REPORT,
    label: "Read the report",
    reach: "team",
    defaults: { owner: true, member: true, viewer: false },
  },
  {
    name: RUN,
    label: "Run the suite",
    reach: "instance",
    defaults: { owner: true, member: false, viewer: false },
  },
] as const;

export const dbg = (over: Record<string, unknown> = {}) =>
  packDepx({
    slug: "dbg",
    name: "Dbg",
    permissions: [],
    user_permissions: DBG_PERMISSIONS.map((u) => ({ ...u })),
    actions: {
      "dbg.inspect": INSPECT,
      "dbg.report": REPORT,
      "dbg.run": RUN,
      "dbg.ping": "view",
    },
    ...over,
  });

export let db: TestDb;
export let pg: PGlite;

export const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

/** Clicks a function as a person of team A: null when filter 3 lets it through, else its reason. */
export async function click(
  userId: string,
  fn: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.slug, "dbg"))
    .orderBy(desc(extensionInstallations.installedAt));
  const run = await openRun({
    installationId: row.id,
    trigger: "ui",
    teamId: TEAM_A,
    mainAction: fn,
    userId,
  });
  await judgeClick(run).catch(() => {});
  const [d] = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id));
  return d.reason;
}

/** The function permissions written on a member's own row: what every check reads. */
export async function held(userId: string): Promise<string[]> {
  const rows = await db
    .select({ name: membershipCapabilities.capability })
    .from(membershipCapabilities)
    .where(
      and(
        eq(membershipCapabilities.membershipId, `mem_${userId}`),
        like(membershipCapabilities.capability, "ext.%"),
      ),
    )
    .orderBy(asc(membershipCapabilities.capability));
  return rows.map((r) => r.name);
}

/** Registers the database, the fakes and what each test starts from. */
export function extensionGrantsFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
  });

  after(async () => {
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-grants-"));
    await truncateAll(pg);
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner" },
        { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
        { id: VIEWER, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
        { id: DEV, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
        { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      ],
    });
    await db.insert(instanceSettings).values({
      id: "default",
      extensionsEnabled: true,
      canaryReleases: true,
      devMode: true,
      updatedAt: nowIso(),
    });
    // Team A has opened its roles once; team B never has, so its built-in roles do not exist yet.
    await ensureTeamRoles(getDb(), TEAM_A);
  });
}
