import "server-only";

import {
  Metadata,
  type ClientWritableStream,
  type ServiceError,
} from "@grpc/grpc-js";
import type {
  BackupRequest,
  RestoreChunk,
  RestoreChunk_Header,
  RestoreEvent,
  RestoreRequest,
  S3Target,
  StoreChunk,
  StoreResult,
  StoreTarget,
} from "../../agent/gen/index.deplo.agent.v1";
import { pumpClientStream, streamEvents } from "../stream-events";
import type { AgentConnection } from "./connection";
import {
  BACKUP_DEADLINE_MS,
  RESTORE_DEADLINE_MS,
  S3_OP_DEADLINE_MS,
  STREAM_BYTES_PAUSE_ABOVE,
} from "./deadlines";
import { toAgentError } from "./errors";
import { bytesFrom, type AgentChannel } from "./mtls-channel";

// A link's connection closes nothing when its caller leaves: the call itself is cancelled, and the agent stops.
function cancelOn(signal: AbortSignal | undefined, call: { cancel(): void }) {
  if (!signal) return;
  if (signal.aborted) call.cancel();
  else signal.addEventListener("abort", () => call.cancel(), { once: true });
}

export function backupRpc(
  channel: AgentChannel,
): Pick<
  AgentConnection,
  | "backup"
  | "restore"
  | "s3Check"
  | "s3Delete"
  | "storeCheck"
  | "storeDelete"
  | "readStoreFile"
  | "writeStoreFile"
  | "restoreFrom"
> {
  const { client } = channel;
  const backupDeadline = () => ({
    deadline: new Date(Date.now() + BACKUP_DEADLINE_MS),
  });
  const s3Deadline = () => ({
    deadline: new Date(Date.now() + S3_OP_DEADLINE_MS),
  });
  const restoreDeadline = () => ({
    deadline: new Date(Date.now() + RESTORE_DEADLINE_MS),
  });
  return {
    backup(req: BackupRequest, signal?: AbortSignal) {
      const call = client.backup(req, backupDeadline());
      cancelOn(signal, call);
      return streamEvents(call, {
        normalise: toAgentError,
        pauseAbove: STREAM_BYTES_PAUSE_ABOVE,
      });
    },
    restore(req: RestoreRequest) {
      return streamEvents(client.restore(req, restoreDeadline()), {
        normalise: toAgentError,
      });
    },
    s3Check(s3: S3Target) {
      return new Promise<{ ok: boolean; error: string }>((resolve, reject) => {
        client.s3Check({ s3 }, new Metadata(), s3Deadline(), (err, resp) =>
          err
            ? reject(toAgentError(err))
            : resolve({ ok: resp.ok, error: resp.error }),
        );
      });
    },
    s3Delete(s3: S3Target, prefix = false) {
      return new Promise<{ ok: boolean; error: string; deleted: number }>(
        (resolve, reject) => {
          client.s3Delete(
            { s3, prefix },
            new Metadata(),
            s3Deadline(),
            (err, resp) =>
              err
                ? reject(toAgentError(err))
                : resolve({
                    ok: resp.ok,
                    error: resp.error,
                    deleted: resp.deleted,
                  }),
          );
        },
      );
    },
    storeCheck(store: StoreTarget) {
      return new Promise<{
        ok: boolean;
        error: string;
        freeBytes: number;
        totalBytes: number;
        root: string;
      }>((resolve, reject) => {
        client.s3Check({ store }, new Metadata(), s3Deadline(), (err, resp) =>
          err
            ? reject(toAgentError(err))
            : resolve({
                ok: resp.ok,
                error: resp.error,
                freeBytes: resp.freeBytes,
                totalBytes: resp.totalBytes,
                root: resp.root,
              }),
        );
      });
    },
    storeDelete(store: StoreTarget, prefix = false) {
      return new Promise<{ ok: boolean; error: string; deleted: number }>(
        (resolve, reject) => {
          client.s3Delete(
            { store, prefix },
            new Metadata(),
            s3Deadline(),
            (err, resp) =>
              err
                ? reject(toAgentError(err))
                : resolve({
                    ok: resp.ok,
                    error: resp.error,
                    deleted: resp.deleted,
                  }),
          );
        },
      );
    },
    readStoreFile(
      target: { store?: StoreTarget; s3?: S3Target },
      ageIdentity = "",
      expectedSha256 = "",
    ) {
      return (async function* () {
        yield* bytesFrom<StoreChunk>(
          client.readStoreFile(
            { ...target, ageIdentity, expectedSha256 },
            backupDeadline(),
          ),
        );
      })();
    },
    writeStoreFile(
      store: StoreTarget,
      overwrite: boolean,
      chunks: AsyncIterable<Buffer>,
      signal?: AbortSignal,
      sealedBy?: () => { sizeBytes: number; sha256: string },
    ) {
      return new Promise<{
        ok: boolean;
        error: string;
        bytesWritten: number;
        sha256: string;
      }>((resolve, reject) => {
        const call: ClientWritableStream<StoreChunk> = client.writeStoreFile(
          new Metadata(),
          backupDeadline(),
          (err: ServiceError | null, resp: StoreResult) =>
            err
              ? reject(toAgentError(err))
              : resolve({
                  ok: resp.ok,
                  error: resp.error,
                  bytesWritten: resp.bytesWritten,
                  sha256: resp.sha256,
                }),
        );
        cancelOn(signal, call);
        pumpClientStream<StoreChunk>(
          call,
          { header: { store, overwrite, sealed: !!sealedBy } },
          chunks,
          (data) => ({ data }),
          (e) => reject(toAgentError(e)),
          sealedBy && (() => ({ trailer: sealedBy() })),
        );
      });
    },
    restoreFrom(header: RestoreChunk_Header, chunks: AsyncIterable<Buffer>) {
      const call = client.restoreFrom(restoreDeadline());
      pumpClientStream<RestoreChunk>(
        call,
        { header },
        chunks,
        (data) => ({ data }),
        () => {},
      );
      return streamEvents<RestoreEvent>(call, { normalise: toAgentError });
    },
  };
}
