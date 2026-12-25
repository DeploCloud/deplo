import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { assembleDatabase } from "../backup-rows";
import { requireActiveTeamId } from "../../membership";
import {
  decryptSecretOrThrow,
  deriveKey,
  encryptSecret,
  randomToken,
} from "../../crypto";
import { connectAgent } from "../../infra/agent-client/connect";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import {
  buildConnectionString,
  generateDatabaseCompose,
  parseConnectionPassword,
} from "../../deploy/database-compose";
import { stackFilesDir } from "../../deploy/deploy-key";
import { appNetwork, explainNetworkError } from "../../deploy/network";
import { loadDatabase, mountsFor } from "./rows";
import type { Database } from "../../types/database";
import { isPausedForMove } from "../deplo-move/source-guard";
import {
  addressesOfApp,
  heldOn,
  portsMovedOff,
  releasedOn,
  releasesWaitingOn,
} from "../ip-pool/binding";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById } from "../servers/roster";
import { isHostingProfile } from "../hosting/profile";
import { isSuspended } from "../team-lifecycle/bounds";

export function dbVolumeHostName(slug: string): string {
  return `deplo-${slug}_${slug}-data`;
}

export function mountFilesFor(
  db: Database,
): { path: string; content: string }[] {
  return db.mounts.map((m) => ({ path: m.filePath, content: m.content }));
}

// Derived, never stored: the same id always gets the same keyfile, so a re-render never changes it.
export function mongoKeyfileFor(databaseId: string): string {
  return deriveKey(`mongo-keyfile:${databaseId}`).toString("base64");
}

/** Where a public database's port is bound: the team's address on its server, else every address (null). */
export async function databasePortAddress(
  db: Pick<Database, "id" | "teamId" | "serverId">,
): Promise<string | null> {
  return addressesOfApp(await heldOn(db.serverId), db)[0] ?? null;
}

/** A public database's saved connection string names where its port is published: the team's address there, else the server. */
export async function rehostPublicDatabases(
  serverId: string,
  teamId: string,
): Promise<void> {
  const server = await getServerById(serverId);
  if (!server) return;
  const rows = await getDb()
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(
      and(
        eq(databasesTable.serverId, serverId),
        eq(databasesTable.teamId, teamId),
        eq(databasesTable.exposedPublicly, true),
      ),
    );
  for (const { id } of rows)
    await withKeyedLock(id, async () => {
      const [row] = await getDb()
        .select()
        .from(databasesTable)
        .where(eq(databasesTable.id, id));
      const cur = row && assembleDatabase(row, await mountsFor(id));
      if (!cur?.exposedPublicly || cur.exposedPort == null) return;
      const conn = buildConnectionString({
        type: cur.type,
        username: cur.username,
        password: databasePassword(cur),
        host: (await databasePortAddress(cur)) ?? server.host,
        port: cur.exposedPort,
        dbName: cur.dbName,
      });
      await getDb()
        .update(databasesTable)
        .set({ connectionStringEnc: encryptSecret(conn) })
        .where(eq(databasesTable.id, id));
    }).catch((e) =>
      console.warn(`[deplo] ${id}: connection string not rehosted:`, e),
    );
}

export async function renderDatabaseStack(
  db: Database,
  password: string,
): Promise<string> {
  const exposed = db.exposedPublicly && db.exposedPort != null;
  const address = exposed ? await databasePortAddress(db) : null;
  // Hosting: with no address of the team's the port is not published, and stays saved (decision 2026-12-25).
  if (exposed && !address && (await isHostingProfile()))
    return renderDatabaseStackYaml({ ...db, exposedPublicly: false }, password);
  return renderDatabaseStackYaml(db, password, address);
}

export function renderDatabaseStackYaml(
  db: Database,
  password: string,
  hostAddress?: string | null,
): string {
  return generateDatabaseCompose({
    hostAddress,
    name: db.host,
    databaseId: db.id,
    type: db.type,
    version: db.version,
    username: db.username,
    password,
    dbName: db.dbName,
    hostPort:
      db.exposedPublicly && db.exposedPort != null ? db.exposedPort : undefined,
    resources: db.resources,
    customImage: db.customImage,
    customCommand: db.customCommand,
    mounts: db.mounts,
    filesDir: stackFilesDir(db.host),
    network: appNetwork(db),
    mongoKeyfile: db.type === "mongodb" ? mongoKeyfileFor(db.id) : null,
  });
}

