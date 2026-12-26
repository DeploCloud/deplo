"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";
import {
  Cable,
  CircleFadingArrowUp,
  Globe,
  Palette,
  Puzzle,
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
  InstanceFactsCard,
  InstanceFactsSkeleton,
  type DiagnosticHost,
} from "@/components/settings/instance-facts-card";
import { LogsRetentionCard } from "@/components/settings/logs-retention-card";
import { NetworkLogDaysRows } from "@/components/settings/network-log-days-rows";
import { GeneratedZoneRow } from "@/components/settings/generated-zone-row";
import {
  InstanceEmailRow,
  type InstanceEmailDraft,
} from "@/components/settings/instance-email-row";
import { DefaultLanguageRow } from "@/components/settings/language-select";
import { HistoryRetentionDrawer } from "@/components/settings/history-retention-drawer";
import { UsageReportCard } from "@/components/settings/usage-report-card";
import { SecurityUpdatesCard } from "@/components/settings/security-updates-card";
import { ExperimentalFeaturesRow } from "@/components/settings/experimental-features-row";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import type { ExperimentalFeaturesState } from "@/lib/data/experimental-features/settings";
import {
  InstanceOwnerRow,
  type OwnerCandidate,
} from "@/components/settings/instance-owner-card";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import type { NetworkLogDays } from "@/lib/data/hosting/server-setup";
import { leavePage } from "@/components/apps/unsaved-changes-guard";
import { PanelAccessCard, PanelAccessSkeleton } from "./panel-access-card";
import { SettingCard } from "./setting-item";
import {
  UPDATE_PREFS_ID,
  UpdatePrefsCard,
  UpdatePrefsSkeleton,
} from "@/components/settings/update-prefs";
import { DeploAboutDialog } from "@/components/settings/deplo-about-dialog";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";
import {
  MigrationsTab,
  MigrationsTabSkeleton,
  type MigrationsTabData,
} from "@/components/settings/migrations/migrations-tab";
import { aboutOpen, tabOf } from "./tabs";
import {
  BrandingSkeleton,
  BrandingTab,
  type BrandingDraft,
} from "@/components/settings/branding/branding-tab";
import { shownVersion } from "@/components/settings/deplo-about-dialog";
import { ExtensionsTab } from "@/components/settings/extensions/extensions-tab";
import { ExtensionsSkeleton } from "@/components/settings/extensions/extension-list";

export function DeploSettingsPanel({
  settings,
  viewerIsOwner,
  viewerTwoFactorEnabled,
  ownerCandidates,
  ownerAvatarUrl,
  fleet,
  hosts,
  security,
  developerMode,
  experimentalFeatures,
  migrations,
  branding,
  email,
  extensionMaxBytes,
  profile = "standard",
  networkLogDays = null,
}: {
  profile?: "standard" | "hosting";
  /** Null outside a hosting Deplo, whose servers alone keep these logs. */
  networkLogDays?: NetworkLogDays | null;
  branding: BrandingDraft | null;
  extensionMaxBytes: number;
  email: InstanceEmailDraft;
  developerMode: DeveloperMode;
  experimentalFeatures: ExperimentalFeaturesState;
  migrations: MigrationsTabData;
  security: SecurityUpdatesStatus;
  settings: InstanceSettings;
  viewerIsOwner: boolean;
  viewerTwoFactorEnabled: boolean;
  ownerCandidates: OwnerCandidate[];
  ownerAvatarUrl: string | null;
  fleet: FleetSummary;
  hosts: DiagnosticHost[];
}) {
  const t = useTranslations("platform");
  const params = useSearchParams();
  const extensions = experimentalFeatures.enabled;
  const active = tabOf(params.get("tab"), { extensions });
  // "move" opened Move this Deplo when Migrations was a page of its own.
  const [openOutbound] = React.useState(() => params.get("view") === "move");
  // Mounted on first visit, then kept: unmounting the wizard abandons a migration being set up.
  const [migrationsSeen, setMigrationsSeen] = React.useState(
    active === "migrations",
  );
  if (active === "migrations" && !migrationsSeen) setMigrationsSeen(true);

  function selectTab(tab: string, hash?: string) {
    const next = new URLSearchParams(params.toString());
    next.delete("view");
    // The migration wizard keeps its step in the address; the other tabs have none.
    if (tab !== "migrations") next.delete("step");
    if (tab === "updates") next.delete("tab");
    else next.set("tab", tab);
    const s = next.toString();
    window.history.replaceState(
      null,
      "",
      (s ? `?${s}` : window.location.pathname) + (hash ? `#${hash}` : ""),
    );
  }

  return (
    // The tab left behind unmounts, and its unsaved changes with it.
    <Tabs
      value={active}
      onValueChange={(tab) => leavePage(() => selectTab(tab))}
      className="space-y-3"
    >
      <TabBar branding={branding != null} extensions={extensions} />

      <TabsContent
        value="updates"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        <DeploUpdatesTab
          active={active === "updates"}
          version={settings.version}
          fleet={fleet}
          developerMode={developerMode}
          onChangePrefs={() => selectTab("general", UPDATE_PREFS_ID)}
        />
      </TabsContent>

      <TabsContent value="general">
        <GeneralLayout
          side={
            <InstanceFactsCard
              facts={{
                version: settings.version,
                panelUrl: settings.panelUrl,
                panelUrlSource: t(`address.source.${settings.panelUrlSource}`),
                deploHostName: settings.deploHostName,
                expectedAgentVersion: fleet.expected,
                hosts,
                profile,
              }}
              owner={
                <InstanceOwnerRow
                  ownerName={settings.ownerName}
                  ownerAvatarUrl={ownerAvatarUrl}
                  viewerIsOwner={viewerIsOwner}
                  viewerTwoFactorEnabled={viewerTwoFactorEnabled}
                  candidates={ownerCandidates}
                />
              }
            />
          }
        >
          <PanelAccessCard settings={settings} />
          <UpdatePrefsCard developer={developerMode} />
          <SettingCard title={t("general.instance")}>
            <DefaultLanguageRow locale={settings.defaultLocale} />
            <GeneratedZoneRow zone={settings.generatedDomainZone} />
            <InstanceEmailRow email={email} />
            <LogsRetentionCard logMaxDays={settings.logMaxDays} />
            {networkLogDays && <NetworkLogDaysRows days={networkLogDays} />}
            <SecurityUpdatesCard status={security} />
            <UsageReportCard
              enabled={settings.usageReportsEnabled}
              forcedOff={settings.usageReportsForcedOff}
              lastSentAt={settings.usageReportLastSentAt}
            />
            <ExperimentalFeaturesRow
              experimentalFeatures={experimentalFeatures}
            />
            <HistoryRetentionDrawer
              deploymentsKept={settings.deploymentsKept}
              activityKeepDays={settings.activityKeepDays}
            />
          </SettingCard>
        </GeneralLayout>
      </TabsContent>

      {branding && (
        <TabsContent value="branding">
          <BrandingTab branding={branding} />
        </TabsContent>
      )}

      {migrationsSeen && (
        <TabsContent
          value="migrations"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          <MigrationsTab data={migrations} openOutbound={openOutbound} />
        </TabsContent>
      )}

      {extensions && (
        <TabsContent value="extensions">
          <ExtensionsTab maxBytes={extensionMaxBytes} />
        </TabsContent>
      )}
    </Tabs>
  );
}

