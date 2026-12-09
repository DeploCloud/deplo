"use client";

import * as React from "react";
import { GitBranch } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import {
  FrameworkRow,
  FrameworkRowSkeleton,
} from "@/components/apps/framework-badge";
import type { GitSourceValue } from "@/components/apps/git-source-picker";
import type { GithubSelection } from "@/components/apps/github-repo-picker";
import type { RecognizedFramework } from "@/components/apps/use-repo-framework";
import { CommandField } from "@/components/apps/wizard/command-field";
import { WizardCard } from "@/components/apps/wizard/wizard-card";
import { Switch } from "@/components/ui/switch";
import { buildsWithRailpack, methodChoice } from "@/lib/apps/build-method";
import type { DeploySource } from "@/lib/types/app";
import type { BuildConfig } from "@/lib/types/build";

export function ConfigureStep({
  meta,
  onBack,
  onNext,
  nextDisabled,
  pending,
  nameField,
  detectingFramework,
  detectionPausedUntil,
  framework,
  build,
  onBuildChange,
  prefilledBuild,
  prefilledStart,
  source,
  ghSelection,
  gitValue,
  autoDeploy,
  setAutoDeploy,
  noServer,
  hasServers,
  advanced,
}: {
  meta: React.ReactNode;
  onBack: () => void;
  onNext: () => void;
  nextDisabled: boolean;
  pending: boolean;
  nameField: React.ReactNode;
  detectingFramework: boolean;
  detectionPausedUntil: string | null;
  framework: RecognizedFramework | null;
  build: BuildConfig;
  onBuildChange: (next: BuildConfig) => void;
  prefilledBuild: string | null;
  prefilledStart: string | null;
  source: DeploySource | null;
  ghSelection: GithubSelection | null;
  gitValue: GitSourceValue;
  autoDeploy: boolean;
  setAutoDeploy: (on: boolean) => void;
  noServer: React.ReactNode;
  hasServers: boolean;
  advanced: React.ReactNode;
}) {
  const t = useTranslations("newApp");
  const format = useFormatter();
  return (
    <WizardCard
      title={t("configure.title")}
      description={t("configure.description")}
      meta={meta}
      onBack={onBack}
      onNext={onNext}
      nextLabel={t("deploy")}
      deploy
      nextDisabled={nextDisabled}
      pending={pending}
    >
      {nameField}

      {detectingFramework ? (
        <FrameworkRowSkeleton />
      ) : framework ? (
        <FrameworkRow
          id={framework.id}
          caption={t("configure.detectedCaption")}
        />
      ) : (
        detectionPausedUntil && (
          <p className="text-xs text-muted-foreground">
            {t("configure.detectionPaused", {
              time: format.dateTime(new Date(detectionPausedUntil), {
                hour: "2-digit",
                minute: "2-digit",
              }),
            })}
          </p>
        )
      )}

      {buildsWithRailpack(methodChoice(build)) && (
        <>
          <CommandField
            id="build-command"
            label={t("configure.buildCommand")}
            info={t("configure.buildCommandInfo")}
            value={build.buildCommand ?? ""}
            onChange={(v) => onBuildChange({ ...build, buildCommand: v })}
            detected={prefilledBuild}
            placeholder={t("configure.detectedAtBuild")}
          />
          <CommandField
            id="start-command"
            label={t("configure.startCommand")}
            info={t("configure.startCommandInfo")}
            value={build.startCommand ?? ""}
            onChange={(v) => onBuildChange({ ...build, startCommand: v })}
            detected={prefilledStart}
            placeholder={t("configure.detectedAtBuild")}
          />
        </>
      )}

      <div className="flex items-center justify-between rounded-xl border border-border p-3">
        <div className="flex items-center gap-2">
          <GitBranch className="size-5 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium">{t("configure.autoDeploy")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("configure.autoDeployHint", {
                branch:
                  (source === "github"
                    ? ghSelection?.branch
                    : gitValue.branch) || "main",
              })}
            </p>
          </div>
        </div>
        <Switch checked={autoDeploy} onCheckedChange={setAutoDeploy} />
      </div>

      {noServer}
      {hasServers && advanced}
    </WizardCard>
  );
}
