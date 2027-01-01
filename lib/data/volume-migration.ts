import "server-only";

import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";

import { connectAgent } from "../infra/agent-client/connect";
import type {
  AgentConnection,
  DroppedEntries,
} from "../infra/agent-client/connection";
import { mapVolumeCopyUnsupported } from "../infra/agent-client/errors";
import { reportText } from "../migration/report-text";

export async function stopStackOn(
  serverId: string,
  slug: string,
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const r = await conn.stopStack(slug);
    if (!r.ok) throw new Error(r.error || `agent failed to stop ${slug}`);
  } finally {
    conn.close();
  }
}

export async function startStackOn(
  serverId: string,
  slug: string,
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const r = await conn.startStack(slug);
    if (!r.ok) throw new Error(r.error || `agent failed to start ${slug}`);
  } finally {
    conn.close();
  }
}

export async function destroyStackOn(
  serverId: string,
  slug: string,
  removeVolumes = true,
): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    const r = await conn.destroyStack(slug, removeVolumes);
    if (!r.ok) throw new Error(r.error || `agent failed to destroy ${slug}`);
  } finally {
    conn.close();
  }
}

function attributeCopyError(e: unknown): Error {
  const asSource = mapVolumeCopyUnsupported(e, "source");
  if (asSource.constructor.name === "AgentVolumeCopyUnsupportedError")
    return asSource;
  return mapVolumeCopyUnsupported(e, "destination");
}

function isNotADirectory(e: unknown): boolean {
  return e instanceof Error && /is a file, not a directory/.test(e.message);
}

function isNotFound(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === 5) return true;
  return e instanceof Error && /\b5 NOT_FOUND\b/.test(e.message);
}

const HARDENED_COPY_CAPABILITY = "volume-copy-hardened";

async function destMustProveTheCopy(dest: AgentConnection): Promise<boolean> {
  try {
    return (
      (await dest.hello()).capabilities?.includes(HARDENED_COPY_CAPABILITY) ===
      true
    );
  } catch {
    return false;
  }
}

const DROP_REPORT_CAPABILITY = "volume-copy.drop-report";

async function hasCapability(
  agent: AgentConnection,
  capability: string,
): Promise<boolean> {
  try {
    return (await agent.hello()).capabilities?.includes(capability) === true;
  } catch {
    return false;
  }
}

const FILE_COPY_CAPABILITY = "host-path-copy.file";

async function carriesOneFile(agent: AgentConnection): Promise<boolean> {
  try {
    return (
      (await agent.hello()).capabilities?.includes(FILE_COPY_CAPABILITY) ===
      true
    );
  } catch {
    return false;
  }
}

function tooOldForFiles(sourcePath: string, which: "source" | "target"): Error {
  return new Error(
    reportText("copy.oldAgentFile", { path: sourcePath, which }),
  );
}

async function droppedNote(
  dest: AgentConnection,
  dropped: DroppedEntries | undefined,
): Promise<string | null> {
  if (!dropped) return null;
  // MySQL makes this link again at every start.
  const own = dropped.names.includes("./mysql.sock") && dropped.links > 0;
  if (own)
    dropped = {
      ...dropped,
      links: dropped.links - 1,
      names: dropped.names.filter((n) => n !== "./mysql.sock"),
    };
  const total = dropped.links + dropped.special;
  if (total === 0) return null;
  if (!(await hasCapability(dest, DROP_REPORT_CAPABILITY))) return null;
  return reportText("copy.leftOut", {
    count: total,
    what:
      dropped.special === 0
        ? "links"
        : dropped.links === 0
          ? "special"
          : "both",
    names: dropped.names.slice(0, 3).join(", ") || "none",
  });
}

export interface VolumeCopyResult {
  file?: boolean;
  bytes: number;
  sha256: string;
  empty: boolean;
  missing?: boolean;
  dropped?: string | null;
}

export type OnBytes = (chunkBytes: number) => void;

export class CopyAbortedError extends Error {
  constructor() {
    super("The copy was cancelled.");
    this.name = "CopyAbortedError";
  }
}

export function isCopyAborted(e: unknown): boolean {
  return (
    e instanceof CopyAbortedError || (e as Error)?.name === "CopyAbortedError"
  );
}

function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CopyAbortedError();
}

function report(onBytes: OnBytes | undefined, chunkBytes: number): void {
  try {
    onBytes?.(chunkBytes);
  } catch {}
}

const TAR_META_TYPES = new Set(["x", "g", "L", "K", "V"]);

const ARCHIVE_ROOTS: ReadonlySet<string> = new Set([".", "./"]);
const FILES_ROOTS: ReadonlySet<string> = new Set(["files", "files/"]);

