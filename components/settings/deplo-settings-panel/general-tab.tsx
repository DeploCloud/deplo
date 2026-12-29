"use client";

import { DefaultLanguageRow } from "@/components/settings/language-select";
import { BetaFeatureToggles } from "@/components/settings/beta-features-row";
import { GeneratedZoneRow } from "@/components/settings/generated-zone-row";
import {
  InstanceEmailRow,
  type InstanceEmailDraft,
} from "@/components/settings/instance-email-row";
import { RetentionStrip } from "@/components/settings/retention-strip";
import {
  AutoUpdates,
  UpdateChannelField,
  useUpdatePrefs,
} from "@/components/settings/updates/update-prefs";
import { UsageReportCard } from "@/components/settings/usage-report-card";
import { Skeleton } from "@/components/ui/skeleton";
import type { BetaFeature } from "@/lib/data/beta-features/settings";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";
import type { NetworkLogDays } from "@/lib/data/hosting/server-setup";
import type { InstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { PanelAccessCard } from "./panel-access-card";

const LAYOUT =
  "grid items-start gap-8 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] xl:gap-14";
// No row gap: the email details are a row of their own that is there only while open.
const FIELDS = "grid gap-x-4 max-sm:space-y-4 sm:grid-cols-3";
const TOGGLES = "grid gap-x-10 gap-y-2 sm:grid-cols-2";

export function GeneralTab({
  settings,
  email,
  canary,
  developer,
  betaFeatures,
  networkLogDays,
}: {
  settings: InstanceSettings;
  email: InstanceEmailDraft;
  canary: boolean;
  developer: DeveloperMode;
  betaFeatures: BetaFeature[];
  networkLogDays: NetworkLogDays | null;
}) {
  const prefs = useUpdatePrefs();
  return (
    <div className={LAYOUT}>
      <PanelAccessCard settings={settings} />
      <div className="min-w-0 space-y-7">
        <div className={FIELDS}>
          <DefaultLanguageRow locale={settings.defaultLocale} />
          <InstanceEmailRow email={email} />
          <GeneratedZoneRow zone={settings.generatedDomainZone} />
        </div>
        <RetentionStrip settings={settings} networkLogDays={networkLogDays} />
        <UpdateChannelField
          channel={
            developer.enabled ? "developer" : canary ? "canary" : "stable"
          }
          developer={developer}
          onChanged={prefs.load}
        />
        <div className={TOGGLES}>
          <AutoUpdates prefs={prefs} />
          <BetaFeatureToggles features={betaFeatures} />
          <UsageReportCard
            enabled={settings.usageReportsEnabled}
            forcedOff={settings.usageReportsForcedOff}
          />
        </div>
      </div>
    </div>
  );
}

export function GeneralSkeleton() {
  return (
    <div className={LAYOUT} aria-busy>
      <Skeleton className="h-112 rounded-xl" />
      <div className="space-y-7">
        <div className={FIELDS}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-17 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-26 rounded-lg" />
        <Skeleton className="h-17 rounded-lg" />
        <div className={TOGGLES}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-9 rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  );
}
