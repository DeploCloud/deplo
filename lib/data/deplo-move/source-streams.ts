import "server-only";

import { createReadStream } from "node:fs";
import { join } from "node:path";

import { and, eq, ne } from "drizzle-orm";

import { getDb } from "../../db/client";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import type {
  MoveHostPathRequest,
  MoveImageRequest,
  MoveVolumeRequest,
  WorkloadRef,
} from "../../deplo-move/protocol";
import { PACKAGE_FILE, installationDir } from "../../extensions/files";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  appHasFilesDir,
  appOwnVolumeNames,
} from "../backups/project-descriptor";
import {
  auth,
  requireCopying,
  toRefusal,
  type MoveCaller,
} from "./source-auth";
import { holdingLease, renewLease } from "./source-pauses";
import { MoveRefusedError, type SourceMoveRow } from "./source-row";
import {
  canonicalPath,
  hostPathsOf,
  isServerOwned,
  uploadOf,
  volumesOf,
  workloadOf,
  type Workload,
} from "./source-workload";

export interface MoveDataStream {
  chunks: AsyncIterable<Buffer>;
  close: () => void;
  // The `upload` step only: the archive's own name, for MOVE_FILENAME_HEADER.
  filename?: string;
}

async function dataWorkload(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<{ row: SourceMoveRow; w: Workload }> {
  const row = await auth(caller);
  requireCopying(row);
  const w = await workloadOf(raw);
  await renewLease(row.id, w.ref);
  return { row, w };
}

// The stream is lazy: an agent that refuses it does so on the first chunk, which the route reads before answering.
async function openOn(
  row: SourceMoveRow,
  w: Workload,
  serverId: string,
  open: (conn: AgentConnection) => Promise<AsyncIterable<Buffer>>,
): Promise<MoveDataStream> {
  let conn: AgentConnection | null = null;
  try {
    conn = await connectAgent(serverId);
    const chunks = await open(conn);
    const opened = conn;
    return {
      chunks: holdingLease(row.id, w.ref, chunks),
      close: () => opened.close(),
    };
  } catch (e) {
    conn?.close();
    throw toRefusal(e, w.name);
  }
}

// 409, never 404: the new Deplo reads a 404 as data that is simply not there, and copies nothing in its place.
const notOwned = (message: string) => new MoveRefusedError(message, 409);

export async function moveVolume(
  caller: MoveCaller,
  req: Partial<MoveVolumeRequest>,
): Promise<MoveDataStream> {
  const { row, w } = await dataWorkload(caller, req);
  const volume = String(req.volume ?? "");
  return openOn(row, w, w.serverId, async (conn) => {
    const owned = new Set(await volumesOf(conn, w));
    if (w.app) for (const v of appOwnVolumeNames(w.app)) owned.add(v);
    if (!owned.has(volume))
      throw notOwned(`${w.name} has no volume ${volume || "by that name"}.`);
    return conn.exportVolume(volume);
  });
}

export async function moveHostPath(
  caller: MoveCaller,
  req: Partial<MoveHostPathRequest>,
): Promise<MoveDataStream> {
  const { row, w } = await dataWorkload(caller, req);
  const asked = String(req.path ?? "").trim();
  const paths = w.app ? hostPathsOf(w.app) : { copied: [], skipped: [] };
  const path = asked ? canonicalPath(asked) : "";
  if (paths.skipped.includes(path))
    throw notOwned(
      isServerOwned(path)
        ? `${path} belongs to the server itself, so it is not copied.`
        : `${path} is only mounted read-only, so it is not copied.`,
    );
  const mount = path ? paths.copied.find((m) => m.path === path) : undefined;
  if (!mount) throw notOwned(`${w.name} does not mount ${asked || "it"}.`);
  return openOn(row, w, w.serverId, async (conn) =>
    conn.exportHostPath(mount.path, req.allowFile === true && mount.allowFile),
  );
}

export async function moveFiles(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<MoveDataStream> {
  const { row, w } = await dataWorkload(caller, raw);
  if (!w.app || !appHasFilesDir(w.app))
    throw notOwned(`${w.name} has no files of its own.`);
  return openOn(row, w, w.serverId, async (conn) => conn.exportFiles(w.slug));
}

export async function moveImage(
  caller: MoveCaller,
  req: Partial<MoveImageRequest>,
): Promise<MoveDataStream> {
  const { row, w } = await dataWorkload(caller, req);
  const imageRef = String(req.imageRef ?? "").trim();
  const [dep] =
    w.app && imageRef
      ? await getDb()
          .select({ serverId: deploymentsTable.serverId })
          .from(deploymentsTable)
          .where(
            and(
              eq(deploymentsTable.appId, w.ref.id),
              eq(deploymentsTable.imageRef, imageRef),
              eq(deploymentsTable.status, "ready"),
            ),
          )
          .limit(1)
      : [];
  if (!dep) throw notOwned(`${w.name} has no image ${imageRef || "to copy"}.`);
  // Never removed after the export: the old Deplo keeps running it.
  return openOn(row, w, dep.serverId ?? w.serverId, async (conn) =>
    conn.exportImage(imageRef, false),
  );
}

export async function moveUpload(
  caller: MoveCaller,
  raw: Partial<WorkloadRef>,
): Promise<MoveDataStream & { filename: string }> {
  const { row, w } = await dataWorkload(caller, raw);
  const archive = w.app ? await uploadOf(w.app) : null;
  if (!archive) throw notOwned(`${w.name} has no uploaded archive.`);
  const file = createReadStream(archive.path);
  return {
    chunks: holdingLease(row.id, w.ref, file as AsyncIterable<Buffer>),
    close: () => file.destroy(),
    filename: archive.filename,
  };
}

// Not a workload: no lease, and the file is on this panel's own disk.
export async function moveExtension(
  caller: MoveCaller,
  id: string,
): Promise<MoveDataStream> {
  requireCopying(await auth(caller));
  const [row] = id
    ? await getDb()
        .select({ id: extensionInstallations.id })
        .from(extensionInstallations)
        .where(
          and(
            eq(extensionInstallations.id, id),
            ne(extensionInstallations.status, "removed"),
          ),
        )
        .limit(1)
    : [];
  if (!row) throw notOwned(`No extension is installed as ${id || "that"}.`);
  const file = createReadStream(join(installationDir(row.id), PACKAGE_FILE));
  return {
    chunks: file as AsyncIterable<Buffer>,
    close: () => file.destroy(),
  };
}
