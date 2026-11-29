import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { clusters as clustersTable } from "../../db/schema/control-plane/clusters";
import { logoSrc } from "../../apps/logo-src";
import {
  canExposePorts,
  hasCapability,
  reachesWholeTeam,
  requireActiveTeamId,
} from "../../membership";
import type { DatabaseType } from "../../types/database";
import { appPlacement, connectDatabase } from "../database-links";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { getServerById } from "../servers/roster";
import { createDatabase } from "./provision";
import type { DatabaseDTO } from "./rows";

const KEY_RE = /^[A-Z_][A-Z0-9_]*$/i;

/** Where a database made from an app's variables goes: always beside the app, so the app reaches it. */
export interface AppNewDatabase {
  appName: string;
  appLogo: string | null;
  serverId: string;
  // The app's server, or its cluster.
  place: string;
  environment: string | null;
  onCluster: boolean;
  canExposePorts: boolean;
}

async function mayCreateFor(appId: string): Promise<boolean> {
  return (
    (await hasCapability("create_databases")) &&
    (await reachesWholeTeam()) &&
    (await hasAppCapability(appId, "manage_env")) &&
    (await hasAppCapability(appId, "reveal_secrets"))
  );
}

/** Null when the viewer may not create a database and connect it to this app. */
export async function appNewDatabase(
  appId: string,
): Promise<AppNewDatabase | null> {
  if (!(await mayCreateFor(appId))) return null;
  const app = await appPlacement(appId, await requireActiveTeamId());
  if (!app) return null;
  const place = app.clusterId
    ? (
        await getDb()
          .select({ name: clustersTable.name })
          .from(clustersTable)
          .where(eq(clustersTable.id, app.clusterId))
      )[0]?.name
    : (await getServerById(app.serverId))?.name;
  return {
    appName: app.name,
    appLogo: logoSrc("app", appId, app.logo),
    serverId: app.serverId,
    place: place ?? "its server",
    environment: app.place,
    onCluster: Boolean(app.clusterId),
    canExposePorts: !app.clusterId && (await canExposePorts()),
  };
}

/** Creates a database where the app runs and connects it as `key`, refusing before anything is made. */
export async function createDatabaseForApp(input: {
  appId: string;
  key: string;
  name: string;
  type: DatabaseType;
  version: string;
  username?: string;
  dbName?: string;
  password?: string;
  exposedPublicly?: boolean;
  exposedPort?: number;
}): Promise<DatabaseDTO> {
  const { appId, key: rawKey, ...fields } = input;
  const key = rawKey.trim();
  if (!KEY_RE.test(key)) throw new Error("Invalid variable name");
  await requireAppCapability(appId, "manage_env");
  await requireAppCapability(appId, "reveal_secrets");
  if (!(await reachesWholeTeam()))
    throw new Error("Your role reaches part of this team, not its databases.");
  const app = await appPlacement(appId, await requireActiveTeamId());
  if (!app) throw new Error("App not found");
  const db = await createDatabase({
    ...fields,
    ...(app.clusterId
      ? { clusterId: app.clusterId }
      : { serverId: app.serverId }),
    environmentId: app.environmentId,
  });
  try {
    await connectDatabase({ appId, databaseId: db.id, key });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(
      `Created ${db.name}, but could not connect it to ${app.name}: ${why}`,
    );
  }
  return db;
}
