import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../db/client";
import { users } from "../db/schema/control-plane/identity";
import { isHostingProfile } from "../data/hosting/profile";
import { storedInstanceAdmin, userInstanceGrants } from "../membership";

/** An instance admin, or anyone holding an extension permission of reach `instance`. */
export async function isStaffUser(userId: string): Promise<boolean> {
  return (
    (await storedInstanceAdmin(userId)) ||
    (await userInstanceGrants(userId)).length > 0
  );
}

/** A hosting Deplo's staff must have two-factor on; a passkey does not stand in for it. */
export async function staffNeedsTwoFactor(userId: string): Promise<boolean> {
  if (!(await isHostingProfile()) || !(await isStaffUser(userId))) return false;
  const [me] = await getDb()
    .select({ enabled: users.twoFactorEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return !me?.enabled;
}
