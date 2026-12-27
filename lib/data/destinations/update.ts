import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { backupDestination as destTable } from "../../db/schema/control-plane/backups";
import { actorName } from "../../auth/current-user";
import { encryptSecret } from "../../crypto";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { assembleDestination } from "../backup-rows";
import { withServerName, type DestinationDTO } from "./dto";
import { loadDestination } from "./listing";
import { testDestination } from "./probe";

export interface UpdateDestinationInput {
  name?: string | null;
  accessKey?: string | null;
  secretKey?: string | null;
}

/** The address, the bucket and the encryption key never change: the backups already there need them. */
export async function updateDestination(
  id: string,
  input: UpdateDestinationInput,
): Promise<DestinationDTO> {
  const { teamId } = await requireCapability("manage_backup_destinations");
  const actor = await actorName();
  const current = await loadDestination(id, teamId);
  if (!current) throw userError("notFound");
  const name = input.name == null ? current.name : input.name.trim();
  if (!name) throw userError("backups.nameRequired");

  const { accessKey, secretKey } = input;
  const rekeyed = current.kind === "s3" && Boolean(accessKey || secretKey);
  if (rekeyed && !(accessKey && secretKey))
    throw userError("backups.destination.keysRequired");

  const [row] = await getDb()
    .update(destTable)
    .set({
      name,
      ...(rekeyed && {
        accessKeyEnc: encryptSecret(accessKey!),
        secretKeyEnc: encryptSecret(secretKey!),
      }),
    })
    .where(and(eq(destTable.id, id), eq(destTable.teamId, teamId)))
    .returning();
  if (!row) throw userError("notFound");
  await recordActivity(
    "s3",
    activityText(rekeyed ? "destinations.rekeyed" : "destinations.updated", {
      name,
    }),
    actor,
    null,
    teamId,
  );
  if (rekeyed) return (await testDestination(id)).destination;
  return withServerName(assembleDestination(row));
}
