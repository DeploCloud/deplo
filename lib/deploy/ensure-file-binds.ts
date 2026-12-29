import "server-only";

import { status as GrpcStatus } from "@grpc/grpc-js";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { appVolumes as appVolumesTable } from "../db/schema/control-plane/apps";
import type { AgentConnection } from "../infra/agent-client/connection";
import { messageOf } from "../utils";

export async function fileVolumePathsForApp(appId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ path: appVolumesTable.projectPath })
    .from(appVolumesTable)
    .where(
      and(eq(appVolumesTable.appId, appId), eq(appVolumesTable.type, "app")),
    );
  return rows.map((r) => r.path ?? "").filter(Boolean);
}

async function filesPathState(
  conn: Pick<AgentConnection, "readFile">,
  slug: string,
  rel: string,
): Promise<"file" | "folder" | "missing"> {
  try {
    await conn.readFile(slug, rel);
    return "file";
  } catch (e) {
    const code = (e as { code?: number } | null)?.code;
    const msg = messageOf(e);
    if (code === GrpcStatus.NOT_FOUND) return "missing";
    if (code === GrpcStatus.INVALID_ARGUMENT && /not a file/i.test(msg))
      return "folder";
    throw e;
  }
}

// Docker answers a missing bind source with an empty DIRECTORY, so file-shaped binds are created first.
export async function ensureFileBinds(
  conn: Pick<
    AgentConnection,
    "readFile" | "writeFile" | "listFiles" | "deleteFile"
  >,
  slug: string,
  rels: string[],
  log: (level: "info" | "warn", text: string) => void,
): Promise<void> {
  for (const rel of rels) {
    if (rel === ".env") continue;
    const state = await filesPathState(conn, slug, rel);
    if (state === "file") continue;
    if (state === "folder") {
      const entries = await conn.listFiles(slug, rel).catch((e) => {
        if ((e as { code?: number } | null)?.code === GrpcStatus.NOT_FOUND)
          return [];
        throw e;
      });
      if (entries.length > 0) {
        log(
          "warn",
          `${rel} in this app's Files is a folder with content, so it is mounted as a folder.`,
        );
        continue;
      }
      await conn.deleteFile(slug, rel);
    }
    await conn.writeFile(slug, rel, "");
    log(
      "info",
      `Created an empty ${rel} in this app's Files, mounted as a file.`,
    );
  }
}
