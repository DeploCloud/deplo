"use client";

import * as React from "react";
import {
  Cable,
  FlaskConical,
  GitPullRequest,
  Network,
  Timer,
} from "lucide-react";

import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { DocsLink } from "@/components/ui/docs-link";
import { ConfirmAction } from "@/components/shared/confirm-action";
import {
  useConfirmGate,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { gqlAction } from "@/lib/graphql-client";
import { EXPERIMENT_META, type ExperimentKey } from "@/lib/experiments";
import type { DocsTopic } from "@/lib/docs";
import type { ExperimentState } from "@/lib/data/experiments";

const ICON: Record<
  ExperimentKey,
  React.ComponentType<{ className?: string }>
> = {
  crons: Timer,
  pullRequests: GitPullRequest,
  clusters: Network,
  tunnels: Cable,
  canary: FlaskConical,
};

const DOCS: Record<ExperimentKey, DocsTopic> = {
  crons: "cron.overview",
  pullRequests: "previews.overview",
  clusters: "clusters.overview",
  tunnels: "panel.tunnel",
  canary: "upgrade.canary",
};

// What a pause stops. Clusters and tunnels never get here: they refuse while in use.
const PAUSE: Partial<Record<ExperimentKey, string>> = {
  crons: "No cron job runs until it is turned back on.",
  pullRequests:
    "New pull requests get no preview, and pushes no longer update the live ones.",
};

// Turning these on is the risky way, so they ask first.
const TURN_ON: Partial<
  Record<ExperimentKey, { description: React.ReactNode; consequence: string }>
> = {
  canary: {
    description: (
      <>
        From now on, <strong>every new version of Deplo</strong> shows up as an
        update, before it is marked stable.
      </>
    ),
    consequence:
      "Canary versions can be unstable and break the panel or a server's agent. Not recommended for production.",
  },
};

export function ExperimentsGroup({ states }: { states: ExperimentState[] }) {
  return (
    <section id="experiments" className="scroll-mt-24 space-y-3">
      <SettingsSection icon={FlaskConical} title="Experiments" />
      <p className="text-sm text-muted-foreground">
        Features that are still new. Turning one on offers it to every team.{" "}
        <DocsLink topic="instance.experiments" />
      </p>
      <Card className="divide-y divide-border">
        {states.map((s) => (
          <ExperimentRow key={s.key} initial={s} />
        ))}
      </Card>
    </section>
  );
}

function ExperimentRow({ initial }: { initial: ExperimentState }) {
  const [state, setState] = React.useState(initial);
  const confirmOff = useConfirmGate();
  const confirmOn = useConfirmGate();
  const { label, description } = EXPERIMENT_META[state.key];
  const turnOn = TURN_ON[state.key];
  const id = `experiment-${state.key}`;
  const locked = state.enabled && state.lockedOn != null;

  const draft = useSavedDraft(initial.enabled, {
    anchor: `${id}-row`,
    save: async (enabled) => {
      if (!enabled && state.usage && !(await confirmOff.ask())) return null;
      if (enabled && turnOn && !(await confirmOn.ask())) return null;
      const res = await gqlAction<{ setExperiment: ExperimentState }>(
        /* GraphQL */ `
          mutation SetExperiment($key: ExperimentKey!, $enabled: Boolean!) {
            setExperiment(key: $key, enabled: $enabled) {
              key
              enabled
              usage
              lockedOn
            }
          }
        `,
        { key: state.key, enabled },
      );
      if (res.ok && res.data) setState(res.data.setExperiment);
      return res;
    },
  });

  const control = (
    <div className="flex items-center gap-3">
      <span className="text-xs whitespace-nowrap text-muted-foreground">
        {state.usage ?? (state.key === "canary" ? null : "Not in use")}
      </span>
      <Switch
        id={id}
        checked={draft.value}
        disabled={locked}
        onCheckedChange={draft.set}
      />
    </div>
  );

  return (
    <SettingItem
      id={`${id}-row`}
      changed={draft.dirty}
      icon={ICON[state.key]}
      title={label}
      htmlFor={id}
      docs={DOCS[state.key]}
      description={description}
      control={
        locked ? (
          <SimpleTooltip content={state.lockedOn}>
            <span className="inline-flex">{control}</span>
          </SimpleTooltip>
        ) : (
          control
        )
      }
    >
      <ConfirmAction
        {...confirmOff.confirmProps}
        title={`Turn off ${label}?`}
        description={
          <>
            It is used by <strong>{state.usage}</strong>. Each keeps its own
            setting, so turning it back on picks up where it left off.
          </>
        }
        consequence={PAUSE[state.key]}
        confirmLabel="Turn off"
      />
      {turnOn && (
        <ConfirmAction
          {...confirmOn.confirmProps}
          title={`Turn on ${label}?`}
          description={turnOn.description}
          consequence={turnOn.consequence}
          confirmLabel={`Turn on ${label}`}
        />
      )}
    </SettingItem>
  );
}
