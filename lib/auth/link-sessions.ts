import "server-only";

import { and, eq } from "drizzle-orm";

import type { DbTx, DrizzleClient } from "../db/client";
import { session } from "../db/schema/auth";

/** `session.auth_method` of a session a login link opened, with nothing else proven. */
export const LINK_SESSION = "link";

/** For whoever just made this person staff: nobody holds a staff session without having proven who they are. */
export async function revokeLinkSessions(
  db: DrizzleClient | DbTx,
  userId: string,
): Promise<void> {
  await db
    .delete(session)
    .where(
      and(eq(session.userId, userId), eq(session.authMethod, LINK_SESSION)),
    );
}
