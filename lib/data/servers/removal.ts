import "server-only";

import { eq, or } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { isDeploHostServer } from "../../deploy/domains";
import { actorName } from "../../auth/current-user";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { instancePublicBaseUrl } from "../instance-settings/settings-store";
import { recordActivity } from "../activity";
import { deleteServerTunnels, serverTunnels } from "../dns-providers/tunnels";
import { closeAssignmentsOn } from "../ip-pool/pool";
import { pendingTeardownsForServer } from "../teardown-queue";
import { controlPlaneCert, uninstallCommand } from "../../agent/bootstrap";
import { dropAgentChannel } from "../../infra/agent-client/channel-pool";
import { getServerById, serverRole, type ServerRole } from "./roster";
import { blockingRows } from "./removal-blockers";
import { dropDestination, removalImpactIn } from "../destinations/removal";
import { currentLocale } from "../../i18n/request-locale";
import {
  errorParam,
  translateError,
  userError,
  type UserError,
} from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export interface ServerRemoval {
  uninstallCommand: string;
  warning: string | null;
}

async function publicBaseUrl(): Promise<string> {
  return instancePublicBaseUrl();
}

async function hostUninstallCommand(): Promise<string> {
  const baseUrl = await publicBaseUrl();
  const { insecure, pin } = await controlPlaneCert(baseUrl);
  return uninstallCommand({ baseUrl, insecure, pin });
}

export async function agentUninstallCommand(): Promise<string> {
  await requireActiveTeamId();
  return hostUninstallCommand();
}

function nameList(names: string[]) {
  const max = 5;
  return {
    names: names.slice(0, max).join(", "),
    more: Math.max(0, names.length - max),
  };
}

function refusal(
  b: Awaited<ReturnType<typeof blockingRows>>,
  workloadsOnly = false,
): UserError | null {
  if (b.apps.length > 0)
    return userError(
      "servers.removal.apps",
      nameList(b.apps.map((a) => a.slug)),
    );
  if (b.databases.length > 0)
    return userError(
      "servers.removal.databases",
      nameList(b.databases.map((d) => d.name)),
    );
  if (workloadsOnly) return null;
  if (b.destinations.length > 0)
    return userError(
      "servers.removal.destinations",
      nameList(b.destinations.map((d) => d.name)),
    );
  return null;
}

export async function assertNoWorkloads(id: string): Promise<void> {
  const why = refusal(await blockingRows(id), true);
  if (why) throw why;
}

/** Refuses a role, or no server at all (null), that would leave the Apps that build or preview there without one. */
export async function assertRoleSuitsUsers(
  id: string,
  role: ServerRole | null,
): Promise<void> {
  const users = await getDb()
    .select({
      slug: appsTable.slug,
      previews: eq(appsTable.previewServerId, id).mapWith(Boolean),
      builds: eq(appsTable.buildServerId, id).mapWith(Boolean),
    })
    .from(appsTable)
    .where(
      or(eq(appsTable.previewServerId, id), eq(appsTable.buildServerId, id)),
    )
    .orderBy(appsTable.slug);
  const slugs = (use: "previews" | "builds") =>
    users.filter((a) => a[use]).map((a) => a.slug);
  const previews = role === "everything" ? [] : slugs("previews");
  if (previews.length > 0)
    throw userError("servers.role.previews", nameList(previews));
  const builds = role === "storage" || role === null ? slugs("builds") : [];
  if (builds.length > 0)
    throw userError("servers.role.builds", nameList(builds));
}

/** Refuses while something still holds the server; a backup destination left empty is removed with it. */
async function clearForRemoval(id: string, actorName: string): Promise<void> {
  const b = await blockingRows(id);
  // A destination left empty is removed with the server; one still holding backups refuses.
  const empty: typeof b.destinations = [];
  for (const d of b.destinations) {
    const i = await removalImpactIn(d.teamId, d.id);
    if (i.schedules === 0 && i.artifacts === 0) empty.push(d);
  }
  const why = refusal({
    ...b,
    destinations: b.destinations.filter((d) => !empty.includes(d)),
  });
  if (why) throw why;
  await assertRoleSuitsUsers(id, null);
  for (const d of empty) await dropDestination(d.teamId, d.id, actorName);
}