export async function filesDirHasContent(
  source: { exportFiles(slug: string): AsyncIterable<Buffer> },
  slug: string,
): Promise<boolean> {
  return archiveHasEntries(source.exportFiles(slug), FILES_ROOTS);
}

async function archiveHasEntries(
  stream: AsyncIterable<Uint8Array>,
  roots: ReadonlySet<string> = ARCHIVE_ROOTS,
): Promise<boolean> {
  const src = Readable.from(stream);
  const gunzip = createGunzip();
  src.on("error", (e) => gunzip.destroy(e));
  src.pipe(gunzip);
  let buf = Buffer.alloc(0);
  try {
    for await (const chunk of gunzip) {
      buf = buf.length === 0 ? Buffer.from(chunk) : Buffer.concat([buf, chunk]);
      while (buf.length >= 512) {
        const header = buf.subarray(0, 512);
        if (header.every((b) => b === 0)) return false;
        const name = header
          .subarray(0, 100)
          .toString("latin1")
          .replace(/\0.*$/, "");
        const type = String.fromCharCode(header[156] || 0x30);
        if (!TAR_META_TYPES.has(type) && !roots.has(name)) return true;
        const size =
          parseInt(
            header.subarray(124, 136).toString("latin1").replace(/\0.*$/, ""),
            8,
          ) || 0;
        const skip = 512 + Math.ceil(size / 512) * 512;
        if (buf.length < skip) break;
        buf = buf.subarray(skip);
      }
    }
  } finally {
    src.destroy();
    gunzip.destroy();
  }
  return false;
}

const ARCHIVE_HEAD_BYTES = 65_536;

async function relayedArchiveHeldEntries(head: Buffer[]): Promise<boolean> {
  try {
    return await archiveHasEntries(
      (async function* () {
        for (const c of head) yield c;
      })(),
    );
  } catch {
    return true;
  }
}

async function sourceHasData(
  source: { exportVolume(name: string): AsyncIterable<Buffer> },
  volumeName: string,
): Promise<boolean> {
  return archiveHasEntries(source.exportVolume(volumeName));
}

async function relayArchive(input: {
  dest: AgentConnection;
  from: string;
  into: string;
  read: () => AsyncIterable<Buffer>;
  write: (chunks: AsyncIterable<Buffer>) => Promise<{
    ok: boolean;
    error: string;
    bytesWritten?: number;
    sha256?: string;
    dropped?: DroppedEntries;
  }>;
  onBytes?: OnBytes;
  signal?: AbortSignal;
}): Promise<VolumeCopyResult> {
  const { dest, from, into, read, write, onBytes, signal } = input;
  const hash = createHash("sha256");
  let bytes = 0;
  const head: Buffer[] = [];
  let headBytes = 0;
  const counted = (async function* () {
    for await (const chunk of read()) {
      stopIfAborted(signal);
      bytes += chunk.length;
      hash.update(chunk);
      if (headBytes < ARCHIVE_HEAD_BYTES) {
        head.push(Buffer.from(chunk));
        headBytes += chunk.length;
      }
      report(onBytes, chunk.length);
      yield chunk;
    }
  })();

  let res: Awaited<ReturnType<typeof write>>;
  try {
    res = await write(counted);
  } catch (e) {
    stopIfAborted(signal);
    throw attributeCopyError(e);
  }
  if (!res.ok)
    throw new Error(
      res.error || reportText("copy.writeFailed", { target: into }),
    );

  const digest = hash.digest("hex");
  if (!(await relayedArchiveHeldEntries(head)))
    throw new Error(reportText("copy.nothingOut", { source: from }));
  if (!res.sha256 && (await destMustProveTheCopy(dest)))
    throw new Error(reportText("copy.unverified", { source: from }));
  if (res.sha256 && res.sha256 !== digest)
    throw new Error(
      reportText("copy.corrupted", {
        source: from,
        bytes: String(bytes),
        received: res.sha256,
        sent: digest,
      }),
    );
  if (
    res.bytesWritten != null &&
    res.bytesWritten > 0 &&
    res.bytesWritten !== bytes
  )
    throw new Error(
      reportText("copy.truncated", {
        source: from,
        bytes: String(bytes),
        written: String(res.bytesWritten),
      }),
    );

  return {
    bytes,
    sha256: digest,
    empty: false,
    dropped: await droppedNote(dest, res.dropped),
  };
}

