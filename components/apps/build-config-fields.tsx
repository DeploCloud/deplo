"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import {
  BuildMethodFields,
  RailpackOptions,
} from "@/components/apps/build-method-fields";
import { NodeVersionInput } from "@/components/apps/node-version-input";
import {
  buildsWithRailpack,
  methodChoice,
  withMethodChoice,
} from "@/lib/apps/build-method";
import type { BuildConfig, BuildMethodSettings } from "@/lib/types/build";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";

export function BuildConfigFields({
  build,
  onBuildChange,
  commands = true,
}: {
  build: BuildConfig;
  onBuildChange: (next: BuildConfig) => void;
  commands?: boolean;
}) {
  const t = useTranslations("newApp.buildConfig");
  function setBuild(updater: (b: BuildConfig) => BuildConfig) {
    onBuildChange(updater(build));
  }

  function patchMethodSettings(patch: Partial<BuildMethodSettings>) {
    setBuild((b) => ({
      ...b,
      methodSettings: { ...b.methodSettings, ...patch },
    }));
  }

  const method = methodChoice(build);
  const railpack = buildsWithRailpack(method);
  // A compose stack's port is the routed service's, not one for the whole app.
  const showPort = method !== "compose";

  const [portDraft, setPortDraft] = React.useState<string | null>(null);
  const portText = portDraft ?? String(build.port);

  function onPortChange(text: string) {
    setPortDraft(text);
    const n = Number(text);
    if (text.trim() !== "" && Number.isInteger(n) && n > 0) {
      setBuild((b) => ({ ...b, port: n }));
    }
  }

  function onPortBlur() {
    setPortDraft(null);
  }

  return (
    <div className="space-y-5">
      <FieldGroup title={t("method")} first>
        <BuildMethodFields
          method={method}
          settings={build.methodSettings}
          onMethodChange={(m) => setBuild((b) => withMethodChoice(b, m))}
          onSettingsChange={patchMethodSettings}
        />
        <RailpackOptions
          method={method}
          settings={build.methodSettings}
          onMethodChange={(m) => setBuild((b) => withMethodChoice(b, m))}
          onSettingsChange={patchMethodSettings}
        />
      </FieldGroup>

      {commands && railpack && (
        <FieldGroup title={t("commands")} hint={t("commandsHint")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <FieldLabel info={t("buildCommandInfo")} docs="build.fields">
                {t("buildCommand")}
              </FieldLabel>
              <Input
                className="font-mono text-xs"
                placeholder={t("autoDetected")}
                value={build.buildCommand ?? ""}
                onChange={(e) =>
                  setBuild((b) => ({ ...b, buildCommand: e.target.value }))
                }
              />
            </div>

            <div className="space-y-2">
              <FieldLabel info={t("startCommandInfo")} docs="build.fields">
                {t("startCommand")}
              </FieldLabel>
              <Input
                className="font-mono text-xs"
                placeholder={t("autoDetected")}
                value={build.startCommand ?? ""}
                onChange={(e) =>
                  setBuild((b) => ({ ...b, startCommand: e.target.value }))
                }
              />
            </div>
          </div>
        </FieldGroup>
      )}

      {(railpack || showPort) && (
        <FieldGroup title={t("runtime")}>
          <div className="grid gap-4 sm:grid-cols-2">
            {railpack && (
              <div className="space-y-2">
                <FieldLabel info={t("nodeVersionInfo")} docs="build.fields">
                  {t("nodeVersion")}
                </FieldLabel>
                <NodeVersionInput
                  value={build.runtimeVersion}
                  onChange={(v) =>
                    setBuild((b) => ({ ...b, runtimeVersion: v }))
                  }
                  placeholder={t("nodeVersionPlaceholder")}
                />
              </div>
            )}

            {showPort && (
              <div className="space-y-2">
                <FieldLabel info={t("portInfo")} docs="build.port">
                  {t("containerPort")}
                </FieldLabel>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={portText}
                  onChange={(e) => onPortChange(e.target.value)}
                  onBlur={onPortBlur}
                />
              </div>
            )}
          </div>
        </FieldGroup>
      )}
    </div>
  );
}

function FieldGroup({
  title,
  hint,
  first,
  children,
}: {
  title: string;
  hint?: string;
  first?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={first ? "space-y-3" : "space-y-3 border-t border-border pt-5"}
    >
      <p className={cn("flex w-fit items-center gap-1.5", titleClass.group)}>
        {title}
        {hint && <InfoTip content={hint} />}
      </p>
      {children}
    </div>
  );
}
