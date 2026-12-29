import "server-only";

import { logoSrc } from "../../apps/logo-src";
import {
  canExposePorts,
  hasCapability,
  reachesWholeTeam,
  requireActiveTeamId,
} from "../../membership";
import type { DatabaseType } from "../../types/database";
import { appPlacement } from "./link-placement";
import { connectDatabase } from "./links";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { getServerById } from "../servers/roster";
import { createDatabase } from "./provision";
import { dedicatedIpHint } from "../quotas/quota";
import type { DatabaseDTO } from "./rows";
import { errorParam, userError } from "../../i18n/user-error";

const KEY_RE = /^[A-Z_][A-Z0-9_]*$/i;

/** Where a database made from an app's variables goes: always beside the app, so the app reaches it. */
export interface AppNewDatabase {
  appName: string;
  appLogo: string | null;
  serverId: string;
  // The app's server.
  place: string;
  environment: string | null;
  canExposePorts: boolean;
  needsDedicatedIp: { upgradeUrl: string | null } | null;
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
  const teamId = await requireActiveTeamId();
  const app = await appPlacement(appId, teamId);
  if (!app) return null;
  const place = (await getServerById(app.serverId))?.name;
  const mayExpose = await canExposePorts({ serverId: app.serverId, id: "" });
  return {
    appName: app.name,
    appLogo: logoSrc("app", appId, app.logo),
    serverId: app.serverId,
    place: place ?? "its server",
    environment: app.place,
    canExposePorts: mayExpose,
    needsDedicatedIp: await dedicatedIpHint(teamId, mayExpose, {
      serverId: app.serverId,
      id: "",
    }),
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
  if (!KEY_RE.test(key)) throw userError("env.variableNameInvalid");
  await requireAppCapability(appId, "manage_env");
  await requireAppCapability(appId, "reveal_secrets");
  if (!(await reachesWholeTeam())) throw userError("databases.partOfTeam");
  const app = await appPlacement(appId, await requireActiveTeamId());
  if (!app) throw userError("apps.notFound");
  const db = await createDatabase(
    { ...fields, serverId: app.serverId, environmentId: app.environmentId },
    { besideApp: true },
  );
  try {
    await connectDatabase({ appId, databaseId: db.id, key });
  } catch (e) {
    throw userError("databases.createdNotConnected", {
      db: db.name,
      app: app.name,
      why: errorParam(e),
    });
  }
  return db;
}
