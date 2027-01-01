import "server-only";

import { actorName } from "../../auth/current-user";
import { requireMembership } from "../../membership";
import { recordActivity } from "../activity";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { setAppStatus } from "../apps/lifecycle";
import { mapBackupUnsupported } from "../../infra/agent-client/errors";
import { openUploadRestore } from "./transport";
import { SNIFF_HEAD_BYTES, sniffArtifact } from "../../backups/artifact-sniff";
import { assertNotPausedForMove } from "../deplo-move/source-guard";
import { hasPendingLock, holdKeyedLock } from "../keyed-mutex";
import {
  assertNoBackupStarting,
  assertNotAlreadyBackingUp,
} from "./execute-backup";
import { requireBackupCapability } from "./target-access";
import { assertNotStoreUpdating } from "../app-store/guard";
import { beforeRestore } from "../app-store/restore";
import { assertTeamWritable } from "../team-lifecycle/bounds";
import { settleRestored, stopRestored } from "./restore";
import {
  resolveTarget,
  type ResolvedTarget,
  labeledTarget,
} from "./target-descriptor";
import type { RestoreEvent } from "../../agent/gen/index.deplo.agent.v1";
import type { BackupTargetKind } from "../../types/backup";
import { userError, type UserError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

const uploadRestoresInFlight = new Set<string>();

export async function prepareUploadRestore(input: {
  kind: BackupTargetKind;
  targetId: string;
  recoveryKey: string;
  body: ReadableStream<Uint8Array>;
}): Promise<{
  events: AsyncGenerator<RestoreEvent, void, unknown>;
  abandon: () => Promise<void>;
}> {
  const { membership } = await requireMembership();
  const teamId = membership.teamId;
  const actor = await actorName();
  const appId = input.kind === "app" ? input.targetId : null;
  const databaseId = input.kind === "database" ? input.targetId : null;

  await requireBackupCapability(
    { targetKind: input.kind, appId },
    "restore_backups",
  );
  await assertTeamWritable(teamId, appId);

  const lockKey = `${teamId} ${input.targetId}`;
  if (uploadRestoresInFlight.has(lockKey))
    throw userError("backups.restore.running", { kind: input.kind });
  await assertNotPausedForMove(input.kind, input.targetId);
  // The lock every deploy, move and delete of it waits on; refused rather than awaited, as the upload is waiting.
  const lifecycleKey = appId ? `app-lifecycle:${appId}` : input.targetId;
  if (hasPendingLock(lifecycleKey))
    throw userError("backups.restore.busy", { kind: input.kind });
  await assertNotAlreadyBackingUp(teamId, input.targetId);
  uploadRestoresInFlight.add(lockKey);
  // Held so a backup of the same target refuses to start until it is done. Before the other, as in restoreBackup.
  const releaseRestore = await holdKeyedLock(`restore:${input.targetId}`);
  const releaseLifecycle = await holdKeyedLock(lifecycleKey);
  const release = () => {
    releaseLifecycle();
    releaseRestore();
  };

  let opened: Awaited<ReturnType<typeof openUploadRestore>> | null = null;
  let target: ResolvedTarget;
  let received = false;
  let restored = async () => {};
  try {
    await assertNoBackupStarting(teamId, input.targetId);
    const reader = input.body.getReader();
    const head = await readUploadHead(reader);
    const { encrypted } = await sniffArtifact(head, {
      kind: input.kind,
      recoveryKey: input.recoveryKey,
    });

    target = await resolveTarget(teamId, input.kind, databaseId, appId);
    if (appId)
      await assertNotStoreUpdating(
        { id: appId, name: target.label },
        undefined,
        true,
      );

    const blocked = uploadRestoreRefusal(target);
    if (blocked) throw blocked;
    if (appId) restored = await beforeRestore(appId, null);

    const uploaded = uploadChunks(head, reader, () => (received = true));
    const wrapped = encrypted
      ? { ageIdentity: input.recoveryKey.trim(), chunks: uploaded }
      : await wrapPlaintextUpload(uploaded);

    opened = await openUploadRestore(
      target,
      wrapped.ageIdentity,
      wrapped.chunks,
    );
    if (target.appId) await setAppStatus(target.appId, "restoring");
  } catch (e) {
    opened?.close();
    uploadRestoresInFlight.delete(lockKey);
    release();
    throw mapBackupUnsupported(e);
  }

  const agent = opened;
  const resolved = target;
  const INTERRUPTED = userError("backups.restore.interrupted").message;

  let closed = false;
  async function finish(problem: string | null): Promise<void> {
    if (closed) return;
    closed = true;
    try {
      if (!problem) await restored();
      if (resolved.appId)
        await setAppStatus(resolved.appId, problem ? "error" : "active");
      const what = labeledTarget(input.kind, resolved.label);
      await recordActivity(
        "backup",
        problem
          ? activityText("backups.uploadRestoreFailed", {
              ...what,
              error: problem,
            })
          : activityText("backups.uploadRestored", what),
        actor,
        resolved.appId,
        teamId,
        null,
        resolved.databaseId,
      );
      dispatchAlert({
        teamId,
        key: problem ? "restore_failed" : "restore_succeeded",
        ...localized((t) =>
          problem
            ? {
                title: t("backups.restoreFailed", { label: resolved.label }),
                body: problem,
              }
            : {
                title: t("backups.restored.title", { label: resolved.label }),
                body: t("backups.restored.body"),
              },
        ),
        path: "/storage",
        appId: resolved.appId,
      });
    } finally {
      agent.close();
      uploadRestoresInFlight.delete(lockKey);
      release();
    }
    if (resolved.appId) await settleRestored(resolved.appId, !problem);
    await stopRestored(teamId, resolved);
  }

  async function* relay(): AsyncGenerator<RestoreEvent, void, unknown> {
    let failure: string | null = null;
    let settled = false;
    try {
      try {
        for await (const ev of agent.events) {
          if (ev.result) {
            settled = true;
            if (!ev.result.ok)
              failure =
                ev.result.error || userError("backups.restore.failed").message;
          }
          yield ev;
        }
        if (!settled) failure = userError("backups.restore.noResult").message;
      } catch (e) {
        failure = (mapBackupUnsupported(e) as Error).message;
      }
      if (failure && !settled) yield { result: { ok: false, error: failure } };
    } finally {
      await finish(failure ?? (settled ? null : INTERRUPTED));
    }
  }

  const events = relay();
  return {
    events,
    /** Nobody reads the events any more: a restore that has the whole file goes on, as cutting it leaves half the data. */
    abandon: async () => {
      if (received) {
        while (!(await events.next()).done);
        return;
      }
      void events.return(undefined);
      // A generator abandoned before its first next() runs no finally, so cleanup needs this too.
      await finish(INTERRUPTED);
    },
  };
}

export function uploadRestoreRefusal(target: {
  kind: BackupTargetKind;
  project?: { composeYaml: string };
}): UserError | null {
  if (target.kind !== "app") return null;
  if (target.project?.composeYaml) return null;
  return userError("backups.restore.neverDeployed");
}

async function readUploadHead(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  while (total < SNIFF_HEAD_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(Buffer.from(value));
    total += value.length;
  }
  return Buffer.concat(parts);
}

async function* uploadChunks(
  head: Buffer,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onReceived: () => void,
): AsyncGenerator<Buffer, void, unknown> {
  try {
    if (head.length > 0) yield head;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return onReceived();
      yield Buffer.from(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function wrapPlaintextUpload(source: AsyncIterable<Buffer>): Promise<{
  ageIdentity: string;
  chunks: AsyncIterable<Buffer>;
}> {
  const age = await import("age-encryption");
  const identity = await age.generateX25519Identity();
  const encrypter = new age.Encrypter();
  encrypter.addRecipient(await age.identityToRecipient(identity));
  const iterator = source[Symbol.asyncIterator]();
  const encrypted = await encrypter.encrypt(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
    }),
  );
  return { ageIdentity: identity, chunks: streamBuffers(encrypted) };
}

async function* streamBuffers(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Buffer, void, unknown> {
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield Buffer.from(value);
  }
}
