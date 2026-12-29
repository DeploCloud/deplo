import "server-only";

import { and, eq, like } from "drizzle-orm";
import { heldWithinBounds } from "../data/team-lifecycle/bounds";
import { type DbTx, getDb } from "../db/client";
import {
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
} from "../db/schema/control-plane/access-control";
import { extensionUserGrants } from "../db/schema/control-plane/extensions";

/** The function permissions (ext.*) the member holds: their effective set, as a role edit or their own set wrote it. */
export async function memberExtensionGrants(
  userId: string,
  teamId: string,
  db: ReturnType<typeof getDb> | DbTx = getDb(),
): Promise<string[]> {
  const rows = await db
    .select({ name: membershipCapabilitiesTable.capability })
    .from(membershipsTable)
    .innerJoin(
      membershipCapabilitiesTable,
      eq(membershipCapabilitiesTable.membershipId, membershipsTable.id),
    )
    .where(
      and(
        eq(membershipsTable.userId, userId),
        eq(membershipsTable.teamId, teamId),
        like(membershipCapabilitiesTable.capability, "ext.%"),
        heldWithinBounds(
          membershipsTable.teamId,
          membershipCapabilitiesTable.capability,
        ),
      ),
    );
  return rows.map((r) => r.name);
}

/** The instance-reach function permissions given to this person, for every team. */
export async function userInstanceGrants(
  userId: string,
  tx?: DbTx,
): Promise<string[]> {
  const rows = await (tx ?? getDb())
    .select({ name: extensionUserGrants.permission })
    .from(extensionUserGrants)
    .where(eq(extensionUserGrants.userId, userId));
  return rows.map((r) => r.name);
}
