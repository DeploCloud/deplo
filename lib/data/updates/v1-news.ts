import "server-only";

import { and, eq } from "drizzle-orm";

import { assertUser } from "../../auth/current-user";
import { requirePersonalSession } from "../../auth/request-context";
import { whiteLabeled } from "../../branding/current";
import { getDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { DEPLO_VERSION } from "../../version";
import { isHostingProfile } from "../hosting/profile";

/** Whether this instance says that 1.0 is out: only on 1.0.0 itself, never where Deplo is not named. */
export async function announcesV1(
  version: string = DEPLO_VERSION,
): Promise<boolean> {
  return version === "1.0.0" && !whiteLabeled() && !(await isHostingProfile());
}

/** Whether this person still has to see the 1.0 modal. */
export async function showV1News(
  version: string = DEPLO_VERSION,
): Promise<boolean> {
  if (!(await announcesV1(version))) return false;
  const user = await assertUser();
  const [row] = await getDb()
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, user.id), eq(users.v1Seen, false)))
    .limit(1);
  return !!row;
}

export async function markV1NewsSeen(): Promise<void> {
  requirePersonalSession("your account settings");
  const user = await assertUser();
  await getDb()
    .update(users)
    .set({ v1Seen: true })
    .where(eq(users.id, user.id));
}
