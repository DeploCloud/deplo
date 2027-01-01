import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { backupDestination as destTable } from "../../db/schema/control-plane/backups";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { decryptSecret } from "../../crypto";
import { withServerName } from "./dto";
import { loadDestination } from "./listing";
import type { BackupDestination } from "../../types/backup";
import { translateError, userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { currentLocale } from "../../i18n/request-locale";

export async function revealRecoveryKey(id: string): Promise<{
  name: string;
  recipient: string;
  identity: string;
  where: string;
}> {
  const { teamId } = await requireCapability("manage_backup_destinations");
  // The key opens every app archive here, and those carry the apps' variables decrypted.
  await requireCapability("reveal_secrets");
  const d = await loadDestination(id, teamId);
  if (!d) throw userError("notFound");
  if (!d.ageIdentityEnc || !d.ageRecipient)
    throw userError("backups.destination.notEncrypted");
  const actor = await actorName();
  const identity = decryptSecret(d.ageIdentityEnc);
  if (!identity) throw userError("backups.destination.keyUnreadable");
  await getDb()
    .update(destTable)
    .set({ recoveryKeySavedAt: nowIso() })
    .where(and(eq(destTable.id, id), eq(destTable.teamId, teamId)));
  await recordActivity(
    "s3",
    activityText("destinations.recoveryKey", { name: d.name }),
    actor,
    null,
    teamId,
  );
  return {
    name: d.name,
    recipient: d.ageRecipient ?? "",
    identity,
    where: await artifactLocation(d),
  };
}

async function artifactLocation(d: BackupDestination): Promise<string> {
  const locale = currentLocale();
  if (d.kind === "s3")
    return translateError(locale, "backups.recoveryKey.bucket", {
      bucket: d.bucket ?? "",
      endpoint: d.endpoint ?? "",
    });
  const { serverName } = await withServerName(d);
  const at = { gone: serverName ? "no" : "yes", server: serverName ?? "" };
  const folder = d.resolvedPath ?? d.path;
  return folder
    ? translateError(locale, "backups.recoveryKey.folder", { ...at, folder })
    : translateError(locale, "backups.recoveryKey.managedFolder", at);
}
