import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { backupRuns as backupRunsTable } from "../../db/schema/control-plane/backups";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { connectBackupAgent } from "../../infra/agent-client/preflight";
import type { TransportTarget } from "./transport";
import {
  destinationServerId,
  storeTargetFor,
  type DestinationWithSecrets,
} from "../destinations/credentials";
import { getServerById } from "../servers/roster";
import { formatBytes } from "./format-bytes";
import { userError } from "../../i18n/user-error";

/** What a backup will write: an App's volumes as they are now, or a database's last dump. */
async function expectedBytes(
  target: TransportTarget,
  targetId: string,
): Promise<number> {
  const vols = target.project?.volumeNames.filter(Boolean) ?? [];
  if (vols.length > 0) {
    const conn = await connectBackupAgent(target.serverId);
    try {
      const hello = await conn.hello();
      if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return 0;
      let sum = 0;
      // A volume too slow to measure is a size nobody knows, never a reason to skip the backup.
      const sizes = await conn
        .volumeUsage(vols)
        .catch(() => new Map<string, number>());
      for (const n of sizes.values()) sum += n;
      return sum;
    } finally {
      conn.close();
    }
  }
  if (target.kind !== "database") return 0;
  const [last] = await getDb()
    .select({ size: backupRunsTable.sizeBytes })
    .from(backupRunsTable)
    .where(
      and(
        eq(backupRunsTable.targetId, targetId),
        eq(backupRunsTable.status, "success"),
      ),
    )
    .orderBy(desc(backupRunsTable.startedAt))
    .limit(1);
  return last?.size ?? 0;
}

/**
 * A backup never fills a disk: it starts only when what it will write leaves a tenth of its destination
 * server's disk free. Returns why it does not start, or null. Every server destination is checked first.
 */
export async function roomForBackup(
  creds: DestinationWithSecrets,
  target: TransportTarget,
  targetId: string,
): Promise<string | null> {
  const dest = creds.destination;
  if (dest.kind !== "server") return null;
  const need = await expectedBytes(target, targetId);
  const serverId = destinationServerId(dest, target.serverId);
  const conn = await connectBackupAgent(serverId, { store: true });
  let check: Awaited<ReturnType<typeof conn.storeCheck>>;
  try {
    // Even with no size to weigh: the check is what sets up a folder Deplo has not written to yet.
    check = await conn.storeCheck(storeTargetFor(dest, ""));
  } finally {
    conn.close();
  }
  if (need <= 0 || !check.ok || check.totalBytes <= 0) return null;
  if (check.freeBytes - need >= check.totalBytes / 10) return null;
  const name =
    (await getServerById(serverId))?.name ?? "The destination server";
  return userError("backups.run.noRoom", {
    server: name,
    free: formatBytes(check.freeBytes),
    needed: formatBytes(need),
  }).message;
}