export function rerouteRequest(
  db: Database,
  composeYaml: string,
  opts: { pull?: boolean } = {},
): {
  slug: string;
  composeYaml: string;
  env: Record<string, string>;
  mounts: { path: string; content: string }[];
  network: string;
  composeUpArgs: string[];
  pullImages: boolean;
} {
  return {
    pullImages: opts.pull ?? false,
    slug: db.host,
    composeYaml,
    env: {},
    mounts: mountFilesFor(db),
    network: appNetwork(db),
    // A new network `name:` leaves compose's config hash alone, so a stopped container would restart where it was.
    composeUpArgs: ["--force-recreate"],
  };
}

export function databasePassword(db: Database): string {
  return parseConnectionPassword(
    decryptSecretOrThrow(db.connectionStringEnc, "The database password"),
  );
}

export async function getDatabaseVolumeBytes(
  id: string,
): Promise<number | null> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabase(id, teamId, { forRead: true });
  if (!db) return null;
  if (!(await serverSupports(db.serverId, VOLUME_USAGE_CAPABILITY)))
    return null;

  const volume = dbVolumeHostName(db.host);
  let bytes: number | undefined;
  try {
    const conn = await connectAgent(db.serverId);
    try {
      bytes = (await conn.volumeUsage([volume])).get(volume);
    } finally {
      conn.close();
    }
  } catch {
    return null;
  }
  if (bytes === undefined) return null;

  const sizeMb = Math.round(bytes / (1024 * 1024));
  if (sizeMb !== db.sizeMb) {
    await getDb()
      .update(databasesTable)
      .set({ sizeMb })
      .where(
        and(eq(databasesTable.id, db.id), eq(databasesTable.teamId, teamId)),
      );
  }
  return bytes;
}

export async function rerouteDatabase(
  id: string,
  // A stopped container keeps the ports it was made with, whatever the stack file says.
  opts: { start?: boolean } = {},
): Promise<"rerouted" | "unchanged" | "deferred"> {
  if (await isPausedForMove("database", id)) return "deferred";
  const rows = await getDb()
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return "deferred";
  const cur = assembleDatabase(row, await mountsFor(row.id));
  if (!cur || cur.status === "provisioning") return "deferred";
  if (!opts.start && (await isSuspended(cur.teamId))) return "deferred";
  const password = databasePassword(cur);
  const waiting = await releasesWaitingOn("databases", id);
  const rendered = await renderDatabaseStack(cur, password);
  const whole =
    waiting.length > 0 ||
    (opts.start === true && (await releasedOn(cur)).length > 0);
  const conn = await connectAgent(cur.serverId);
  try {
    const current = await conn.readStack(cur.host);
    const same = current.exists && current.yaml === rendered;
    const unchanged = !whole && same;
    if (!unchanged) {
      const r = await conn.reroute({
        ...rerouteRequest(cur, rendered),
        // Only a release asks: Compose recreates the container if it is not the one the file describes.
        ...(same && !opts.start ? { composeUpArgs: [] } : {}),
      });
      if (!r.ok)
        throw new Error(
          explainNetworkError(
            r.error || "agent failed to reroute the database",
          ),
        );
    }
    if (waiting.length > 0)
      await portsMovedOff("databases", id, inArray(ipAssignments.id, waiting));
    return unchanged ? "unchanged" : "rerouted";
  } finally {
    conn.close();
  }
}

export async function teardownDatabaseStack(
  db: Database,
): Promise<string | null> {
  const conn = await connectAgent(db.serverId);
  try {
    let res = await conn.destroyStack(db.host, true);
    if (!res.ok) {
      let password: string;
      try {
        password = databasePassword(db);
      } catch {
        password = randomToken(24);
      }
      const healed = await conn.reroute(
        // Only to tear it down: a port, and so an address, is not needed.
        rerouteRequest(
          db,
          await renderDatabaseStack(
            { ...db, exposedPublicly: false },
            password,
          ),
        ),
      );
      if (healed.ok) res = await conn.destroyStack(db.host, true);
    }
    const left = await conn
      .listInstances(db.id, db.host, db.host)
      .catch(() => null);
    const leftover = left !== null && left.length > 0;
    if (leftover || !res.ok) {
      await conn.stopStack(db.host).catch(() => {});
      return leftover
        ? `its container survived the teardown` +
            (res.error ? ` (${res.error})` : "")
        : res.error || "the teardown failed";
    }
    return null;
  } finally {
    conn.close();
  }
}
