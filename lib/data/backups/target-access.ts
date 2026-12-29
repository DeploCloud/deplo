import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  reachesWholeTeam,
  requireActiveTeamId,
  requireCapability,
} from "../../membership";
import {
  appCapabilities,
  appCapabilitiesForTeam,
  requireAppCapability,
} from "../node-access";
import { appScopeWhere } from "../app-graph-load";
import type { BackupTargetKind } from "../../types/backup";
import { userError } from "../../i18n/user-error";

export async function filterBackupsToScope<
  T extends { targetKind: BackupTargetKind; appId: string | null },
>(rows: T[]): Promise<T[]> {
  const wholeTeam = await reachesWholeTeam();
  const appIds = [
    ...new Set(rows.map((r) => r.appId).filter((id): id is string => !!id)),
  ];
  if (appIds.length === 0) return wholeTeam ? rows : [];
  const reach = await appCapabilitiesForTeam(
    await requireActiveTeamId(),
    (
      await getDb()
        .select({
          id: appsTable.id,
          folderId: appsTable.folderId,
          projectId: appsTable.projectId,
          environmentId: appsTable.environmentId,
        })
        .from(appsTable)
        .where(and(inArray(appsTable.id, appIds), appScopeWhere()))
    ).map((a) => ({
      id: a.id,
      folderId: a.folderId ?? null,
      projectId: a.projectId ?? null,
      environmentId: a.environmentId ?? null,
    })),
  );
  return rows.filter((r) =>
    r.targetKind === "app" && r.appId
      ? (reach.get(r.appId)?.length ?? 0) > 0
      : wholeTeam,
  );
}

export async function backupTargetInScope(
  kind: BackupTargetKind,
  targetId: string,
): Promise<boolean> {
  if (kind !== "app" || !targetId) return reachesWholeTeam();
  if ((await appCapabilities(targetId)).length > 0) return true;
  // A deleted App's leftover backups answer to the whole team; an App out of sight keeps its own hidden.
  const [app] = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(eq(appsTable.id, targetId))
    .limit(1);
  return !app && (await reachesWholeTeam());
}

export async function requireBackupCapability(
  target: { targetKind: BackupTargetKind; appId: string | null },
  cap:
    "manage_backups" | "restore_backups" | "delete_backups" | "reveal_secrets",
): Promise<void> {
  if (target.targetKind === "app" && target.appId) {
    await requireAppCapability(target.appId, cap, {
      whileStuck: cap === "restore_backups",
    });
    return;
  }
  if (!(await reachesWholeTeam())) throw userError("notFound");
  await requireCapability(cap);
}
