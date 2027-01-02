import type { InstanceAction } from "@deplocloud/sdk/manifest";

import { type Clicker, runWithIdentity } from "../../auth/request-context";
import type { TestDb } from "../../db/test-harness";
import {
  extensionInstallations,
  extensionUserGrants,
} from "../../db/schema/control-plane/extensions";
import { INSTANCE_ACTIONS } from "../../extensions/catalog";
import { writeProfileAtBoot } from "../origin/profile";

export const ORIGIN_EXT = "ext_origin";
export const ORIGIN_STAFF = "ext.origin.staff";
const T0 = "2026-01-01T00:00:00.000Z";

/** Writes the instance's profile as a first boot does: call it before anyone is seeded. */
export async function seedProfile(
  profile: "standard" | "origin",
): Promise<void> {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await writeProfileAtBoot(profile);
}

/** The profile's extension, signed: `staff` is a function of reach `instance`, `member` one any member may click. */
export async function seedOriginExtension(
  db: TestDb,
  permissions: string[],
  over: Partial<typeof extensionInstallations.$inferInsert> = {},
): Promise<void> {
  await db.insert(extensionInstallations).values({
    id: ORIGIN_EXT,
    slug: "origin",
    version: "1.0.0",
    manifest: {
      slug: "origin",
      version: "1.0.0",
      profile: "origin",
      permissions,
      user_permissions: [
        { name: ORIGIN_STAFF, label: "Staff", reach: "instance" },
      ],
      actions: { staff: ORIGIN_STAFF, member: "view" },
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
  permission = ORIGIN_STAFF,
) =>
  db.insert(extensionUserGrants).values({ userId, permission, grantedAt: T0 });

/** Runs `fn` as the Executor runs `action`: the Origin extension alone, on that action's badge. */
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
        slug: "origin",
        installationId: ORIGIN_EXT,
        capability: capability ?? null,
        instancePermission: permission,
        clicker: on.clicker,
        scope: null,
      },
    },
    fn,
  );
}
