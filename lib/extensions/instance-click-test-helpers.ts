import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach } from "node:test";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import {
  grantInstance,
  HOSTING_EXT,
  seedHostingExtension,
  seedProfile,
} from "../data/instance-actions/instance-test-helpers";
import { __resetTestDb, __setTestDb } from "../db/client";
import { extensionDecisions } from "../db/schema/control-plane/extensions";
import { users } from "../db/schema/control-plane/identity";
import { makeTestDb, type TestDb, truncateAll } from "../db/test-harness";
import { setStoredPublicBaseUrl } from "../public-url";
import { stopHost } from "./host/process";
import { ExtensionForbidden } from "./judge/refusal";
import { openRun } from "./judge/run";

export const STAFF = "user_staff";
export const PLAIN = "user_plain";
export const HOME = "team_home";
export const NOT_SIGNED = "the installation is not the profile's, signed";
export const NO_GRANT = "the person lacks the function's permission";
export const NO_2FA = "the person has no second factor";

export const PERMISSIONS = [
  "teams.suspend",
  "teams.provision",
  "ip.history",
  "apps.provision_template",
  "apps.suspend",
  "apps.deploy",
  "apps.read",
  "ip.assign",
  "servers.manage",
];

export let db: TestDb;
export let pg: PGlite;

// STAFF works for the provider and sits in a team of their own: never in a customer's.
export async function seed(
  profile: "standard" | "hosting" = "hosting",
  over: Parameters<typeof seedHostingExtension>[2] = {},
): Promise<void> {
  await truncateAll(pg);
  await seedProfile(profile);
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
      { id: HOME, slug: "home" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: HOME, role: "viewer" },
      { id: PLAIN, teamId: TEAM_A, role: "viewer" },
    ],
  });
  await db.update(users).set({ name: "Anna" }).where(eq(users.id, STAFF));
  await twoFactor(STAFF, true);
  await grantInstance(db, STAFF);
  await seedHostingExtension(db, PERMISSIONS, over);
}

export const twoFactor = (id: string, on: boolean) =>
  db.update(users).set({ twoFactorEnabled: on }).where(eq(users.id, id));
export const click = (
  userId = STAFF,
  { fn = "staff", teamId = TEAM_A, installationId = HOSTING_EXT } = {},
) => openRun({ installationId, trigger: "ui", teamId, mainAction: fn, userId });
export const suspend = {
  action: "teams.suspend",
  teamId: TEAM_B,
  target: TEAM_B,
};
export const forbidden = (e: unknown) => e instanceof ExtensionForbidden;
export const reasons = async () =>
  (
    await db
      .select({ reason: extensionDecisions.reason })
      .from(extensionDecisions)
      .orderBy(extensionDecisions.seq)
  ).map((r) => r.reason);
export const lastReason = async () => (await reasons()).at(-1);

export function setUpInstanceExtension(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-instance-"));
    setStoredPublicBaseUrl("https://deplo.example.com");
  });

  after(async () => {
    stopHost();
    setStoredPublicBaseUrl(null);
    __resetTestDb();
    await pg.close();
  });

  beforeEach(() => seed());
}
