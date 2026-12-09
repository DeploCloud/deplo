import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { getCurrentUser } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import {
  assertNotMigrationSource,
  getServerById,
  requireAdminServer,
  serverRole,
  SERVER_ROLES,
  type ServerRole,
} from "./roster";
import { assertNoWorkloads } from "./removal";
import type { Server } from "../../types/server";
import { userError } from "../../i18n/user-error";

export const SERVER_NAME_MAX = 60;

export function cleanServerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw userError("servers.name.required");
  if (trimmed.length > SERVER_NAME_MAX)
    throw userError("servers.name.tooLong", { max: SERVER_NAME_MAX });
  return trimmed;
}

export async function renameServer(id: string, name: string): Promise<Server> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  const clean = cleanServerName(name);
  const server = await getServerById(id);
  if (!server) throw userError("apps.server.notFound");
  const updated = await getDb()
    .update(serversTable)
    .set({ name: clean })
    .where(eq(serversTable.id, id))
    .returning({ name: serversTable.name });
  if (updated.length === 0) throw userError("apps.server.notFound");
  await recordActivity(
    "server",
    `Renamed server ${server.name} to ${clean}`,
    user.name,
    null,
    teamId,
  );
  return (await getServerById(id))!;
}

export async function setServerRole(
  id: string,
  role: ServerRole,
): Promise<Server> {
  await requireInstanceAdmin();
  if (!SERVER_ROLES.includes(role))
    throw userError("servers.role.unknown", { role });
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;
  const server = await getServerById(id);
  if (!server) throw userError("apps.server.notFound");

  const current = serverRole(server);
  if (role === current) return server;

  if (current === "import")
    throw userError("servers.role.importOnly", { server: server.name });
  if (role === "import") throw userError("servers.role.importByWizard");

  if (current === "storage" && !server.dockerVersion)
    throw userError("servers.role.storageOnly");
  if (current === "everything") await assertNoWorkloads(id);

  await getDb()
    .update(serversTable)
    .set({
      buildOnly: role === "build",
      storageOnly: role === "storage",
      importOnly: false,
    })
    .where(eq(serversTable.id, id));
  await recordActivity(
    "server",
    role === "build"
      ? `Set server ${server.name} to build only`
      : role === "storage"
        ? `Set server ${server.name} to hold backups only`
        : `Set server ${server.name} to run apps again`,
    user.name,
    null,
    teamId,
  );
  return (await getServerById(id))!;
}

export async function setServerBuildFallback(
  id: string,
  buildFallback: boolean | null,
): Promise<Server> {
  const { teamId, user, server } = await requireAdminServer(id);
  if (buildFallback) {
    assertNotMigrationSource(server);
    if (server.storageOnly)
      throw userError("servers.backupsOnlyBuild", { server: server.name });
  }
  await getDb()
    .update(serversTable)
    .set({ buildFallback })
    .where(eq(serversTable.id, id));
  await recordActivity(
    "server",
    buildFallback === null
      ? `Left ${server.name} to decide its build fallback automatically`
      : buildFallback
        ? `Set server ${server.name} to build as a fallback`
        : `Stopped server ${server.name} from building as a fallback`,
    user.name,
    null,
    teamId,
  );
  return (await getServerById(id))!;
}

export async function setServerDeployConcurrency(
  id: string,
  concurrency: number,
): Promise<Server> {
  const { teamId, user, server } = await requireAdminServer(id);
  const n = Math.floor(concurrency);
  if (!Number.isFinite(n) || n < 1) throw userError("servers.concurrency.min");
  if (n > 50) throw userError("servers.concurrency.max");
  await getDb()
    .update(serversTable)
    .set({ deployConcurrency: n })
    .where(eq(serversTable.id, id));
  await recordActivity(
    "server",
    `Set deploy concurrency for server ${server.name} to ${n}`,
    user.name,
    null,
    teamId,
  );
  return (await getServerById(id))!;
}