function GeneralLayout({
  side,
  children,
}: {
  side: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
      <div className="min-w-0 space-y-4">{children}</div>
      <div className="lg:sticky lg:top-20">{side}</div>
    </div>
  );
}

function TabBar({
  branding,
  extensions,
}: {
  branding: boolean;
  extensions: boolean;
}) {
  const t = useTranslations("platform.tabs");
  return (
    <UnderlineTabsList>
      <UnderlineTabsTrigger value="updates">
        <CircleFadingArrowUp className="size-4" />
        {t("updates")}
      </UnderlineTabsTrigger>
      <UnderlineTabsTrigger value="general">
        <Globe className="size-4" />
        {t("general")}
      </UnderlineTabsTrigger>
      {branding && (
        <UnderlineTabsTrigger value="branding">
          <Palette className="size-4" />
          {t("branding")}
        </UnderlineTabsTrigger>
      )}
      <UnderlineTabsTrigger value="migrations">
        <Cable className="size-4" />
        {t("migrations")}
        <BetaChip />
      </UnderlineTabsTrigger>
      {extensions && (
        <UnderlineTabsTrigger value="extensions">
          <Puzzle className="size-4" />
          {t("extensions")}
          <BetaChip />
        </UnderlineTabsTrigger>
      )}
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
  const t = useTranslations("platform.header");
  const nav = useTranslations("shell.nav.label");
  const tShared = useTranslations("shared");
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
        title={nav("instance")}
        description={
          <>
            <span className="font-mono">{shownVersion(version)}</span>
            {version.startsWith("0.") ? (
              <Badge variant="secondary" className="ml-2 align-middle">
                {tShared("beta")}
              </Badge>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ml-1.5 cursor-pointer font-medium text-foreground underline underline-offset-2 hover:no-underline"
            >
              {t("about")}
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

export function DeploSettingsPanelSkeleton() {
  // A skeleton cannot know the switch: a link to Extensions shows its tab.
  const active = tabOf(useSearchParams().get("tab"), { extensions: true });
  return (
    <Tabs value={active} className="space-y-3">
      <TabBar branding extensions={active === "extensions"} />
      <TabsContent value="updates">
        <UpdatesSkeleton />
      </TabsContent>
      <TabsContent value="general">
        <GeneralLayout side={<InstanceFactsSkeleton />}>
          <PanelAccessSkeleton />
          <UpdatePrefsSkeleton />
        </GeneralLayout>
      </TabsContent>
      <TabsContent value="branding">
        <BrandingSkeleton />
      </TabsContent>
      <TabsContent value="migrations">
        <MigrationsTabSkeleton />
      </TabsContent>
      <TabsContent value="extensions">
        <ExtensionsSkeleton />
      </TabsContent>
    </Tabs>
  );
}
