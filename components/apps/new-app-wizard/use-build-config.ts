"use client";

import * as React from "react";

import type { GithubSelection } from "@/components/apps/github-repo-picker";
import type { GitSourceValue } from "@/components/apps/git-source-picker";
import { useRepoFramework } from "@/components/apps/use-repo-framework";
import { methodChoice } from "@/lib/apps/build-method";
import { buildConfigFor } from "@/lib/frameworks";
import type { DeploySource } from "@/lib/types/app";
import type { BuildConfig } from "@/lib/types/build";

import { buildEdit } from "./build-edit";
import { parseRepo } from "./source-hints";

export function useBuildConfig({
  source,
  buildsImage,
  ghSelection,
  gitValue,
  initial,
}: {
  source: DeploySource | null;
  buildsImage: boolean;
  ghSelection: GithubSelection | null;
  gitValue: GitSourceValue;
  initial?: BuildConfig;
}) {
  const [draftBuild, setDraftBuild] = React.useState(
    () => initial ?? buildConfigFor({ methodAuto: true }),
  );
  const [imagePort, setImagePort] = React.useState<number | null>(null);
  const [touched, setTouched] = React.useState<ReadonlySet<string>>(new Set());

  const gitRepoParsed = source === "git" ? parseRepo(gitValue.url) : null;
  const detectRepo =
    source === "github" && ghSelection
      ? {
          repo: ghSelection.fullName,
          url: `https://github.com/${ghSelection.fullName}`,
          branch: ghSelection.branch || "",
          installationId: ghSelection.installationId,
        }
      : gitRepoParsed && gitRepoParsed.provider === "github"
        ? {
            repo: gitRepoParsed.repo,
            url: gitValue.url.trim(),
            branch: gitValue.branch,
            installationId: null,
          }
        : null;

  const {
    framework,
    commands,
    detecting: detectingFramework,
    pausedUntil: detectionPausedUntil,
  } = useRepoFramework({
    repo: buildsImage ? (detectRepo?.repo ?? null) : null,
    url: detectRepo?.url,
    branch: detectRepo?.branch,
    installationId: detectRepo?.installationId,
    buildMethod: methodChoice(draftBuild),
    rootDirectory: draftBuild.rootDirectory,
  });

  const build = React.useMemo(() => {
    let next = draftBuild;
    if (
      framework &&
      !touched.has("port") &&
      next.port !== framework.defaultPort
    ) {
      next = { ...next, port: framework.defaultPort };
    }
    if (
      source === "docker-image" &&
      imagePort &&
      !touched.has("port") &&
      next.port !== imagePort
    ) {
      next = { ...next, port: imagePort };
    }
    if (
      framework?.staticOutput &&
      !touched.has("outputDirectory") &&
      !next.outputDirectory
    ) {
      next = { ...next, outputDirectory: framework.staticOutput };
    }
    for (const key of ["buildCommand", "startCommand"] as const)
      if (commands[key] && !touched.has(key))
        next = { ...next, [key]: commands[key] };
    return next;
  }, [source, draftBuild, framework, imagePort, commands, touched]);

  const prefilledBuild = !touched.has("buildCommand")
    ? commands.buildCommand
    : null;
  const prefilledStart = !touched.has("startCommand")
    ? commands.startCommand
    : null;

  function onBuildChange(next: BuildConfig) {
    const edit = buildEdit(build, next);
    setTouched((t) => new Set([...t, ...Object.keys(edit)]));
    setDraftBuild((d) => ({ ...d, ...edit }));
  }

  return {
    build,
    onBuildChange,
    framework,
    detectingFramework,
    detectionPausedUntil,
    prefilledBuild,
    prefilledStart,
    setImagePort,
    portKnown: imagePort !== null || touched.has("port"),
  };
}
