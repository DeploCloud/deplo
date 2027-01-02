import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { BrandMark } from "@/components/brand/brand-logo";
import { Badge } from "@/components/ui/badge";
import { getServerById, serverRole } from "@/lib/data/servers/roster";
import { getServerTeamIds } from "@/lib/data/servers/team-access";
import { listServerWorkloads } from "@/lib/data/servers/workloads";
import { listAllTeamsForAdmin } from "@/lib/data/teams";
import { isInstanceAdmin } from "@/lib/membership";
import { hydrateServerSpecs, serverUsages } from "@/lib/data/monitoring";
import { isBuildFallbackServer, isDeploHostServer } from "@/lib/deploy/domains";
import { serverLabel } from "@/lib/utils";
import { AGENT_VERSION, agentReach, reportedAgentVersion } from "@/lib/version";
import { serverAgentUpdate } from "@/lib/data/servers/agent-maintenance";
import { offlineAdviceIn } from "@/lib/data/servers/health";
import type { TeamOption } from "@/components/servers/server-team-access";
import {
  ServerHealthProvider,
  type ServerHealthState,
} from "../server-health-provider";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Server as ServerIcon, TriangleAlert } from "lucide-react";
import { ServerHealthChip } from "../server-health-chip";
import { ServerDetailTabs, type ServerSummary } from "./server-detail-tabs";
import { ServerActions } from "./server-actions";
import { ServerRenameProvider, ServerTitle } from "./server-title";
import { ServerDetailHeader } from "./server-detail-header";
import { LeftByAnotherDeploNote } from "./left-by-another-deplo";
import { leftByAnotherDeplo } from "@/lib/data/servers/panel-claim";
import { diskWarnings } from "@/lib/data/servers/disk-full";
import { serverWildcardIp } from "@/lib/data/servers/addresses";
import { installTravelsUnencrypted } from "@/lib/data/servers/enrollment";
import { isOriginProfile } from "@/lib/data/origin/profile";
import { hasOwnAddresses } from "@/lib/data/ip-pool/held";
import { serversRefusedForSharedUserIds } from "@/lib/data/origin/userns";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata(
  props: PageProps<"/[team]/settings/servers/[id]">,
) {
  const { id } = await props.params;
  // Same gate as the page: only an instance admin may learn the name.
  const server = (await isInstanceAdmin())
    ? await getServerById(id).catch(() => null)
    : null;
  const t = await getTranslations("servers.detail");
  return {
    title: server
      ? t("pageTitle", { name: serverLabel(server) })
      : t("fallbackTitle"),
  };
}

