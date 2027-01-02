import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type DbTx } from "../db/client";
import { users } from "../db/schema/control-plane/identity";
import { isOriginProfile } from "../data/origin/profile";
import { userInstanceGrants } from "../membership";
import { meetsTwoFactorMandate } from "../passkey-policy";
import { signedInUserId } from "./current-user";

// The column itself: storedInstanceAdmin already drops an admin this module refuses.
async function adminRow(userId: string, tx?: DbTx) {
  const [row] = await (tx ?? getDb())
    .select({
      admin: users.isInstanceAdmin,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row;
}

/** An instance admin, or anyone holding an extension permission of reach `instance`. */
export async function isStaffUser(userId: string, tx?: DbTx): Promise<boolean> {
  return (
    Boolean((await adminRow(userId, tx))?.admin) ||
    (await userInstanceGrants(userId, tx)).length > 0
  );
}

/** The staff of a Deplo with Origin need a second factor, by the team mandate's rule: the sign-in method counts only for whoever is asking. */
export async function staffNeedsTwoFactor(userId: string): Promise<boolean> {
  if (!(await isOriginProfile()) || !(await isStaffUser(userId))) return false;
  return !(await meetsTwoFactorMandate(
    userId,
    (await signedInUserId()) === userId,
  ));
}

/** An instance admin who counts as none until they add a second factor. */
export async function adminAwaitingTwoFactor(userId: string): Promise<boolean> {
  // Asked on every page render: a standard Deplo must not pay a query for it.
  if (!(await isOriginProfile())) return false;
  const row = await adminRow(userId);
  if (!row?.admin || row.mustChangePassword) return false;
  return staffNeedsTwoFactor(userId);
}
