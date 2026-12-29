"use client";

import * as React from "react";
import { GitBranch } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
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
import { AnimatedHeight } from "@/components/shared/animated-height";
import { StackField } from "@/components/settings/deplo-settings-panel/general-parts";
import {
  AutoUpdateRow,
  AutoUpdateRowPending,
  type AutoUpdateStatus,
} from "@/components/settings/updates/auto-update-row";
import { gqlAction } from "@/lib/graphql-client";
import type { DeveloperMode } from "@/lib/data/developer-mode/settings";

type Channel = "stable" | "canary" | "developer";
type Step = { canary: boolean } | { developer: boolean };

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
  updateAvailable: boolean;
  next: string | null;
  dev: { sha: string; blocked: string | null } | null;
  automatic: AutoUpdateStatus | null;
};

const QUERY = /* GraphQL */ `
  query DeploUpdateSettings {
    updateInfo {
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

/** What the updates are set to do, read again after each change to them. */
export function useUpdatePrefs() {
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

  return { info, error, load };
}

export function AutoUpdates({
  prefs: { info, error, load },
}: {
  prefs: ReturnType<typeof useUpdatePrefs>;
}) {
  if (!info) return <AutoUpdateRowPending error={error} />;
  if (!info.automatic) return null;
  return (
    <AutoUpdateRow
      status={info.automatic}
      next={offered(info)}
      onChanged={load}
    />
  );
}

export function UpdateChannelField({
  channel,
  developer,
  onChanged,
}: {
  channel: Channel;
  developer: DeveloperMode;
  onChanged: () => Promise<void> | void;
}) {
  const t = useTranslations("platform.prefs");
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

  // Updates' Change and the sidebar tip land here by the address's hash.
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (window.location.hash === `#${UPDATE_PREFS_ID}`)
      ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  return (
    <div ref={ref} id={UPDATE_PREFS_ID} className="scroll-mt-20">
      <AnimatedHeight scroll={false} className="space-y-4">
        <StackField
          id="update-channel-row"
          changed={draft.dirty}
          title={t("channel")}
          info={<ChannelsTip developer={developer.unlocked} />}
          docs="upgrade.canary"
        >
          <ChannelPicker
            value={draft.value}
            developer={developer.unlocked}
            onChange={draft.set}
          />
        </StackField>
        {developer.enabled && draft.value === "developer" && (
          <BranchField initial={developer.branch} />
        )}
      </AnimatedHeight>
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
    </div>
  );
}

const CHANNELS = ["stable", "canary", "developer"] as const;
const channelsShown = (developer: boolean) =>
  CHANNELS.filter((c) => developer || c !== "developer");

function ChannelsTip({ developer }: { developer: boolean }) {
  const t = useTranslations("platform.prefs");
  return channelsShown(developer).map((c) => (
    <span key={c} className="block">
      <strong>{t(`channelName.${c}`)}</strong> {t(`channelLine.${c}`)}
    </span>
  ));
}

// Developer is offered only once developer mode was unlocked: ten clicks on the About version do it.
function ChannelPicker({
  value,
  developer,
  onChange,
}: {
  value: Channel;
  developer: boolean;
  onChange: (c: Channel) => void;
}) {
  const t = useTranslations("platform.prefs");
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as Channel)}>
      <SegmentedTabsList aria-label={t("channel")}>
        {channelsShown(developer).map((c) => (
          <SegmentedTabsTrigger key={c} value={c} className="h-9">
            {t(`channelName.${c}`)}
          </SegmentedTabsTrigger>
        ))}
      </SegmentedTabsList>
    </Tabs>
  );
}

function BranchField({ initial }: { initial: string }) {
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
    <StackField
      id="developer-mode-branch-row"
      changed={branch.dirty}
      title={t("title")}
      htmlFor="developer-mode-branch"
      info={
        <>
          {t("description", { product: "Deplo" })} {t("info")}
        </>
      }
    >
      <div className="relative">
        <GitBranch className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
        <Input
          id="developer-mode-branch"
          value={branch.value}
          onChange={(e) => branch.set(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          className="h-11 ps-10 font-mono"
        />
      </div>
    </StackField>
  );
}
