"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";
import { Cable, CircleFadingArrowUp, Globe, Palette } from "lucide-react";

import {
  Tabs,
  TabsContent,
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@/components/ui/tabs";
import {
  DeploUpdatesTab,
  type FleetSummary,
  type UpdatesData,
} from "@/components/settings/updates/deplo-updates-tab";
import { UpdatesLoading } from "@/components/settings/updates/updates-loading";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import type { InstanceEmailDraft } from "@/components/settings/instance-email-row";
import type { BetaFeature } from "@/lib/data/beta-features/settings";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import type { NetworkLogDays } from "@/lib/data/origin/server-setup";
import { leavePage } from "@/components/apps/unsaved-changes-guard";
import { GeneralSkeleton, GeneralTab } from "./general-tab";
import { UPDATE_PREFS_ID } from "@/components/settings/updates/update-prefs";
import {
  DeploAboutDialog,
  shownVersion,
  type AboutFacts,
} from "@/components/settings/deplo-about-dialog";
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

export function DeploSettingsPanel({
  settings,
  fleet,
  updates,
  canary,
  developerMode,
  betaFeatures,
  migrations,
  branding,
  email,
  networkLogDays = null,
}: {
  /** Null outside a Deplo with Origin, whose servers alone keep these logs. */
  networkLogDays?: NetworkLogDays | null;
  branding: BrandingDraft | null;
  email: InstanceEmailDraft;
  developerMode: DeveloperMode;
  betaFeatures: BetaFeature[];
  migrations: MigrationsTabData;
  settings: InstanceSettings;
  fleet: FleetSummary;
  updates: UpdatesData | null;
  canary: boolean;
}) {
  const params = useSearchParams();
  const active = tabOf(params.get("tab"));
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
      <TabBar branding={branding != null} />

      <TabsContent
        value="updates"
        forceMount
        className="data-[state=inactive]:hidden"
      >
        <DeploUpdatesTab
          active={active === "updates"}
          version={settings.version}
          fleet={fleet}
          saved={updates}
          onOpenGeneral={() => selectTab("general", UPDATE_PREFS_ID)}
        />
      </TabsContent>

      <TabsContent value="general">
        <GeneralTab
          settings={settings}
          email={email}
          canary={canary}
          developer={developerMode}
          betaFeatures={betaFeatures}
          networkLogDays={networkLogDays}
        />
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
    </Tabs>
  );
}

function TabBar({ branding }: { branding: boolean }) {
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
    </UnderlineTabsList>
  );
}

export function DeploSettingsHeader({
  version,
  developerMode,
  facts,
}: {
  version: string;
  // Absent while the page loads: About then waits for them.
  facts?: AboutFacts;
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
              <Badge variant="secondary" className="ms-2 align-middle">
                {tShared("beta")}
              </Badge>
            ) : null}
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ms-1.5 cursor-pointer font-medium text-foreground underline underline-offset-2 hover:no-underline"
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
        facts={facts}
      />
    </>
  );
}

export function DeploSettingsPanelSkeleton() {
  const active = tabOf(useSearchParams().get("tab"));
  return (
    <Tabs value={active} className="space-y-3">
      <TabBar branding />
      <TabsContent value="updates">
        <UpdatesLoading />
      </TabsContent>
      <TabsContent value="general">
        <GeneralSkeleton />
      </TabsContent>
      <TabsContent value="branding">
        <BrandingSkeleton />
      </TabsContent>
      <TabsContent value="migrations">
        <MigrationsTabSkeleton />
      </TabsContent>
    </Tabs>
  );
}
