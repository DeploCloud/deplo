import type { GitDeployOptionsValue } from "@/components/apps/git-deploy-options";
import { parseRepo } from "@/components/apps/new-app-wizard/source-hints";
import { rebaseFields } from "@/components/shared/save-bar/draft-model";
import { methodChoice } from "@/lib/apps/build-method";
import { deploySourceEnumName, type DeploySource } from "@/lib/types/app";
import type { BuildConfig, GitRepo } from "@/lib/types/build";
import { usesPastedCompose } from "@/lib/utils";
import {
  computeSourceKey,
  normalizedGitOptions,
  type SourceKeyInput,
} from "./source-key";

export type SettingsForm = SourceKeyInput & {
  build: BuildConfig;
  frameworkOverride: string | null;
  gitOptions: GitDeployOptionsValue;
};

/** The whole form as the server holds it. */
export function serverForm({
  build,
  frameworkOverride,
  source,
  repo,
  dockerImage,
  compose,
}: {
  build: BuildConfig;
  frameworkOverride: string | null;
  source: DeploySource;
  repo: GitRepo | null;
  dockerImage: string | null;
  compose: string | null;
}): SettingsForm {
  return {
    build,
    frameworkOverride,
    source: usesPastedCompose({ source, compose, repo, dockerImage })
      ? "compose"
      : source,
    gitValue: {
      provider: repo?.provider ?? "git",
      url: repo?.url ?? "",
      repo: repo?.repo ?? "",
      branch: repo?.branch ?? "main",
      connectionId: repo?.connectionId ?? null,
    },
    dockerImage: dockerImage ?? "",
    ghSelection:
      source === "github" && repo
        ? {
            installationId: repo.installationId ?? "",
            fullName: repo.repo,
            branch: repo.branch,
          }
        : null,
    compose: compose ?? "",
    gitOptions: {
      triggerType: repo?.triggerType ?? "push",
      watchPaths: (repo?.watchPaths ?? []).join("\n"),
      submodules: repo?.submodules ?? false,
    },
  };
}

/** After a refresh: what the person edited stays, the rest follows. The source is one choice, kept or followed whole. */
export function rebaseForm(
  current: SettingsForm,
  saved: Pick<SettingsForm, "build" | "frameworkOverride" | "gitOptions">,
  server: SettingsForm,
  sourceDirty: boolean,
): SettingsForm {
  const build = rebaseFields(current.build, saved.build, server.build);
  if (methodChoice(current.build) !== methodChoice(saved.build)) {
    build.methodAuto = current.build.methodAuto;
    build.buildMethod = current.build.buildMethod;
  }
  const keepSource =
    sourceDirty || computeSourceKey(current) === computeSourceKey(server);
  return {
    ...(keepSource ? current : server),
    build,
    frameworkOverride:
      current.frameworkOverride === saved.frameworkOverride
        ? server.frameworkOverride
        : current.frameworkOverride,
    gitOptions: rebaseFields(
      current.gitOptions,
      saved.gitOptions,
      server.gitOptions,
    ),
  };
}

/** What Save writes for the source on screen. */
export function sourceInput(
  form: SourceKeyInput & Pick<SettingsForm, "gitOptions">,
) {
  const { source, ghSelection, gitValue } = form;
  let repo: GitRepo | null = null;
  if (source === "github" && ghSelection) {
    repo = {
      provider: "github",
      url: `https://github.com/${ghSelection.fullName}`,
      repo: ghSelection.fullName,
      branch: ghSelection.branch || "main",
      installationId: ghSelection.installationId,
    };
  } else if (source === "git") {
    // A picked repository and an ssh address are already exact; only a typed page is cut.
    const typed =
      gitValue.connectionId || gitValue.url.includes("@")
        ? null
        : parseRepo(gitValue.url);
    repo = {
      provider: gitValue.provider as GitRepo["provider"],
      url: typed?.url ?? gitValue.url,
      repo: typed?.repo ?? gitValue.repo,
      branch: gitValue.branch || "main",
      connectionId: gitValue.connectionId,
    };
  }
  return {
    source: deploySourceEnumName(source),
    dockerImage: source === "docker-image" ? form.dockerImage.trim() : null,
    repo: repo && { ...repo, ...normalizedGitOptions(form.gitOptions) },
    compose: source === "compose" ? form.compose : undefined,
  };
}
