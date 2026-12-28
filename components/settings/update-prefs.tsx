"use client";

import * as React from "react";
import { FlaskConical, GitBranch } from "lucide-react";
import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { Bone } from "@/components/ui/skeleton";
import {
  SegmentedTabsList,
  SegmentedTabsTrigger,
  Tabs,
} from "@/components/ui/tabs";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import {
  SettingCard,
  SettingItem,
} from "@/components/settings/deplo-settings-panel/setting-item";
import {
  AutoUpdateRow,
  AutoUpdateRowSkeleton,
  type AutoUpdateStatus,
} from "@/components/settings/auto-update-row";
import { gqlAction } from "@/lib/graphql-client";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";

export type Channel = "stable" | "canary" | "developer";
type Step = { canary: boolean } | { developer: boolean };

function useChannelRow() {
  const t = useTranslations("platform.prefs");
  return {
    icon: FlaskConical,
    title: t("channel"),
    info: t("channelInfo"),
    docs: "upgrade.canary",
  } as const;
}

// Developer mode needs canary releases on, so it goes off first and on last.
export function channelSteps(from: Channel, to: Channel): Step[] {
  const steps: Step[] = [];
  if (from === "developer" && to !== "developer")
    steps.push({ developer: false });
  if ((from === "stable") !== (to === "stable"))
    steps.push({ canary: to !== "stable" });
  if (to === "developer" && from !== "developer")
    steps.push({ developer: true });
  return steps;
}

const SET_CANARY = /* GraphQL */ `
  mutation SetCanaryReleases($enabled: Boolean!) {
    setCanaryReleases(enabled: $enabled) {
      canary
    }
  }
`;
const SET_DEVELOPER = /* GraphQL */ `
  mutation SetDeveloperMode($enabled: Boolean!) {
    setDeveloperMode(enabled: $enabled) {
      enabled
    }
  }
`;

type Prefs = {
  canary: boolean;
  updateAvailable: boolean;
  next: string | null;
  dev: { sha: string; blocked: string | null } | null;
  automatic: AutoUpdateStatus | null;
};

const QUERY = /* GraphQL */ `
  query DeploUpdateSettings {
    updateInfo {
      canary
      updateAvailable
      next
      dev {
        sha
        blocked
      }
      automatic {
        enabled
        blockedBy
        prerelease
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

const offered = ({ updateAvailable, next, dev }: Prefs) =>
  dev && !dev.blocked ? dev.sha.slice(0, 7) : updateAvailable ? next : null;

export const UPDATE_PREFS_ID = "update-prefs";

export function UpdatePrefsCard({ developer }: { developer: DeveloperMode }) {
  const t = useTranslations("platform.tabs");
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

  // Updates' Change and the sidebar tip land here by the address's hash.
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (window.location.hash === `#${UPDATE_PREFS_ID}`)
      ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <div ref={ref} id={UPDATE_PREFS_ID} className="scroll-mt-20">
      {!info && !error ? (
        <UpdatePrefsSkeleton />
      ) : (
        <SettingCard title={t("updates")}>
          {!info ? (
            <p className="p-4 text-sm text-muted-foreground sm:px-5">{error}</p>
          ) : (
            <>
              {info.automatic && (
                <AutoUpdateRow
                  status={info.automatic}
                  next={offered(info)}
                  developerUnlocked={developer.unlocked}
                  onChanged={load}
                />
              )}
              <ChannelRow
                channel={
                  developer.enabled
                    ? "developer"
                    : info.canary
                      ? "canary"
                      : "stable"
                }
                developer={developer}
                onChanged={load}
              />
            </>
          )}
        </SettingCard>
      )}
    </div>
  );
}

export function UpdatePrefsSkeleton() {
  const t = useTranslations("platform.prefs");
  const tabs = useTranslations("platform.tabs");
  const row = useChannelRow();
  return (
    <SettingCard title={tabs("updates")}>
      <AutoUpdateRowSkeleton />
      <SettingItem
        {...row}
        description={<Bone>{t("channelLine.stable")}</Bone>}
        control={<ChannelPicker value="stable" developer={false} />}
      />
    </SettingCard>
  );
}

function ChannelRow({
  channel,
  developer,
  onChanged,
}: {
  channel: Channel;
  developer: DeveloperMode;
  onChanged: () => Promise<void> | void;
}) {
  const t = useTranslations("platform.prefs");
  const row = useChannelRow();
  const confirmCanary = useConfirmGate();
  const draft = useSavedDraft(channel, {
    anchor: "update-channel-row",
    save: async (to) => {
      if (channel === "stable" && !(await confirmCanary.ask())) return null;
      for (const step of channelSteps(channel, to)) {
        const res =
          "canary" in step
            ? await gqlAction(SET_CANARY, { enabled: step.canary })
            : await gqlAction(SET_DEVELOPER, { enabled: step.developer });
        if (!res.ok) return res;
      }
      await onChanged();
      return { ok: true };
    },
  });

  return (
    <>
      <SettingItem
        {...row}
        id="update-channel-row"
        changed={draft.dirty}
        description={t(`channelLine.${draft.value}`)}
        control={
          <ChannelPicker
            value={draft.value}
            developer={developer.unlocked}
            onChange={draft.set}
          />
        }
      >
        <ConfirmAction
          {...confirmCanary.confirmProps}
          title={t("canaryTitle")}
          description={t.rich("canaryBody", {
            product: "Deplo",
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={t("canaryConsequence")}
          confirmLabel={t("canaryConfirm")}
        />
      </SettingItem>
      {developer.enabled && draft.value === "developer" && (
        <BranchRow initial={developer.branch} />
      )}
    </>
  );
}

// Developer is offered only once developer mode was unlocked: ten clicks on the About version do it.
function ChannelPicker({
  value,
  developer,
  onChange,
}: {
  value: Channel;
  developer: boolean;
  onChange?: (c: Channel) => void;
}) {
  const t = useTranslations("platform.prefs");
  return (
    <Tabs value={value} onValueChange={(v) => onChange?.(v as Channel)}>
      <SegmentedTabsList aria-label={t("channel")} className="w-auto">
        <SegmentedTabsTrigger value="stable" disabled={!onChange}>
          {t("channelName.stable")}
        </SegmentedTabsTrigger>
        <SegmentedTabsTrigger value="canary" disabled={!onChange}>
          {t("channelName.canary")}
        </SegmentedTabsTrigger>
        {developer && (
          <SegmentedTabsTrigger value="developer">
            {t("channelName.developer")}
          </SegmentedTabsTrigger>
        )}
      </SegmentedTabsList>
    </Tabs>
  );
}

function BranchRow({ initial }: { initial: string }) {
  const t = useTranslations("platform.prefs.branch");
  const branch = useSavedDraft(initial, {
    anchor: "developer-mode-branch-row",
    problem: (v) => (v.trim() ? null : t("required")),
    save: (v) =>
      gqlAction(
        /* GraphQL */ `
          mutation SetDeveloperModeBranch($branch: String!) {
            setDeveloperModeBranch(branch: $branch) {
              branch
            }
          }
        `,
        { branch: v.trim() },
      ),
  });
  return (
    <SettingItem
      id="developer-mode-branch-row"
      changed={branch.dirty}
      icon={GitBranch}
      title={t("title")}
      htmlFor="developer-mode-branch"
      info={t("info")}
      description={t("description", { product: "Deplo" })}
      control={
        <Input
          id="developer-mode-branch"
          value={branch.value}
          onChange={(e) => branch.set(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          className="w-48 font-mono"
        />
      }
    />
  );
}
