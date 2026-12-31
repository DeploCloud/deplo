import "server-only";

import { and, eq } from "drizzle-orm";

import { assertUser } from "../../auth/current-user";
import { requirePersonalSession } from "../../auth/request-context";
import { whiteLabeled } from "../../branding/current";
import { getDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { DEPLO_DEV_BUILD, DEPLO_VERSION } from "../../version";
import { isHostingProfile } from "../hosting/profile";

/** Whether this person still has to see that 1.0 is out: never on a released candidate, nor where Deplo is not named. */
export async function showV1News(
  version: string = DEPLO_VERSION,
  devBuild: boolean = DEPLO_DEV_BUILD,
): Promise<boolean> {
  // A developer-mode build still carries the candidate's number: it previews the news.
  const announced = devBuild ? /^1\.0\.\d+(-|$)/ : /^1\.0\.\d+$/;
  if (!announced.test(version) || whiteLabeled()) return false;
  if (await isHostingProfile()) return false;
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
