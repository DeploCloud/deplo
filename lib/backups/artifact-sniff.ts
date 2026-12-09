import zlib from "node:zlib";

import { looksEncrypted, looksGzip } from "./artifact-format";
import type { BackupTargetKind } from "../types/backup";
import { userError } from "../i18n/user-error";

export const SNIFF_HEAD_BYTES = 128 * 1024;

const TAR_MAGIC_OFFSET = 257;
const TAR_MAGIC = "ustar";

const UNPACKED_LIMIT = 4096;

export interface SniffedArtifact {
  encrypted: boolean;
}

export async function sniffArtifact(
  head: Buffer,
  opts: { kind: BackupTargetKind; recoveryKey: string },
): Promise<SniffedArtifact> {
  if (head.length === 0) throw userError("backups.artifact.empty");

  const encrypted = looksEncrypted(head);
  if (!encrypted && !looksGzip(head))
    throw userError("backups.artifact.notArtifact");

  const compressed = encrypted
    ? await decryptHead(head, opts.recoveryKey)
    : head;
  const unpacked = await gunzipHead(compressed);
  const isTar = looksTar(unpacked);

  if (opts.kind === "app" && !isTar)
    throw userError("backups.artifact.notAppBackup");
  // pg_basebackup's archive opens with this file.
  if (
    opts.kind === "database" &&
    isTar &&
    unpacked.toString("latin1", 0, 13) === "backup_label\0"
  )
    throw userError("backups.artifact.baseBackup");
  if (opts.kind === "database" && isTar)
    throw userError("backups.artifact.appNotDump");

  return { encrypted };
}

function looksTar(unpacked: Buffer): boolean {
  return (
    unpacked.length >= TAR_MAGIC_OFFSET + TAR_MAGIC.length &&
    unpacked
      .subarray(TAR_MAGIC_OFFSET, TAR_MAGIC_OFFSET + TAR_MAGIC.length)
      .toString("latin1") === TAR_MAGIC
  );
}

async function decryptHead(head: Buffer, recoveryKey: string): Promise<Buffer> {
  const key = recoveryKey.trim();
  if (!key) throw userError("backups.artifact.encrypted");

  const age = await import("age-encryption");
  const decrypter = new age.Decrypter();
  try {
    decrypter.addIdentity(key);
  } catch {
    throw userError("backups.artifact.notKey");
  }

  let plain: ReadableStream<Uint8Array>;
  try {
    plain = await decrypter.decrypt(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(head);
          c.close();
        },
      }),
    );
  } catch {
    throw userError("backups.artifact.wrongKey");
  }

  const reader = plain.getReader();
  const parts: Buffer[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(Buffer.from(value));
    }
  } catch {}
  return Buffer.concat(parts);
}

function gunzipHead(compressed: Buffer): Promise<Buffer> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    let total = 0;
    const gun = zlib.createGunzip();
    const done = () =>
      resolve(Buffer.concat(parts).subarray(0, UNPACKED_LIMIT));
    gun.on("data", (chunk: Buffer) => {
      parts.push(chunk);
      total += chunk.length;
      if (total >= UNPACKED_LIMIT) gun.destroy();
    });
    gun.on("error", done);
    gun.on("end", done);
    gun.on("close", done);
    gun.end(compressed);
  });
}
