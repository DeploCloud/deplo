"use client";

import * as React from "react";
import { FlaskConical, GitBranch } from "lucide-react";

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

const CHANNEL_LINE: Record<Channel, string> = {
  stable: "Only stable versions show up as updates.",
  canary: "Every new version shows up, before it is marked stable.",
  developer: "The newest commits that pass every check show up too.",
};

const CHANNEL_ROW = {
  icon: FlaskConical,
  title: "Channel",
  info: "Canary versions come out before a version is marked stable. They never install automatically.",
  docs: "upgrade.canary",
} as const;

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

export const UPDATE_PREFS_ID = "update-prefs";

export function UpdatePrefsCard({ developer }: { developer: DeveloperMode }) {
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
        <SettingCard title="Updates">
          {!info ? (
            <p className="p-4 text-sm text-muted-foreground sm:px-5">{error}</p>
          ) : (
            <>
              {info.automatic && (
                <AutoUpdateRow
                  status={info.automatic}
                  next={info.updateAvailable ? info.next : null}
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
  return (
    <SettingCard title="Updates">
      <AutoUpdateRowSkeleton />
      <SettingItem
        {...CHANNEL_ROW}
        description={<Bone>{CHANNEL_LINE.stable}</Bone>}
        control={<ChannelPicker value="stable" developer={false} />}
      />
    </SettingCard>
  );
}

export const CHANNEL_NAME: Record<Channel, string> = {
  stable: "Stable",
  canary: "Canary",
  developer: "Developer",
};

function ChannelRow({
  channel,
  developer,
  onChanged,
}: {
  channel: Channel;
  developer: DeveloperMode;
  onChanged: () => Promise<void> | void;
}) {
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
        {...CHANNEL_ROW}
        id="update-channel-row"
        changed={draft.dirty}
        description={CHANNEL_LINE[draft.value]}
        control={
          <ChannelPicker
            value={draft.value}
            developer={developer.enabled}
            onChange={draft.set}
          />
        }
      >
        <ConfirmAction
          {...confirmCanary.confirmProps}
          title="Turn on canary releases?"
          description={
            <>
              From now on, <strong>every new version of Deplo</strong> shows up
              as an update, before it is marked stable.
            </>
          }
          consequence="Canary versions can be unstable and break the panel or a server's agent. Not recommended for production."
          confirmLabel="Turn on canary releases"
        />
      </SettingItem>
      {developer.enabled && draft.value === "developer" && (
        <BranchRow initial={developer.branch} />
      )}
    </>
  );
}

// Developer is offered only while developer mode is on: ten clicks on the About version turn it on.
function ChannelPicker({
  value,
  developer,
  onChange,
}: {
  value: Channel;
  developer: boolean;
  onChange?: (c: Channel) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange?.(v as Channel)}>
      <SegmentedTabsList aria-label="Channel" className="w-auto">
        <SegmentedTabsTrigger value="stable" disabled={!onChange}>
          Stable
        </SegmentedTabsTrigger>
        <SegmentedTabsTrigger value="canary" disabled={!onChange}>
          Canary
        </SegmentedTabsTrigger>
        {developer && (
          <SegmentedTabsTrigger value="developer">
            Developer
          </SegmentedTabsTrigger>
        )}
      </SegmentedTabsList>
    </Tabs>
  );
}

function BranchRow({ initial }: { initial: string }) {
  const branch = useSavedDraft(initial, {
    anchor: "developer-mode-branch-row",
    problem: (v) => (v.trim() ? null : "Name a branch."),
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
      title="Branch"
      htmlFor="developer-mode-branch"
      info="This server builds each commit itself, with up to 5 GB of memory. Automatic updates never install one."
      description="The branch of Deplo's repository its commits come from."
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
