"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Hammer } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FieldLabel, InfoTip } from "@/components/ui/info-tip";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { SettingsDrawer } from "@/components/shared/settings-drawer";
import {
  BuildMethodFields,
  RailpackOptions,
  TextField,
} from "@/components/apps/build-method-fields";
import { NodeVersionInput } from "@/components/apps/node-version-input";
import { ChangedDot } from "@/components/shared/save-bar/save-bar";
import { frameworkById } from "@/lib/apps/framework-catalog";
import {
  buildsWithRailpack,
  methodChoice,
  withMethodChoice,
} from "@/lib/apps/build-method";
import type {
  BuildConfig,
  BuildMethod,
  BuildMethodSettings,
} from "@/lib/types/build";

export function BuildOutputCard({
  build,
  onBuildChange,
  lastBuiltWith,
  framework,
  detectedFramework,
  onFrameworkChange,
  dirty,
}: {
  build: BuildConfig;
  onBuildChange: (next: BuildConfig) => void;
  lastBuiltWith: BuildMethod | null;
  framework: string | null;
  detectedFramework: string | null;
  onFrameworkChange: (id: string | null) => void;
  dirty: boolean;
}) {
  const t = useTranslations("appSettings.build");
  const tc = useTranslations("common");
  const tn = useTranslations("newApp");
  function setBuild(updater: (b: BuildConfig) => BuildConfig) {
    onBuildChange(updater(build));
  }

  const method = methodChoice(build);
  const railpack = buildsWithRailpack(method);
  // A compose stack's port is the routed service's, set per domain.
  const showPort = method !== "compose";

  // Empty is "work it out" (null), never the empty string that skips a step.
  function setCommand(
    key: "installCommand" | "buildCommand" | "startCommand" | "outputDirectory",
    value: string,
  ) {
    setBuild((b) => ({ ...b, [key]: value === "" ? null : value }));
  }

  const onMethodChange = (m: typeof method) =>
    setBuild((b) => withMethodChoice(b, m));
  const onSettingsChange = (patch: Partial<BuildMethodSettings>) =>
    setBuild((b) => ({
      ...b,
      methodSettings: { ...b.methodSettings, ...patch },
    }));

  const [portDraft, setPortDraft] = React.useState<string | null>(null);
  const portText = portDraft ?? String(build.port);

  function onPortChange(text: string) {
    setPortDraft(text);
    const n = Number(text);
    if (text.trim() !== "" && Number.isInteger(n) && n > 0)
      setBuild((b) => ({ ...b, port: n }));
  }

  function pickFramework(next: string | null) {
    const previousPort = frameworkById(framework)?.defaultPort ?? 3000;
    const nextPort = frameworkById(next ?? detectedFramework)?.defaultPort;
    if (nextPort && build.port === previousPort) {
      setPortDraft(null);
      setBuild((b) => ({ ...b, port: nextPort }));
    }
    onFrameworkChange(next);
  }

  const overrides = [
    build.installCommand && t("installCommand"),
    build.buildCommand && tn("buildConfig.buildCommand"),
    build.startCommand && tn("buildConfig.startCommand"),
    build.outputDirectory && t("outputDirectory"),
    build.runtimeVersion && `Node.js ${build.runtimeVersion}`,
    build.methodSettings.staticSinglePageApp && tn("buildMethod.spa"),
    method === "railpack" && "Railpack",
  ].filter(Boolean);

  return (
    <Card id="build-settings">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          <Hammer className="size-4 text-muted-foreground" />
          {t("title")}
          <InfoTip content={t("info")} docs="build.methods" />
          <ChangedDot show={dirty} />
        </CardTitle>
      </CardHeader>

      <CardContent>
        <AnimatedHeight className="space-y-4" scroll={false}>
          <BuildMethodFields
            method={method}
            settings={build.methodSettings}
            onMethodChange={onMethodChange}
            onSettingsChange={onSettingsChange}
            lastBuiltWith={lastBuiltWith}
            framework={framework}
            detectedFramework={detectedFramework}
            onFrameworkChange={pickFramework}
          >
            {showPort && (
              <div className="space-y-2">
                <FieldLabel
                  htmlFor="container-port"
                  info={t("portInfo")}
                  docs="build.port"
                >
                  {tn("advanced.port")}
                </FieldLabel>
                <Input
                  id="container-port"
                  type="number"
                  min={1}
                  className="w-full [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  value={portText}
                  onChange={(e) => onPortChange(e.target.value)}
                  onBlur={() => setPortDraft(null)}
                />
              </div>
            )}
          </BuildMethodFields>

          {railpack && (
            <SettingsDrawer
              title={tc("advanced")}
              summary={
                overrides.length > 0 ? overrides.join(" · ") : t("detected")
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label={t("installCommand")}
                  placeholder="npm ci"
                  value={build.installCommand ?? ""}
                  onChange={(v) => setCommand("installCommand", v)}
                  help={t("installHelp")}
                  docs="build.fields"
                />
                <TextField
                  label={tn("buildConfig.buildCommand")}
                  placeholder="npm run build"
                  value={build.buildCommand ?? ""}
                  onChange={(v) => setCommand("buildCommand", v)}
                  help={t("buildHelp")}
                  docs="build.fields"
                />
                <TextField
                  label={tn("buildConfig.startCommand")}
                  placeholder="npm run start"
                  value={build.startCommand ?? ""}
                  onChange={(v) => setCommand("startCommand", v)}
                  help={t("startHelp")}
                  docs="build.fields"
                />
                <TextField
                  label={t("outputDirectory")}
                  placeholder="dist"
                  value={build.outputDirectory ?? ""}
                  onChange={(v) => setCommand("outputDirectory", v)}
                  help={t("outputHelp")}
                  docs="build.fields"
                />
                <div className="space-y-2">
                  <FieldLabel
                    htmlFor="node-version"
                    info={t("nodeInfo")}
                    docs="build.fields"
                  >
                    {tn("buildConfig.nodeVersion")}
                  </FieldLabel>
                  <NodeVersionInput
                    id="node-version"
                    className="w-full"
                    value={build.runtimeVersion ?? ""}
                    onChange={(v) =>
                      setBuild((b) => ({ ...b, runtimeVersion: v }))
                    }
                    placeholder={t("nodePlaceholder")}
                  />
                </div>
              </div>
              <RailpackOptions
                method={method}
                settings={build.methodSettings}
                onMethodChange={onMethodChange}
                onSettingsChange={onSettingsChange}
              />
            </SettingsDrawer>
          )}
        </AnimatedHeight>
      </CardContent>
    </Card>
  );
}