export async function removeServer(id: string): Promise<ServerRemoval> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  return removeServerRow(id, actor, teamId);
}

async function removeServerRow(
  id: string,
  actorName: string,
  teamId: string,
): Promise<ServerRemoval> {
  const user = { name: actorName };
  const server = await getServerById(id);
  if (!server) throw userError("apps.server.notFound");

  if (isDeploHostServer(server))
    throw userError("servers.removal.deploHost", { server: server.name });

  await clearForRemoval(id, actorName);

  const stranded = await getDb()
    .select({ slug: appsTable.slug })
    .from(appsTable)
    .where(eq(appsTable.migrateFromServerId, id));

  const abandoned = await pendingTeardownsForServer(id);
  const tunnels = await serverTunnels(id);

  const pinned = server.agent?.certFingerprint ?? "";
  await getDb()
    .update(serversTable)
    .set({ agentCertFingerprint: "" })
    .where(eq(serversTable.id, id));

  try {
    await getDb().transaction(async (tx) => {
      await tx.delete(serversTable).where(eq(serversTable.id, id));
      await closeAssignmentsOn(id, actorName, tx);
    });
  } catch (e) {
    await getDb()
      .update(serversTable)
      .set({ agentCertFingerprint: pinned })
      .where(eq(serversTable.id, id));
    throw userError("servers.removal.failed", {
      server: server.name,
      error: errorParam(e),
    });
  }
  dropAgentChannel(id);
  await deleteServerTunnels(tunnels);
  await recordActivity(
    "server",
    activityText("servers.removed", { server: server.name }),
    user.name,
    null,
    teamId,
  );
  if (abandoned > 0)
    await recordActivity(
      "server",
      activityText("servers.teardownsDropped", {
        count: abandoned,
        server: server.name,
      }),
      user.name,
      null,
      teamId,
    );

  const warning =
    stranded.length > 0
      ? translateError(currentLocale(), "servers.removal.stranded", {
          ...nameList(stranded.map((a) => a.slug)),
          count: stranded.length,
          server: server.name,
        })
      : null;

  return {
    uninstallCommand: await hostUninstallCommand(),
    warning,
  };
}

export interface ServerUninstall {
  removed: boolean;
  uninstallCommand: string;
  error: string | null;
  warning: string | null;
}

export async function uninstallServerAgent(
  id: string,
): Promise<ServerUninstall> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  return uninstallMigrationSource(id, actor, teamId);
}

export async function uninstallMigrationSource(
  id: string,
  actorName: string,
  teamId: string,
  deadlineMs?: number,
): Promise<ServerUninstall> {
  const server = await getServerById(id);
  if (!server) throw userError("apps.server.notFound");
  const command = await hostUninstallCommand();

  if (serverRole(server) !== "import")
    throw userError("servers.removal.notMigrationSource", {
      server: server.name,
    });

  await clearForRemoval(id, actorName);

  if (server.agent?.certFingerprint) {
    try {
      const { selfUninstallServerAgent } =
        await import("../../infra/agent-client/agent-lifecycle");
      const removed = await selfUninstallServerAgent(id, deadlineMs);
      await recordActivity(
        "server",
        activityText("servers.agentUninstalled", {
          server: server.name,
          what: removed.join(", ") || "none",
        }),
        actorName,
        null,
        teamId,
      );
    } catch (e) {
      return {
        removed: false,
        uninstallCommand: command,
        error: e instanceof Error ? e.message : String(e),
        warning: null,
      };
    }
  }

  const { warning } = await removeServerRow(id, actorName, teamId);
  return { removed: true, uninstallCommand: command, error: null, warning };
}