export async function copyVolumeBetween(
  source: { exportVolume(name: string): AsyncIterable<Buffer> },
  dest: AgentConnection,
  volumeName: string,
  targetName: string = volumeName,
  onBytes?: OnBytes,
  signal?: AbortSignal,
): Promise<VolumeCopyResult> {
  try {
    if (!(await sourceHasData(source, volumeName)))
      return { bytes: 0, sha256: "", empty: true };
  } catch (e) {
    if (isNotFound(e))
      return { bytes: 0, sha256: "", empty: true, missing: true };
    throw attributeCopyError(e);
  }

  return relayArchive({
    dest,
    from: volumeName,
    into: targetName,
    read: () => source.exportVolume(volumeName),
    write: (chunks) => dest.importVolume(targetName, true, chunks),
    onBytes,
    signal,
  });
}

export async function copyHostPathBetween(
  source: {
    exportHostPath(path: string, allowFile?: boolean): AsyncIterable<Buffer>;
  },
  dest: AgentConnection,
  sourcePath: string,
  targetPath: string,
  onBytes?: OnBytes,
  signal?: AbortSignal,
): Promise<VolumeCopyResult> {
  let file = false;
  try {
    if (!(await archiveHasEntries(source.exportHostPath(sourcePath))))
      return { bytes: 0, sha256: "", empty: true };
  } catch (e) {
    if (isNotFound(e))
      return { bytes: 0, sha256: "", empty: true, missing: true };
    if (!isNotADirectory(e)) throw attributeCopyError(e);
    file = true;
    if (!(await carriesOneFile(dest)))
      throw tooOldForFiles(sourcePath, "target");
    try {
      if (!(await archiveHasEntries(source.exportHostPath(sourcePath, true))))
        return { bytes: 0, sha256: "", empty: true };
    } catch (again) {
      if (isNotADirectory(again)) throw tooOldForFiles(sourcePath, "source");
      throw attributeCopyError(again);
    }
  }

  const copied = await relayArchive({
    dest,
    from: sourcePath,
    into: targetPath,
    read: () => source.exportHostPath(sourcePath, file),
    write: (chunks) => dest.importHostPath(targetPath, true, chunks, file),
    onBytes,
    signal,
  });
  return { ...copied, file };
}

export async function copyFilesBetween(
  source: { exportFiles(slug: string): AsyncIterable<Buffer> },
  dest: AgentConnection,
  slug: string,
): Promise<{ empty: boolean }> {
  try {
    if (!(await filesDirHasContent(source, slug))) return { empty: true };
  } catch (e) {
    throw attributeCopyError(e);
  }
  let res: { ok: boolean; error: string };
  try {
    res = await dest.importFiles(slug, true, source.exportFiles(slug));
  } catch (e) {
    throw attributeCopyError(e);
  }
  if (!res.ok)
    throw new Error(
      res.error || reportText("copy.writeFailed", { target: slug }),
    );
  return { empty: false };
}

export async function copyImageBetween(
  source: AgentConnection,
  dest: AgentConnection,
  imageRef: string,
  removeAfter = true,
): Promise<number> {
  let res: { ok: boolean; error: string; bytesWritten: number };
  try {
    res = await dest.importImage(
      imageRef,
      source.exportImage(imageRef, removeAfter),
    );
  } catch (e) {
    throw attributeCopyError(e);
  }
  if (!res.ok)
    throw new Error(
      res.error || reportText("copy.imageFailed", { image: imageRef }),
    );
  return res.bytesWritten;
}

export async function migrateWorkloadData(
  fromServerId: string,
  toServerId: string,
  opts: { volumeNames: string[]; filesSlug?: string },
): Promise<{ missing: string[] }> {
  const missing: string[] = [];
  // Each step on connections of its own: a long copy outlives a link, and a connection opened before it would
  // call the closed one (c37 `connect ENOENT`, c38 `Channel has been shut down`) though the copy landed.
  for (const volume of opts.volumeNames) {
    const res = await both(fromServerId, toServerId, (source, dest) =>
      copyVolumeBetween(source, dest, volume),
    );
    if (res.missing) missing.push(volume);
  }
  if (opts.filesSlug) {
    const slug = opts.filesSlug;
    await both(fromServerId, toServerId, (source, dest) =>
      copyFilesBetween(source, dest, slug),
    );
  }
  return { missing };
}

async function both<T>(
  fromServerId: string,
  toServerId: string,
  fn: (source: AgentConnection, dest: AgentConnection) => Promise<T>,
): Promise<T> {
  const source = await connectAgent(fromServerId);
  try {
    const dest = await connectAgent(toServerId);
    try {
      return await fn(source, dest);
    } finally {
      dest.close();
    }
  } finally {
    source.close();
  }
}
