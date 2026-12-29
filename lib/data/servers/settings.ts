import "server-only";

import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { recordActivity } from "../activity";
import {
  assertNotMigrationSource,
  getServerById,
  requireAdminServer,
  serverRole,
  SERVER_ROLES,
  type ServerRole,
} from "./roster";
import { assertNoWorkloads, assertRoleSuitsUsers } from "./removal";
import type { Server } from "../../types/server";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export const SERVER_NAME_MAX = 60;

export function cleanServerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw userError("servers.name.required");
  if (trimmed.length > SERVER_NAME_MAX)
    throw userError("servers.name.tooLong", { max: SERVER_NAME_MAX });
  return trimmed;
}

export async function renameServer(id: string, name: string): Promise<Server> {
  const { teamId, user, server } = await requireAdminServer(id);
  const clean = cleanServerName(name);
  const updated = await getDb()
    .update(serversTable)
    .set({ name: clean })
    .where(eq(serversTable.id, id))
    .returning({ name: serversTable.name });
  if (updated.length === 0) throw userError("apps.server.notFound");
  await recordActivity(
    "server",
    activityText("servers.renamed", { from: server.name, server: clean }),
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
  const { teamId, user, server } = await requireAdminServer(id);
  if (!SERVER_ROLES.includes(role))
    throw userError("servers.role.unknown", { role });

  const current = serverRole(server);
  if (role === current) return server;

  if (current === "import")
    throw userError("servers.role.importOnly", { server: server.name });
  if (role === "import") throw userError("servers.role.importByWizard");

  if (current === "storage" && !server.dockerVersion)
    throw userError("servers.role.storageOnly");
  if (current === "everything") await assertNoWorkloads(id);
  await assertRoleSuitsUsers(id, role);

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
      ? activityText("servers.buildOnly", { server: server.name })
      : role === "storage"
        ? activityText("servers.backupsOnly", { server: server.name })
        : activityText("servers.runsApps", { server: server.name }),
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
      ? activityText("servers.buildFallbackAuto", { server: server.name })
      : buildFallback
        ? activityText("servers.buildFallbackOn", { server: server.name })
        : activityText("servers.buildFallbackOff", { server: server.name }),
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
    activityText("servers.deployConcurrency", {
      server: server.name,
      count: String(n),
    }),
    user.name,
    null,
    teamId,
  );
  return (await getServerById(id))!;
}
