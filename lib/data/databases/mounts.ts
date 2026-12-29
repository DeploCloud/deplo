import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databaseMounts as databaseMountsTable } from "../../db/schema/control-plane/databases";
import { actorName } from "../../auth/current-user";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { connectAgent } from "../../infra/agent-client/connect";
import { DB_DATA_DIRS } from "../../deploy/database-compose";
import { withKeyedLock } from "../keyed-mutex";
import { publishDatabaseChanged } from "../../graphql/pubsub";
import { releasesWaitingOn } from "../ip-pool/binding";
import { requireDatabase } from "./rows";
import {
  databasePassword,
  databaseRendered,
  renderDatabaseStack,
  rerouteRequest,
} from "./stack";
import type { DatabaseMount, DatabaseType } from "../../types/database";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { translateError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

const MAX_MOUNT_BYTES = 1024 * 1024;

export function validateDatabaseMounts(
  type: DatabaseType,
  raw: DatabaseMount[],
): DatabaseMount[] {
  const dataDir = DB_DATA_DIRS[type].replace(/\/+$/, "");
  const seenFile = new Set<string>();
  const seenMount = new Set<string>();
  const out: DatabaseMount[] = [];
  for (const m of raw) {
    const filePath = (m.filePath ?? "")
      .trim()
      .replace(/^\.\/+/, "")
      .replace(/\/+$/, "");
    if (!filePath || filePath.startsWith("/"))
      throw userError("databases.files.relative", { path: String(m.filePath) });
    // Compose reads `$` as a variable, and `${X-..}` would climb out of the files folder.
    if (/[\s:$]/.test(filePath))
      throw userError("databases.files.chars", { path: String(m.filePath) });
    if (filePath.split("/").includes(".."))
      throw userError("databases.files.dotDot", { path: String(m.filePath) });

    const mountPath = (m.mountPath ?? "").trim().replace(/\/+$/, "");
    if (!/^\/[^\s:$]*$/.test(mountPath) || mountPath.length < 2)
      throw userError("databases.files.mountInvalid", {
        path: String(m.mountPath),
      });
    if (mountPath.split("/").includes(".."))
      throw userError("databases.files.mountDotDot", {
        path: String(m.mountPath),
      });
    if (mountPath === dataDir || mountPath.startsWith(dataDir + "/"))
      throw userError("databases.files.insideData", {
        path: mountPath,
        dataDir,
      });

    const content = m.content ?? "";
    if (Buffer.byteLength(content, "utf8") > MAX_MOUNT_BYTES)
      throw userError("databases.files.tooLarge", { path: filePath });

    if (seenFile.has(filePath))
      throw userError("databases.files.duplicateName", { path: filePath });
    if (seenMount.has(mountPath))
      throw userError("databases.files.duplicateMount", { path: mountPath });
    seenFile.add(filePath);
    seenMount.add(mountPath);
    out.push({ filePath, content, mountPath });
  }
  return out;
}

export async function setDatabaseMounts(
  id: string,
  mounts: DatabaseMount[],
): Promise<void> {
  const { teamId } = await requireCapability("configure_databases");
  await assertNotPausedForMove("database", id);
  const actor = await actorName();
  let name = "";
  await withKeyedLock(id, async () => {
    const cur = await requireDatabase(id, teamId);
    name = cur.name;
    const validated = validateDatabaseMounts(cur.type, mounts);

    await getDb().transaction(async (tx) => {
      await tx
        .delete(databaseMountsTable)
        .where(eq(databaseMountsTable.databaseId, id));
      if (validated.length > 0) {
        await tx.insert(databaseMountsTable).values(
          validated.map((m, position) => ({
            databaseId: id,
            position,
            filePath: m.filePath,
            content: m.content,
            mountPath: m.mountPath,
          })),
        );
      }
    });
    publishDatabaseChanged(id);

    // Start writes them: applying now would turn a stopped database on.
    if (cur.status === "provisioning" || cur.status === "stopped") return;
    const password = databasePassword(cur);
    const next = { ...cur, mounts: validated };
    const waiting = await releasesWaitingOn("database", id, next.serverId);
    const conn = await connectAgent(cur.serverId);
    try {
      const res = await conn.reroute(
        rerouteRequest(next, await renderDatabaseStack(next, password)),
      );
      if (!res.ok)
        throw userError("databases.files.notApplied", {
          error:
            res.error ||
            ((locale) =>
              translateError(locale, "databases.files.agentRefused")),
        });
    } finally {
      conn.close();
    }
    await databaseRendered(next, waiting);
  });
  await recordActivity(
    "database",
    activityText("databases.configFiles", { database: name }),
    actor,
    null,
    teamId,
    null,
    id,
  );
}
