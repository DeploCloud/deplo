"use client";

import * as React from "react";
import { useSearchParams } from "@/lib/nav";
import {
  Cable,
  CircleFadingArrowUp,
  Globe,
  LifeBuoy,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";

import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import {
  DeploUpdatesTab,
  UpdatesSkeleton,
  type FleetSummary,
} from "@/components/settings/deplo-updates-tab";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import {
  DeploDiagnosticsCard,
  type DiagnosticHost,
} from "@/components/settings/deplo-diagnostics-card";
import { LogsRetentionCard } from "@/components/settings/logs-retention-card";
import { UsageReportCard } from "@/components/settings/usage-report-card";
import { SecurityUpdatesCard } from "@/components/settings/security-updates-card";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import {
  InstanceOwnerCard,
  type OwnerCandidate,
} from "@/components/settings/instance-owner-card";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import {
  PanelAddressCard,
  PanelAddressCardSkeleton,
  SOURCE_LABEL,
} from "./panel-address-card";
import { PanelBackupAddressCard } from "./panel-backup-address-card";
import { PanelHttpCard } from "./panel-http-card";
import { PanelTunnelCard } from "./panel-tunnel-card";
import { CertificatesCard } from "./certificates-card";
import { SettingGroup } from "./setting-item";
import { DeploAboutDialog } from "@/components/settings/deplo-about-dialog";
import { ExperimentsGroup } from "@/components/settings/experiments-group";
import { DeveloperModeGroup } from "@/components/settings/developer-mode-group";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";
import {
  MigrationsTab,
  MigrationsTabSkeleton,
  type MigrationsTabData,
} from "@/components/settings/migrations/migrations-tab";
import type { ExperimentState } from "@/lib/data/experiments";
import { aboutOpen, tabOf } from "./tabs";
import { shownVersion } from "@/components/settings/deplo-about-dialog";

export function DeploSettingsPanel({
  settings,
  viewerIsOwner,
  viewerTwoFactorEnabled,
  ownerCandidates,
  fleet,
  hosts,
  security,
  experiments,
  developerMode,
  migrations,
}: {
  experiments: ExperimentState[];
  developerMode: DeveloperMode;
  migrations: MigrationsTabData;
  security: SecurityUpdatesStatus;
  settings: InstanceSettings;
  viewerIsOwner: boolean;
  viewerTwoFactorEnabled: boolean;
  ownerCandidates: OwnerCandidate[];
  fleet: FleetSummary;
  hosts: DiagnosticHost[];
}) {
  const canary = experiments.some((e) => e.key === "canary" && e.enabled);
  const params = useSearchParams();
  const active = tabOf(params.get("tab"));
  // "move" opened Move this Deplo when Migrations was a page of its own.
  const [openOutbound] = React.useState(() => params.get("view") === "move");
  // Mounted on first visit, then kept: unmounting the wizard abandons a migration being set up.
  const [migrationsSeen, setMigrationsSeen] = React.useState(
    active === "migrations",
  );
  if (active === "migrations" && !migrationsSeen) setMigrationsSeen(true);

  function selectTab(tab: string) {
    const next = new URLSearchParams(params.toString());
    next.delete("view");
    // The migration wizard keeps its step in the address; the other tabs have none.
    if (tab !== "migrations") next.delete("step");
    if (tab === "general") next.delete("tab");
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
      <TabBar />

      <TabsContent value="general">
        <div className="grid gap-4 lg:grid-cols-2">
          <PanelAddressCard settings={settings} />
          <CertificatesCard />
          <div className="lg:col-span-2">
            <InstanceOwnerCard
              ownerName={settings.ownerName}
              viewerIsOwner={viewerIsOwner}
              viewerTwoFactorEnabled={viewerTwoFactorEnabled}
              candidates={ownerCandidates}
            />
          </div>
        </div>
      </TabsContent>

      <TabsContent
        value="updates"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        <DeploUpdatesTab
          active={active === "updates"}
          version={settings.version}
          build={settings.build}
          canary={canary}
          devBranch={developerMode.enabled ? developerMode.branch : null}
          fleet={fleet}
        />
      </TabsContent>
      {migrationsSeen && (
        <TabsContent
          value="migrations"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          <MigrationsTab data={migrations} openOutbound={openOutbound} />
        </TabsContent>
      )}
      <TabsContent value="advanced" className="space-y-8">
        <SettingGroup icon={SlidersHorizontal} title="Instance">
          <LogsRetentionCard logMaxDays={settings.logMaxDays} />
        </SettingGroup>
        <SettingGroup icon={Globe} title="Panel access">
          <PanelBackupAddressCard settings={settings} />
          <PanelHttpCard />
          {experiments.find((e) => e.key === "tunnels")?.enabled && (
            <PanelTunnelCard settings={settings} />
          )}
        </SettingGroup>
        <SettingGroup icon={ShieldCheck} title="Privacy">
          <SecurityUpdatesCard status={security} />
          <UsageReportCard
            enabled={settings.usageReportsEnabled}
            forcedOff={settings.usageReportsForcedOff}
            lastSentAt={settings.usageReportLastSentAt}
          />
        </SettingGroup>
        <SettingGroup icon={LifeBuoy} title="Support">
          <DeploDiagnosticsCard
            version={settings.version}
            panelUrl={settings.panelUrl}
            panelUrlSource={SOURCE_LABEL[settings.panelUrlSource]}
            deploHostName={settings.deploHostName}
            expectedAgentVersion={fleet.expected}
            hosts={hosts}
          />
        </SettingGroup>
        <ExperimentsGroup states={experiments} />
        {developerMode.enabled && (
          <DeveloperModeGroup initial={developerMode} />
        )}
      </TabsContent>
    </Tabs>
  );
}

function TabBar() {
  return (
    <UnderlineTabsList>
      <UnderlineTabsTrigger value="general">
        <Globe className="size-4" />
        General
      </UnderlineTabsTrigger>
      <UnderlineTabsTrigger value="updates">
        <CircleFadingArrowUp className="size-4" />
        Updates
      </UnderlineTabsTrigger>
      <UnderlineTabsTrigger value="migrations">
        <Cable className="size-4" />
        Migrations
        <BetaChip />
      </UnderlineTabsTrigger>
      <UnderlineTabsTrigger value="advanced">
        <SlidersHorizontal className="size-4" />
        Advanced
      </UnderlineTabsTrigger>
    </UnderlineTabsList>
  );
}

export function DeploSettingsHeader({
  version,
  developerMode,
}: {
  version: string;
  // Absent while the page loads: the About version then counts no clicks.
  developerMode?: { canary: boolean; enabled: boolean };
}) {
  const open = aboutOpen(useSearchParams());
  const pushed = React.useRef(false);
  // Kept in the address so Back closes it and old About links open it.
  function setOpen(next: boolean) {
    if (!next && pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    const q = new URLSearchParams(window.location.search);
    if (next) q.set("view", "about");
    else {
      q.delete("view");
      q.delete("license");
      if (q.get("tab") === "about") q.delete("tab");
    }
    pushed.current = next;
    const s = q.toString();
    window.history[next ? "pushState" : "replaceState"](
      null,
      "",
      s ? `?${s}` : window.location.pathname,
    );
  }
  return (
    <>
      <PageHeader
        title="Deplo"
        description={
          <>
            <span className="font-mono">{shownVersion(version)}</span>
            {version.startsWith("0.") ? (
              <Badge variant="secondary" className="ml-2 align-middle">
                Beta
              </Badge>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ml-1.5 cursor-pointer font-medium text-foreground underline underline-offset-2 hover:no-underline"
            >
              About
            </button>
          </>
        }
      />
      <DeploAboutDialog
        open={open}
        onOpenChange={setOpen}
        developerMode={developerMode}
      />
    </>
  );
}

// Advanced stays blank until the page arrives.
export function DeploSettingsPanelSkeleton() {
  const active = tabOf(useSearchParams().get("tab"));
  return (
    <Tabs value={active} className="space-y-3">
      <TabBar />
      <TabsContent value="general">
        <div className="grid gap-4 lg:grid-cols-2">
          <PanelAddressCardSkeleton />
          <CertificatesCard loading />
          <div className="lg:col-span-2">
            <InstanceOwnerCard
              ownerName={null}
              viewerIsOwner={false}
              viewerTwoFactorEnabled={false}
              candidates={[]}
              loading
            />
          </div>
        </div>
      </TabsContent>
      <TabsContent value="updates">
        <UpdatesSkeleton />
      </TabsContent>
      <TabsContent value="migrations">
        <MigrationsTabSkeleton />
      </TabsContent>
    </Tabs>
  );
}
