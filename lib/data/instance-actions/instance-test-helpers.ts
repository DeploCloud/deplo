import type { InstanceAction } from "@deplocloud/sdk/manifest";

import { type Clicker, runWithIdentity } from "../../auth/request-context";
import type { TestDb } from "../../db/test-harness";
import {
  extensionInstallations,
  extensionUserGrants,
} from "../../db/schema/control-plane/extensions";
import { INSTANCE_ACTIONS } from "../../extensions/catalog";
import { writeProfileAtBoot } from "../hosting/profile";

export const HOSTING_EXT = "ext_hosting";
export const HOSTING_STAFF = "ext.hosting.staff";
const T0 = "2026-01-01T00:00:00.000Z";

/** Writes the instance's profile as a first boot does: call it before anyone is seeded. */
export async function seedProfile(
  profile: "standard" | "hosting",
): Promise<void> {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await writeProfileAtBoot(profile);
}

/** The profile's extension, signed: `staff` is a function of reach `instance`, `member` one any member may click. */
export async function seedHostingExtension(
  db: TestDb,
  permissions: string[],
  over: Partial<typeof extensionInstallations.$inferInsert> = {},
): Promise<void> {
  await db.insert(extensionInstallations).values({
    id: HOSTING_EXT,
    slug: "hosting",
    version: "1.0.0",
    manifest: {
      slug: "hosting",
      version: "1.0.0",
      profile: "hosting",
      permissions,
      user_permissions: [
        { name: HOSTING_STAFF, label: "Staff", reach: "instance" },
      ],
      actions: { staff: HOSTING_STAFF, member: "view" },
    },
    origin: "profile",
    signedBy: "production",
    installedAt: T0,
    ...over,
  });
}

export const grantInstance = (
  db: TestDb,
  userId: string,
  permission = HOSTING_STAFF,
) =>
  db.insert(extensionUserGrants).values({ userId, permission, grantedAt: T0 });

/** Runs `fn` as the Executor runs `action`: the hosting extension alone, on that action's badge. */
export function withInstanceBadge<T>(
  action: InstanceAction,
  fn: () => T,
  on: { teamId?: string; clicker?: Clicker } = {},
): T {
  const { permission, capability } = INSTANCE_ACTIONS[action];
  return runWithIdentity(
    {
      teamId: on.teamId ?? "",
      extension: {
        slug: "hosting",
        installationId: HOSTING_EXT,
        capability: capability ?? null,
        instancePermission: permission,
        clicker: on.clicker,
        scope: null,
      },
    },
    fn,
  );
}
