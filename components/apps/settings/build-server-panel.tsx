"use client";

import { LoadingText } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { Server } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { InfoTip } from "@/components/ui/info-tip";
import { FeatureRow } from "@/components/apps/settings/settings-shared";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BetaChip } from "@/components/shared/beta-chip";
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { gqlAction } from "@/lib/graphql-client";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";

export interface BuildServerChoice {
  id: string;
  name: string;
  hostArch: string;
  buildOnly: boolean;
  buildFallback: boolean;
  isDeploHost: boolean;
}

const AUTOMATIC = "__auto__";
const SELF = "__self__";

export function BuildServerPanel({
  appId,
  serverId,
  serverName,
  serverArch,
  buildServerId,
  buildFallback,
  choices,
}: {
  appId: string;
  serverId: string;
  serverName: string;
  serverArch: string;
  buildServerId: string | null;
  buildFallback: boolean;
  choices: BuildServerChoice[];
}) {
  const draft = useSavedDraft(
    {
      value:
        buildServerId === null
          ? AUTOMATIC
          : buildServerId === serverId
            ? SELF
            : buildServerId,
      fallback: buildFallback,
    },
    {
      anchor: "build-server",
      save: (next) =>
        gqlAction(
          `mutation($id: String!, $buildServerId: String, $buildFallback: Boolean) {
          setAppBuildServer(id: $id, buildServerId: $buildServerId, buildFallback: $buildFallback) { id }
        }`,
          {
            id: appId,
            buildServerId:
              next.value === AUTOMATIC
                ? null
                : next.value === SELF
                  ? serverId
                  : next.value,
            buildFallback: next.fallback,
          },
        ),
    },
  );
  const { value, fallback } = draft.value;

  const others = choices.filter((c) => c.id !== serverId);
  const compatible = (c: BuildServerChoice) =>
    c.hostArch !== "" && serverArch !== "" && c.hostArch === serverArch;
  const autoWouldUse = others.some((c) => c.buildOnly && compatible(c));
  const fallbackName = others
    .filter((c) => c.buildFallback && compatible(c) && c.id !== value)
    .sort((a, b) => Number(b.isDeploHost) - Number(a.isDeploHost))[0]?.name;

  const buildsElsewhere =
    value !== SELF && (value !== AUTOMATIC || autoWouldUse);

  return (
    <FeatureRow
      id="build-server"
      changed={draft.dirty}
      icon={Server}
      title="Build on"
      badge={<BetaChip />}
      info="Building on another server keeps the one that runs the app free of the load. Only a server with the same CPU architecture can build for it."
      docs="build.serversHowItWorks"
      description={
        <LoadingText>
          {value === SELF
            ? `Always builds on ${serverName}, where it runs.`
            : value === AUTOMATIC
              ? autoWouldUse
                ? "Uses a build server automatically."
                : `No build server in this fleet yet, so it builds on ${serverName}.`
              : `Builds on ${others.find((c) => c.id === value)?.name ?? value}, then runs on ${serverName}.`}
        </LoadingText>
      }
      control={
        <Select
          value={value}
          onValueChange={(v) => draft.set((d) => ({ ...d, value: v }))}
        >
          <SelectTrigger className="w-full shrink-0 sm:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTOMATIC}>Automatic</SelectItem>
            <SelectItem value={SELF}>
              {serverName} (this app&apos;s server)
            </SelectItem>
            {others.map((c) => (
              <SelectItem key={c.id} value={c.id} disabled={!compatible(c)}>
                <span className="flex items-center gap-2">
                  {c.name}
                  {!compatible(c) &&
                    (c.hostArch === "" || serverArch === ""
                      ? " - architecture unknown"
                      : ` - ${c.hostArch}, not ${serverArch}`)}
                  <ServerRoleHint isDeploHost={c.isDeploHost} />
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {buildsElsewhere && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2.5">
          <div className="space-y-0.5">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              Build somewhere else if that server is down
              <InfoTip
                content={
                  <>
                    Servers are marked as a build fallback in Settings →
                    Servers. The Deplo host is one until you say otherwise.
                  </>
                }
                docs="build.serversHowItWorks"
              />
            </p>
            <p className="text-xs text-muted-foreground">
              {fallback
                ? `A deploy still ships, building on ${fallbackName ?? serverName} instead.`
                : `The deploy fails instead. Nothing else is asked to build.`}
            </p>
          </div>
          <Switch
            checked={fallback}
            onCheckedChange={(v) => draft.set((d) => ({ ...d, fallback: v }))}
            aria-label="Build somewhere else if the build server is down"
          />
        </div>
      )}
    </FeatureRow>
  );
}
