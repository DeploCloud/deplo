"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";

import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import { gqlAction } from "@/lib/graphql-client";
import type { TeamOption } from "@/components/servers/server-team-access";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import type { ServerUsage } from "@/lib/types/server";
import { ServerWorkloads } from "@/components/servers/server-workloads";
import { NetworkTab } from "@/components/servers/network-tab";
import type { AgentUpdateDTO } from "@/lib/data/servers/agent-update-state";
import { AGENT_VERSION, type AgentReach } from "@/lib/version";
import { HOST_INFO_FIELDS, type HostInfo, type Reading } from "./host-info";
import { OverviewTab } from "./overview-tab";
import { SettingsTab } from "./settings-tab";

export type ServerSummary = {
  id: string;
  name: string;
  ip: string;
  host: string;
  status: string;
  cpuCores: number;
  memoryMb: number;
  diskGb: number;
  dockerVersion: string;
  allTeams: boolean;
  deployConcurrency: number;
  role: "everything" | "build" | "storage";
  buildFallback: boolean;
  generatedAddressFamily: "ipv4" | "ipv6" | null;
  preferredAddress: string | null;
  /** The address its generated domains carry now. */
  generatedAddress?: string | null;
  isDeploHost: boolean;
  provisioning: boolean;
  agentVersion: string | null;
  expectedAgentVersion: string;
  agentReach: AgentReach;
  agentUpdate: AgentUpdateDTO | null;
  /** A new install command travels over plain http, so the admin accepts that first. */
  installUnencrypted?: boolean;
  /** This Deplo hosts customers: the Network tab shows the host check. */
  hasOrigin?: boolean;
  /** It has addresses set apart or given to a team. */
  ownAddresses?: boolean;
};

export type HostReading = {
  reading: Reading | null;
  error: string | null;
  loading: boolean;
  retry: () => void;
};

const TABS = ["overview", "apps", "network", "settings"] as const;
type TabId = (typeof TABS)[number];

export function ServerDetailTabs({
  server,
  teams,
  accessTeamIds,
  workloads,
  usage,
}: {
  server: ServerSummary;
  teams: TeamOption[];
  accessTeamIds: string[];
  workloads: ServerWorkload[];
  usage: ServerUsage | null;
}) {
  const t = useTranslations("servers");
  const params = useSearchParams();
  const network =
    !server.provisioning &&
    server.role !== "storage" &&
    Boolean(server.hasOrigin || server.ownAddresses);
  const requested = tabOf(params.get("tab"));
  const active = requested === "network" && !network ? "overview" : requested;
  const [host, setReading] = useHostInfo(server.id);
  // Settings stays mounted once opened, so unsaved changes survive a look at another tab.
  const [settingsOpened, setSettingsOpened] = React.useState(false);
  if (active === "settings" && !settingsOpened) setSettingsOpened(true);

  function selectTab(tab: string) {
    const next = new URLSearchParams(params.toString());
    if (tab === "overview") next.delete("tab");
    else next.set("tab", tab);
    const s = next.toString();
    window.history.replaceState(
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }

  return (
    <Tabs value={active} onValueChange={selectTab} className="space-y-3">
      <TabBar apps={workloads.length} network={network} />
      <TabsContent value="overview">
        <OverviewTab
          server={server}
          usage={usage}
          workloads={workloads}
          access={accessLabel(t, server, teams, accessTeamIds)}
          host={host}
          onSeeAll={() => selectTab("apps")}
        />
      </TabsContent>
      <TabsContent value="apps">
        <ServerWorkloads serverId={server.id} initial={workloads} />
      </TabsContent>
      {network && (
        <TabsContent value="network">
          <NetworkTab
            serverId={server.id}
            teams={teams}
            hasOrigin={server.hasOrigin}
          />
        </TabsContent>
      )}
      {settingsOpened && (
        <TabsContent
          value="settings"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          <SettingsTab
            server={server}
            teams={teams}
            accessTeamIds={accessTeamIds}
            reading={host.reading}
            onReading={setReading}
            workloads={workloads}
            onSeeWorkloads={() => selectTab("apps")}
          />
        </TabsContent>
      )}
    </Tabs>
  );
}

function tabOf(requested: string | null): TabId {
  if (requested === "advanced") return "settings";
  return (TABS as readonly string[]).includes(requested ?? "")
    ? (requested as TabId)
    : "overview";
}

function accessLabel(
  t: ReturnType<typeof useTranslations<"servers">>,
  server: ServerSummary,
  teams: TeamOption[],
  ids: string[],
): string {
  if (server.allTeams) return t("teamAccess.allTeams");
  const names = teams.filter((x) => ids.includes(x.id)).map((x) => x.name);
  return names.length <= 2
    ? names.join(", ") || t("tabs.noTeam")
    : t("list.teamCount", { count: names.length });
}

/** What the machine is, read live from its agent once per visit. */
function useHostInfo(serverId: string): [HostReading, (r: Reading) => void] {
  const [reading, setReading] = React.useState<Reading | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await gqlAction<{ checkServerHostInfo: HostInfo }>(
      `mutation CheckServerHostInfo($id: ID!) {
        checkServerHostInfo(id: $id) { ${HOST_INFO_FIELDS} }
      }`,
      { id: serverId },
    );
    setLoading(false);
    if (!res.ok) {
      setError(res.error);
      setReading(null);
      return;
    }
    if (res.data)
      setReading({ info: res.data.checkServerHostInfo, readAt: Date.now() });
  }, [serverId]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return [{ reading, error, loading, retry: () => void load() }, setReading];
}

