import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  BackupKind,
  PostgresArchive,
} from "../../agent/gen/index.deplo.agent.v1";
import { connectBackupAgent } from "../../infra/agent-client/preflight";
import { assembleDatabase } from "../backup-rows";
import { databaseDescriptor } from "../backups/target-descriptor";
import { readUpload } from "../../deploy/upload";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  AgentOutdatedError,
  AgentUnreachableError,
} from "../../infra/agent-client/errors";
import { canMountHostVolumes, isInstanceAdmin } from "../../membership";
import { sourceAgentReachable } from "../agent-reach";
import { landedFor, type Landed } from "../migration-data/landed-targets";
import { hasAppCapability } from "../node-access";
import { assertExportGate, trailExport } from "./export";

export interface WorkloadRef {
  kind: "app" | "database";
  id: string;
}

export class ExportRefusedError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404,
  ) {
    super(message);
    this.name = "ExportRefusedError";
  }
}

const GRPC_TO_HTTP: Record<number, number> = {
  3: 400,
  4: 504,
  5: 404,
  7: 403,
  9: 409,
  14: 503,
};

// The other Deplo reads a 404 as "nothing to copy", so an outage never answers one.
export function exportFailureStatus(e: unknown, otherwise: number): number {
  if (e instanceof ExportRefusedError) return e.status;
  if (e instanceof AgentUnreachableError) return 503;
  if (e instanceof AgentOutdatedError) return 502;
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "ENOENT") return 404;
  if (typeof code === "number") return GRPC_TO_HTTP[code] ?? 502;
  return otherwise;
}

async function workload(
  ref: WorkloadRef,
): Promise<{ landed: Landed; teamId: string; userId: string }> {
  const { teamId, userId } = await assertExportGate();
  if (ref.kind !== "app" && ref.kind !== "database")
    throw new ExportRefusedError("kind must be app or database.", 400);
  const landed = await landedFor(teamId, {
    targetKind: ref.kind,
    targetId: ref.id,
  });
  if (!landed) throw new ExportRefusedError("Not found", 404);
  if (ref.kind === "app" && !(await hasAppCapability(ref.id, "reveal_secrets")))
    throw new ExportRefusedError("Not found", 404);
  return { landed, teamId, userId };
}

export async function checkWorkloadData(
  ref: WorkloadRef,
  volumes: string[],
): Promise<{ reachable: boolean; present: string[] | null }> {
  const { landed } = await workload(ref);
  const own = new Set(landed.volumes.map((v) => v.name));
  const asked = volumes.filter((v) => own.has(v));
  if (!(await sourceAgentReachable(landed.targetServerId)))
    return { reachable: false, present: null };
  if (asked.length === 0) return { reachable: true, present: [] };
  try {
    const conn = await connectAgent(landed.targetServerId);
    try {
      return {
        reachable: true,
        present: [...(await conn.volumeUsage(asked)).keys()],
      };
    } finally {
      conn.close();
    }
  } catch {
    return { reachable: true, present: null };
  }
}

// An upload app's archive is its source, kept on this control plane's disk rather than a server.
export async function openAppUpload(
  ref: WorkloadRef,
): Promise<{ chunks: AsyncIterable<Buffer>; close: () => void }> {
  const { teamId, userId } = await assertExportGate();
  if (ref.kind !== "app")
    throw new ExportRefusedError("Only an app has an archive.", 400);
  const [row] = await getDb()
    .select({ source: appsTable.source, uploadPath: appsTable.uploadPath })
    .from(appsTable)
    .where(and(eq(appsTable.id, ref.id), eq(appsTable.teamId, teamId)));
  if (
    !row?.uploadPath ||
    row.source !== "upload" ||
    !(await hasAppCapability(ref.id, "reveal_secrets"))
  )
    throw new ExportRefusedError("Not found", 404);
  await trailExport(teamId, userId);
  const chunks = readUpload(ref.id, row.uploadPath);
  return {
    chunks,
    close: () => chunks.destroy(),
  };
}

