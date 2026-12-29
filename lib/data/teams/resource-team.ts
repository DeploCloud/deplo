import "server-only";

import { eq } from "drizzle-orm";

import { currentSessionId, getCurrentUser } from "../../auth/current-user";
import { currentIdentity, runWithIdentity } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { backupRuns } from "../../db/schema/control-plane/backups";
import { databases } from "../../db/schema/control-plane/databases";
import { getActiveTeamId, teamsForUser } from "../../membership";

const TABLES = { app: apps, database: databases, backupRun: backupRuns };

// Runs `fn` in the team that owns the resource: a second tab may be open on another team.
// For someone outside that team nothing changes, so an id they cannot see stays unknown.
export async function inTeamOf<T>(
  kind: keyof typeof TABLES,
  id: string,
  fn: () => Promise<T>,
): Promise<T> {
  const user = await getCurrentUser();
  const table = TABLES[kind];
  const [row] = await getDb()
    .select({ teamId: table.teamId })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  if (
    !user ||
    !row ||
    row.teamId === (await getActiveTeamId()) ||
    !(await teamsForUser(user.id)).some((t) => t.id === row.teamId)
  )
    return fn();
  return runWithIdentity(
    {
      ...currentIdentity(),
      userId: user.id,
      teamId: row.teamId,
      sessionId: (await currentSessionId()) ?? undefined,
    },
    fn,
  );
}