function TabBar({ apps, network }: { apps?: number; network: boolean }) {
  const t = useTranslations("servers.tabs");
  return (
    <UnderlineTabsList>
      <UnderlineTabsTrigger value="overview">
        {t("overview")}
      </UnderlineTabsTrigger>
      <UnderlineTabsTrigger value="apps">
        {t("apps")}
        {apps !== undefined && (
          <span className="text-muted-foreground tabular-nums">{apps}</span>
        )}
      </UnderlineTabsTrigger>
      {network && (
        <UnderlineTabsTrigger value="network">
          {t("network")}
        </UnderlineTabsTrigger>
      )}
      <UnderlineTabsTrigger value="settings">
        {t("settings")}
      </UnderlineTabsTrigger>
    </UnderlineTabsList>
  );
}

const PLACEHOLDER: ServerSummary = {
  id: "",
  name: "",
  ip: "",
  host: "",
  status: "online",
  cpuCores: 8,
  memoryMb: 16384,
  diskGb: 160,
  dockerVersion: "29.0.1",
  allTeams: true,
  deployConcurrency: 1,
  role: "everything",
  buildFallback: false,
  generatedAddressFamily: null,
  preferredAddress: null,
  isDeploHost: false,
  provisioning: false,
  agentVersion: AGENT_VERSION,
  expectedAgentVersion: AGENT_VERSION,
  agentReach: "usable",
  agentUpdate: null,
};

const LOADING_HOST: HostReading = {
  reading: null,
  error: null,
  loading: true,
  retry: () => {},
};

// The Overview is drawn with bones; other tabs show only their bar.
export function ServerDetailTabsSkeleton() {
  const t = useTranslations("servers.teamAccess");
  const active = tabOf(useSearchParams().get("tab"));
  return (
    <Tabs value={active} className="space-y-3">
      <TabBar network={active === "network"} />
      <TabsContent value="overview">
        <OverviewTab
          server={PLACEHOLDER}
          usage={null}
          workloads={[]}
          access={t("allTeams")}
          host={LOADING_HOST}
          onSeeAll={() => {}}
          loading
        />
      </TabsContent>
    </Tabs>
  );
}
