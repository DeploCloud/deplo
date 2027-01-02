import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/shared/empty-state";
import { AddServer } from "@/components/servers/add-server";
import { RemovedServerDialog } from "@/components/servers/removed-server-dialog";
import { bootstrapBaseUrl } from "@/lib/data/servers/panel-address";
import { serverUse } from "@/components/servers/server-role-badge";
import { listAllServers } from "@/lib/data/servers/roster";
import { listAllServerTeamIds } from "@/lib/data/servers/team-access";
import { isDeploHostServer } from "@/lib/deploy/domains";
import { listAllTeamsForAdmin } from "@/lib/data/teams";
import { isInstanceAdmin } from "@/lib/membership";
import { serverLabel } from "@/lib/utils";
import {
  AGENT_VERSION,
  agentReach,
  reportedAgentVersion,
  type AgentReach,
} from "@/lib/version";
import { offlineAdviceIn } from "@/lib/data/servers/health";
import type { Server } from "@/lib/types/server";
import type { TeamOption } from "@/components/servers/server-team-access";
import type { ServerCardData } from "./server-card";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { ServersGrid } from "./servers-grid";
import { ServersHeader } from "./servers-shell";
import {
  ServerHealthProvider,
  type ServerHealthState,
} from "./server-health-provider";
import { RefreshFleetButton } from "./check-status-button";
import { serverUsages } from "@/lib/data/monitoring";
import { diskWarnings } from "@/lib/data/servers/disk-full";
import { appCounts } from "@/lib/data/servers/workloads";
import { displayPositions } from "@/lib/data/servers/display-order";
import { inDisplayOrder } from "@/components/servers/display-order";
import { NoServersArt } from "@/components/art/team";
import { isOriginProfile } from "@/lib/data/origin/profile";
import { serversRefusedForSharedUserIds } from "@/lib/data/origin/userns";
import { localizeErrorText } from "@/lib/i18n/error-match";
import type { Locale } from "@/lib/i18n/locales";

export async function generateMetadata() {
  const t = await getTranslations("servers.list");
  return { title: t("title") };
}

const first = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

const healthOf = (s: Server, locale: Locale): ServerHealthState => ({
  status: s.status,
  checkedAt: s.statusCheckedAt ?? null,
  message: s.statusMessage ? localizeErrorText(locale, s.statusMessage) : null,
  traefikEnabled: s.traefikEnabled,
  lastReachedAt: s.lastSeenAt ?? null,
});

export default async function ServersPage(
  props: PageProps<"/[team]/settings/servers">,
) {
  if (!(await isInstanceAdmin())) notFound();
  const t = await getTranslations("servers");
  const locale = await getLocale();

  const params = await props.searchParams;
  const autoOpenServer = first(params.new) === "1";
  const view = first(params.view) === "list" ? "list" : "grid";

  const [serversRaw, serverTeamIds, teamsRaw] = await Promise.all([
    listAllServers().then((all) => all.filter((s) => !s.importOnly)),
    listAllServerTeamIds(),
    listAllTeamsForAdmin(),
  ]);
  const teams: TeamOption[] = teamsRaw.map((t) => ({
    id: t.id,
    name: t.name,
    avatarUrl: t.avatarUrl,
  }));

  const [usages, counts, positions, fullDisks, refusals, hasOrigin] =
    await Promise.all([
      serverUsages(serversRaw.map((s) => s.id)),
      appCounts(),
      displayPositions(),
      diskWarnings(
        serversRaw.map((s) => ({ id: s.id, name: serverLabel(s) })),
        locale,
      ),
      serversRefusedForSharedUserIds(serversRaw),
      isOriginProfile(),
    ]);
  const servers = inDisplayOrder(serversRaw, positions.servers, (s) =>
    isDeploHostServer(s),
  );

  // Nothing to refuse until its agent has enrolled.
  const reachOf = (s: Server): AgentReach =>
    s.agent?.certFingerprint ? agentReach(s) : "usable";
  const advice = new Map(
    await Promise.all(
      servers.map(async (s) => [s.id, await offlineAdviceIn(t, s)] as const),
    ),
  );

  const teamRefs = new Map(
    teamsRaw.map((t) => [
      t.id,
      { slug: t.slug, name: t.name, avatarUrl: t.avatarUrl },
    ]),
  );
  const cards: ServerCardData[] = servers.map((server) => {
    const accessTeamIds = serverTeamIds.get(server.id) ?? [];
    const refusal = refusals.get(server.id);
    return {
      id: server.id,
      name: serverLabel(server),
      ip: server.ip,
      connectedFrom: isDeploHostServer(server)
        ? undefined
        : server.connectedFrom,
      search: [server.name, server.host, server.ip, server.connectedFrom ?? ""]
        .join(" ")
        .toLowerCase(),
      use: serverUse(server),
      teams: server.allTeams
        ? [...teamRefs.values()]
        : accessTeamIds.flatMap((id) => {
            const t = teamRefs.get(id);
            return t ? [t] : [];
          }),
      isDeploHost: isDeploHostServer(server),
      accessLabel: server.allTeams
        ? t("teamAccess.allTeams")
        : t("list.teamCount", { count: accessTeamIds.length }),
      agentVersion: reportedAgentVersion(server),
      expected: AGENT_VERSION,
      reach: reachOf(server),
      health: healthOf(server, locale),
      advice: advice.get(server.id)!,
      uninstallPending: Boolean(server.uninstallPending),
      uninstallError: server.uninstallError ?? null,
      usage: usages.get(server.id) ?? null,
      apps: counts.byServer.get(server.id) ?? 0,
      diskWarning: fullDisks.get(server.id) ?? "",
      usersWarning: refusal
        ? t(`card.${refusal}`, { name: serverLabel(server) })
        : "",
    };
  });

  const healthSeed: Record<string, ServerHealthState> = Object.fromEntries(
    servers.map((s) => [s.id, healthOf(s, locale)]),
  );

  // The install command's own address: on http its token travels in clear.
  const unencrypted = (await bootstrapBaseUrl({})).startsWith("http://");

  return (
    <ServerHealthProvider seed={healthSeed}>
      <div className="space-y-5">
        <ServersHeader
          actions={
            <>
              <RefreshFleetButton />
              <AddServer
                autoOpen={autoOpenServer}
                teams={teams}
                unencrypted={unencrypted}
                hasOrigin={hasOrigin}
              />
            </>
          }
        />

        {servers.length === 0 ? (
          <EmptyState
            graphic={<NoServersArt />}
            title={t("list.emptyTitle")}
            docs="servers.add"
            description={t("list.emptyDescription")}
          />
        ) : (
          <ExtensionSlots of={{ "server.line": cards.map((c) => c.id) }}>
            <ServersGrid servers={cards} view={view} />
          </ExtensionSlots>
        )}
      </div>
      <RemovedServerDialog />
    </ServerHealthProvider>
  );
}