export default async function ServerDetailPage(
  props: PageProps<"/[team]/settings/servers/[id]">,
) {
  if (!(await isInstanceAdmin())) notFound();

  const { id } = await props.params;
  const server = await getServerById(id);
  if (!server) notFound();
  if (server.importOnly) notFound();
  const t = await getTranslations("servers.detail");
  const tr = await getTranslations("shared.serverRole");
  const ts = await getTranslations("servers");
  const locale = await getLocale();

  const leftByAnother = leftByAnotherDeplo(id);
  const expectedAgentVersion = AGENT_VERSION;
  const [
    teamIds,
    teamsRaw,
    workloads,
    agentUpdate,
    advice,
    generatedAddress,
    usages,
    hasOrigin,
    refusals,
    ownAddresses,
  ] = await Promise.all([
    getServerTeamIds(id),
    listAllTeamsForAdmin(),
    listServerWorkloads(id),
    serverAgentUpdate(id).then(
      (u) => u && { ...u, lastError: localizeErrorText(locale, u.lastError) },
    ),
    offlineAdviceIn(ts, server),
    serverWildcardIp(server).catch(() => null),
    serverUsages([id]),
    isOriginProfile(),
    serversRefusedForSharedUserIds([server]),
    hasOwnAddresses(id),
  ]);

  const [hydrated] = await hydrateServerSpecs([server]);
  const diskWarning =
    (await diskWarnings([{ id, name: serverLabel(server) }], locale)).get(id) ??
    "";
  const refusal = refusals.get(id);
  const isDeploHost = isDeploHostServer(server);
  const teams: TeamOption[] = teamsRaw.map((t) => ({
    id: t.id,
    name: t.name,
    avatarUrl: t.avatarUrl,
  }));
  const agentVersion = reportedAgentVersion(hydrated);

  const seed: Record<string, ServerHealthState> = {
    [server.id]: {
      status: server.status,
      checkedAt: server.statusCheckedAt ?? null,
      message: server.statusMessage
        ? localizeErrorText(locale, server.statusMessage)
        : null,
      traefikEnabled: server.traefikEnabled,
      lastReachedAt: server.lastSeenAt ?? null,
    },
  };

  const summary: ServerSummary = {
    id: hydrated.id,
    name: serverLabel(hydrated),
    ip: hydrated.ip,
    host: hydrated.host,
    status: hydrated.status,
    cpuCores: hydrated.cpuCores,
    memoryMb: hydrated.memoryMb,
    diskGb: hydrated.diskGb,
    dockerVersion: hydrated.dockerVersion,
    allTeams: hydrated.allTeams,
    deployConcurrency: hydrated.deployConcurrency,
    role: serverRole(hydrated) as "everything" | "build" | "storage",
    buildFallback: isBuildFallbackServer(hydrated),
    generatedAddressFamily: hydrated.generatedAddressFamily,
    preferredAddress: hydrated.preferredAddress,
    generatedAddress,
    isDeploHost,
    provisioning: hydrated.status === "provisioning",
    agentVersion,
    expectedAgentVersion,
    // Nothing to refuse until its agent has enrolled.
    agentReach: hydrated.agent?.certFingerprint
      ? agentReach(hydrated)
      : "usable",
    agentUpdate,
    installUnencrypted: await installTravelsUnencrypted(hydrated),
    hasOrigin,
    ownAddresses,
  };

  return (
    <ServerHealthProvider seed={seed}>
      <div className="mx-auto w-full max-w-5xl space-y-3">
        <ServerRenameProvider serverId={server.id} name={serverLabel(hydrated)}>
          <ServerDetailHeader
            icon={
              isDeploHost ? (
                <BrandMark size={18} className="text-current" />
              ) : (
                <ServerIcon className="size-4.5" />
              )
            }
            name={<ServerTitle />}
            title={serverLabel(hydrated)}
            badges={
              <>
                <span className="shrink-0">
                  <ServerHealthChip
                    serverId={server.id}
                    fallback={seed[server.id]}
                    offlineAdvice={advice}
                  />
                </span>
                {diskWarning && (
                  <SimpleTooltip content={diskWarning}>
                    <Badge
                      variant="warning"
                      className="shrink-0 gap-1 whitespace-nowrap"
                    >
                      <TriangleAlert className="size-3" />
                      {t("diskAlmostFull")}
                    </Badge>
                  </SimpleTooltip>
                )}
                {refusal && (
                  <SimpleTooltip
                    content={ts(`card.${refusal}`, { name: summary.name })}
                  >
                    <Badge
                      variant="warning"
                      className="shrink-0 gap-1 whitespace-nowrap"
                    >
                      <TriangleAlert className="size-3" />
                      {refusal === "agentTooOld"
                        ? ts("agent.tooOld")
                        : t("sharedUserIds")}
                    </Badge>
                  </SimpleTooltip>
                )}
                {isDeploHost && (
                  <Badge className="shrink-0 gap-1 whitespace-nowrap">
                    <BrandMark size={12} className="text-current" />
                    {tr("host")}
                  </Badge>
                )}
              </>
            }
            action={<ServerActions server={summary} />}
            ip={hydrated.ip}
            connectedFrom={isDeploHost ? null : (server.connectedFrom ?? null)}
          />
        </ServerRenameProvider>
        {leftByAnother && <LeftByAnotherDeploNote state={leftByAnother} />}

        <ServerDetailTabs
          server={summary}
          usage={usages.get(id) ?? null}
          teams={teams}
          accessTeamIds={teamIds}
          workloads={workloads}
        />
      </div>
    </ServerHealthProvider>
  );
}
