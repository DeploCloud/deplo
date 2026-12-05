"use client";

import * as React from "react";
import { CircleFadingArrowUp } from "lucide-react";

import { SettingGroup } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  AutoUpdateRow,
  AutoUpdateRowSkeleton,
  type AutoUpdateStatus,
} from "@/components/settings/auto-update-row";
import {
  CanaryReleasesRow,
  CanaryReleasesRowSkeleton,
} from "@/components/settings/canary-releases-row";
import { gqlAction } from "@/lib/graphql-client";

type Prefs = {
  canary: boolean;
  updateAvailable: boolean;
  next: string | null;
  automatic: AutoUpdateStatus | null;
};

const QUERY = /* GraphQL */ `
  query DeploUpdateSettings {
    updateInfo {
      canary
      updateAvailable
      next
      automatic {
        enabled
        blockedBy
        hour
        timezone
        timezoneSource
        installsAt
        nextCheckAt
        heldReason
        postponedUntil
        postponedBy
        postponedTimes
      }
    }
  }
`;

export function UpdateSettingsGroup() {
  const [info, setInfo] = React.useState<Prefs | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const res = await gqlAction<{ updateInfo: Prefs | null }>(QUERY);
    if (!res.ok) return setError(res.error);
    setError(null);
    setInfo(res.data?.updateInfo ?? null);
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <SettingGroup icon={CircleFadingArrowUp} title="Updates">
      {error ? (
        <p className="p-4 text-sm text-muted-foreground sm:px-5">{error}</p>
      ) : info ? (
        <>
          {info.automatic && (
            <AutoUpdateRow
              status={info.automatic}
              next={info.updateAvailable ? info.next : null}
              onChanged={load}
            />
          )}
          <CanaryReleasesRow enabled={info.canary} onChanged={load} />
        </>
      ) : (
        <>
          <AutoUpdateRowSkeleton />
          <CanaryReleasesRowSkeleton />
        </>
      )}
    </SettingGroup>
  );
}
