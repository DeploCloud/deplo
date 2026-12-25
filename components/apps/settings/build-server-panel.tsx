"use client";

import { LoadingText } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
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
import { ServerRoleHint } from "@/components/shared/server-role-hint";
import { useServerChoice } from "@/components/teams/team-plan";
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
  const t = useTranslations("appSettings.buildServer");
  const tn = useTranslations("newApp");
  const serverChoice = useServerChoice();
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
          `mutation($id: ID!, $buildServerId: ID, $buildFallback: Boolean) {
          updateAppSettings(id: $id, input: { buildServerId: $buildServerId, buildFallback: $buildFallback }) { id }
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
      title={tn("advanced.buildOn")}
      info={t("info")}
      docs="build.serversHowItWorks"
      description={
        <LoadingText>
          {value === SELF
            ? t("always", { server: serverName })
            : value === AUTOMATIC
              ? autoWouldUse
                ? t("auto")
                : t("noBuildServer", { server: serverName })
              : t("elsewhere", {
                  builder: others.find((c) => c.id === value)?.name ?? value,
                  server: serverName,
                })}
        </LoadingText>
      }
      control={
        serverChoice && (
          <Select
            value={value}
            onValueChange={(v) => draft.set((d) => ({ ...d, value: v }))}
          >
            <SelectTrigger className="w-full shrink-0 sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTOMATIC}>{tn("automatic")}</SelectItem>
              <SelectItem value={SELF}>
                {t("self", { server: serverName })}
              </SelectItem>
              {others.map((c) => (
                <SelectItem key={c.id} value={c.id} disabled={!compatible(c)}>
                  <span className="flex items-center gap-2">
                    {c.name}
                    {!compatible(c) &&
                      ` - ${
                        c.hostArch === "" || serverArch === ""
                          ? t("archUnknown")
                          : t("archMismatch", { arch: c.hostArch, serverArch })
                      }`}
                    <ServerRoleHint isDeploHost={c.isDeploHost} />
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
    >
      {buildsElsewhere && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-surface px-3 py-2.5">
          <div className="space-y-0.5">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              {t("fallback")}
              <InfoTip
                content={t("fallbackInfo")}
                docs="build.serversHowItWorks"
              />
            </p>
            <p className="text-xs text-muted-foreground">
              {fallback
                ? t("fallbackOn", { server: fallbackName ?? serverName })
                : t("fallbackOff")}
            </p>
          </div>
          <Switch
            checked={fallback}
            onCheckedChange={(v) => draft.set((d) => ({ ...d, fallback: v }))}
            aria-label={t("fallbackLabel")}
          />
        </div>
      )}
    </FeatureRow>
  );
}
