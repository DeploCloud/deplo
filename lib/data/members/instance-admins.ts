import "server-only";

import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { requireActiveTeamId } from "../../membership";

// Who a member without instance admin can ask for a server or an account.
export const instanceAdminNames = cache(async (): Promise<string[]> => {
  await requireActiveTeamId();
  const rows = await getDb()
    .select({ name: users.name, username: users.username })
    .from(users)
    .where(and(eq(users.isInstanceAdmin, true), eq(users.suspended, false)))
    .orderBy(asc(users.createdAt))
    .limit(3);
  return rows.map((r) => r.name.trim() || r.username);
});
