import "server-only";

import { and, asc, eq, isNotNull, isNull, lt, ne, type SQL } from "drizzle-orm";

import { decryptSecretOrThrow, encryptSecret } from "../../crypto";
import { getDb } from "../../db/client";
import {
  appStoreUpdateChanges,
  appStoreUpdates,
} from "../../db/schema/control-plane/app-store";
import { userError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import { AGENT_NO_VOLUME_FILE } from "../backups/execute-backup";
import {
  resolveTarget,
  type ResolvedTarget,
} from "../backups/target-descriptor";
import { roomForBackup } from "../backups/room";
import {
  backupToDestination,
  deleteFromDestination,
  restoreFromDestination,
} from "../backups/transport";
import { generateAgeKeypair } from "../destinations/create";
import type { DestinationWithSecrets } from "../destinations/credentials";
import { withKeyedLocks } from "../keyed-mutex";
import type { Hold } from "./hold";
import { hasCopy, type StoreUpdateRow } from "./read";

/** The managed store of one server, sealed with a key made for one update. */
function storeOn(
  serverId: string,
  teamId: string,
  key: { identity: string; recipient: string | null },
): DestinationWithSecrets {
  return {
    accessKey: "",
    secretKey: "",
    ageIdentity: key.identity,
    destination: {
      id: "",
      teamId,
      name: "",
      kind: "server",
      provider: null,
      s3ExtraArgs: null,
      endpoint: null,
      region: null,
      bucket: null,
      accessKeyEnc: null,
      secretKeyEnc: null,
      allowPrivateEndpoint: false,
      serverId,
      path: null,
      ageRecipient: key.recipient,
      ageIdentityEnc: null,
      recoveryKeySavedAt: null,
      status: "unverified",
      createdAt: nowIso(),
      lastTestAt: null,
      lastTestError: null,
      lastTestServerId: null,
      lastTestMs: null,
      lastFreeBytes: null,
      lastTotalBytes: null,
      resolvedPath: null,
    },
  };
}

export interface CopyPlan {
  target: ResolvedTarget;
  store: DestinationWithSecrets;
}

/** Checks there is room and says where the copy will go, before the App is touched. */
export async function planCopy(hold: Hold): Promise<CopyPlan> {
  const { appId, teamId } = hold.update;
  const target = await resolveTarget(teamId, "app", null, appId);
  const key = await generateAgeKeypair();
  const store = storeOn(target.serverId, teamId, key);
  const why = await roomForBackup(store, target, appId);
  if (why) throw new Error(why);
  // The volumes as they are called now: after a failed update the server's own stack may name others.
  const volumes = (target.project?.volumeNames ?? []).map((name) => ({
    updateId: hold.update.id,
    kind: "volume",
    name,
  }));
  await hold.save(
    {
      serverId: target.serverId,
      objectKey: `store-updates/${appId}/${hold.update.id}`,
      identityEnc: encryptSecret(key.identity),
    },
    async (tx) => {
      if (volumes.length > 0)
        await tx
          .insert(appStoreUpdateChanges)
          .values(volumes)
          .onConflictDoNothing();
    },
  );
  return { target, store };
}

/** Copies a stopped App: its volumes, its files and the stack it runs. */
export async function makeCopy(hold: Hold, plan: CopyPlan): Promise<void> {
  const key = hold.update.objectKey!;
  const copy = (volumeNames?: string[]) =>
    backupToDestination(
      plan.store,
      volumeNames
        ? { ...plan.target, project: { ...plan.target.project!, volumeNames } }
        : plan.target,
      key,
    );
  let done = await copy();
  // Volumes without a single file: its files and stack are still what a way back needs.
  if (!done.ok && done.error === AGENT_NO_VOLUME_FILE) done = await copy([]);
  if (!done.ok || !done.sha256)
    throw userError("apps.store.copyFailed", {
      error: done.error || "the server did not say what it wrote",
    });
  await hold.save({ sha256: done.sha256, sizeBytes: done.sizeBytes });
}

/** Puts the copied data and stack back on the App's server; the copy itself stays. */
export async function restoreCopy(hold: Hold): Promise<void> {
  const u = hold.update;
  if (!hasCopy(u)) throw userError("apps.store.nothingToGoBack");
  const store = storeOn(u.serverId!, u.teamId, {
    identity: decryptSecretOrThrow(u.identityEnc!, "This copy's key"),
    recipient: null,
  });
  const volumes = await getDb()
    .select({ name: appStoreUpdateChanges.name })
    .from(appStoreUpdateChanges)
    .where(
      and(
        eq(appStoreUpdateChanges.updateId, u.id),
        eq(appStoreUpdateChanges.kind, "volume"),
      ),
    );
  await withKeyedLocks(
    [`restore:${u.appId}`, `app-lifecycle:${u.appId}`],
    async () => {
      const target = await resolveTarget(u.teamId, "app", null, u.appId);
      const project = {
        ...target.project!,
        volumeNames: [
          ...new Set([
            ...target.project!.volumeNames,
            ...volumes.map((v) => v.name),
          ]),
        ],
      };
      hold.check();
      const done = await restoreFromDestination(
        store,
        { ...target, project },
        u.objectKey!,
        u.sha256!,
      );
      if (!done.ok)
        throw new Error(done.error || "the server reported a failed restore");
    },
  );
}

const holdsCopy = and(
  isNotNull(appStoreUpdates.objectKey),
  isNull(appStoreUpdates.archiveDeletedAt),
);

type Copy = Pick<StoreUpdateRow, "id" | "teamId" | "serverId" | "objectKey">;

async function deleteArchive(u: Copy): Promise<boolean> {
  if (!u.serverId || !u.objectKey) return true;
  const { ok, error } = await deleteFromDestination(
    storeOn(u.serverId, u.teamId, { identity: "", recipient: null }),
    u.serverId,
    u.objectKey,
  ).catch((e) => ({ ok: false, error: String(e) }));
  if (!ok)
    console.warn(`[deplo] the copy of ${u.id} was not deleted: ${error}`);
  return ok;
}

const markDeleted = (archiveDeletedAt: string | null, where?: SQL) =>
  getDb()
    .update(appStoreUpdates)
    .set({ archiveDeletedAt })
    .where(where)
    .returning({ id: appStoreUpdates.id });

/** Deletes an update's copy; false when its server did not, so that it is asked again. */
export async function deleteCopy(u: Copy): Promise<boolean> {
  if (!(await deleteArchive(u))) return false;
  await markDeleted(nowIso(), eq(appStoreUpdates.id, u.id));
  return true;
}

// No update runs on it, and its data is not still to be put back.
const isSpare = and(
  ne(appStoreUpdates.status, "running"),
  isNull(appStoreUpdates.phase),
);

/** Deletes a copy nobody needs any more: marked first, so that a Go back never starts on one being deleted. */
async function deleteSpareCopy(u: Copy): Promise<void> {
  const at = nowIso();
  const mine = eq(appStoreUpdates.id, u.id);
  if ((await markDeleted(at, and(mine, isSpare, holdsCopy))).length === 0)
    return;
  if (!(await deleteArchive(u)))
    await markDeleted(
      null,
      and(mine, eq(appStoreUpdates.archiveDeletedAt, at)),
    );
}

/** Every copy an App still has: with its row gone, nothing would name them. Throws when a server kept one. */
export async function deleteStoreCopies(appId: string): Promise<void> {
  const kept = await getDb()
    .select()
    .from(appStoreUpdates)
    .where(and(eq(appStoreUpdates.appId, appId), holdsCopy));
  const gone = await Promise.all(kept.map((u) => deleteCopy(u)));
  if (gone.includes(false)) throw new Error("its server did not answer");
}

/** The copies of before the last update: only that one can be taken back. One a server keeps goes after its 7 days. */
export async function deleteOlderCopies(last: StoreUpdateRow): Promise<void> {
  const older = await getDb()
    .select()
    .from(appStoreUpdates)
    .where(
      and(
        eq(appStoreUpdates.appId, last.appId),
        ne(appStoreUpdates.id, last.id),
        isSpare,
        holdsCopy,
      ),
    );
  for (const u of older) await deleteSpareCopy(u);
}

const KEPT_MS = 7 * 24 * 60 * 60_000;

/** Deletes the copies older than 7 days; one whose data is still to be put back stays. */
export async function sweepStoreCopies(now: Date = new Date()): Promise<void> {
  const old = await getDb()
    .select()
    .from(appStoreUpdates)
    .where(
      and(
        holdsCopy,
        isSpare,
        lt(
          appStoreUpdates.finishedAt,
          new Date(now.getTime() - KEPT_MS).toISOString(),
        ),
      ),
    )
    .orderBy(asc(appStoreUpdates.finishedAt))
    .limit(50);
  for (const u of old) await deleteSpareCopy(u);
}