// Only the image the app itself runs, read from its own server and left there.
export async function openAppImage(
  ref: WorkloadRef,
  image: string,
): Promise<{ chunks: AsyncIterable<Buffer>; close: () => void }> {
  const { teamId, userId } = await assertExportGate();
  if (ref.kind !== "app")
    throw new ExportRefusedError("Only an app runs an image.", 400);
  const [row] = await getDb()
    .select({
      source: appsTable.source,
      dockerImage: appsTable.dockerImage,
      serverId: appsTable.serverId,
    })
    .from(appsTable)
    .where(and(eq(appsTable.id, ref.id), eq(appsTable.teamId, teamId)));
  if (
    !row ||
    row.source !== "docker-image" ||
    !image ||
    row.dockerImage?.trim() !== image ||
    !(await hasAppCapability(ref.id, "reveal_secrets"))
  )
    throw new ExportRefusedError("Not found", 404);
  await trailExport(teamId, userId);
  const conn = await connectAgent(row.serverId);
  return {
    chunks: conn.exportImage(image, false),
    close: () => conn.close(),
  };
}

// Only what the named workload mounts leaves this instance; a host path outside its own files needs the host-volumes grant.
export async function openWorkloadData(
  ref: WorkloadRef,
  what: { volume?: string; hostPath?: string; allowFile?: boolean },
): Promise<{ chunks: AsyncIterable<Buffer>; close: () => void }> {
  const { landed, teamId, userId } = await workload(ref);
  if (what.volume) {
    if (!landed.volumes.some((v) => v.name === what.volume))
      throw new ExportRefusedError("Not found", 404);
  } else if (what.hostPath) {
    const mount = landed.hostMounts.find((m) => m.hostPath === what.hostPath);
    if (!mount) throw new ExportRefusedError("Not found", 404);
    if (
      !mount.stackRelative &&
      !((await isInstanceAdmin()) && (await canMountHostVolumes()))
    )
      throw new ExportRefusedError(
        `${what.hostPath} is a directory on the server itself. Handing it over needs an instance admin with the host-volumes permission on this Deplo.`,
        403,
      );
  } else throw new ExportRefusedError("Name a volume or a host path.", 400);

  await trailExport(teamId, userId);
  const conn = await connectAgent(landed.targetServerId);
  return {
    chunks: what.volume
      ? conn.exportVolume(what.volume)
      : conn.exportHostPath(what.hostPath!, what.allowFile === true),
    close: () => conn.close(),
  };
}

const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;

// Read through the engine so a running database still copies consistently; the agent encrypts it to the caller's key.
export async function openDatabaseDump(
  ref: WorkloadRef,
  recipient: string,
): Promise<{ chunks: AsyncIterable<Buffer>; close: () => void }> {
  if (ref.kind !== "database")
    throw new ExportRefusedError("Only a database can be dumped.", 400);
  if (!AGE_RECIPIENT.test(recipient))
    throw new ExportRefusedError("recipient must be an age public key.", 400);
  const { teamId, userId } = await assertExportGate();
  const [row] = await getDb()
    .select()
    .from(databasesTable)
    .where(
      and(eq(databasesTable.id, ref.id), eq(databasesTable.teamId, teamId)),
    );
  if (!row) throw new ExportRefusedError("Not found", 404);
  const db = assembleDatabase(row);
  await trailExport(teamId, userId);
  const conn = await connectBackupAgent(db.serverId, { store: true });
  const events = conn.backup({
    kind: BackupKind.BACKUP_KIND_DATABASE,
    database: databaseDescriptor(db),
    ageRecipient: recipient,
    streamOut: true,
    archive: PostgresArchive.POSTGRES_ARCHIVE_NONE,
    memberFingerprint: "",
  });
  return {
    chunks: (async function* () {
      for await (const ev of events) {
        if (ev.result && !ev.result.ok)
          throw new Error(ev.result.error || "the dump failed");
        if (ev.data?.length) yield Buffer.from(ev.data);
      }
    })(),
    close: () => conn.close(),
  };
}
