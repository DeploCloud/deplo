"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";
import {
  watchPathsToArray,
  type GitDeployOptionsValue,
} from "@/components/apps/git-deploy-options";
import type { GithubSelection } from "@/components/apps/github-repo-picker";
import type { GitSourceValue } from "@/components/apps/git-source-picker";
import type { CurrentUpload } from "@/components/apps/upload-input";
import type { NeedsDedicatedIp } from "@/components/storage/database-exposure";
import {
  hasBlockingErrors,
  type LintDiagnostic,
} from "@/lib/deploy/compose-lint/diagnostics";
import type { GithubInstallationDTO } from "@/lib/data/github";
import type { AccessRequirement } from "@/lib/git/provider-access";
import type {
  GitConnectionDTO,
  GitWebhookStatus,
} from "@/lib/data/git-connections";
import type { DeploySource } from "@/lib/types/app";
import type { BuildConfig, GitRepo } from "@/lib/types/build";
import type { GitProviderChoice } from "@/lib/types/git";
import { deploySourceEnumName } from "@/lib/types/app";
import { methodChoice } from "@/lib/apps/build-method";
import { usesPastedCompose } from "@/lib/utils";
import {
  useSaveBarSection,
  useSavedDraft,
} from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { same } from "@/components/shared/save-bar/draft-model";
import { rebaseForm, serverForm } from "./server-form";
import { computeSourceKey, normalizedGitOptions } from "./source-key";

const buildKey = (build: BuildConfig) =>
  JSON.stringify({
    method: methodChoice(build),
    methodSettings: build.methodSettings,
    installCommand: build.installCommand,
    buildCommand: build.buildCommand,
    outputDirectory: build.outputDirectory,
    startCommand: build.startCommand,
    runtimeVersion: build.runtimeVersion,
    port: build.port,
  });

export type DeploymentSettingsProps = {
  appId: string;
  slug: string;
  build: BuildConfig;
  framework: string | null;
  frameworkOverride: string | null;
  autoDeploy: boolean;
  source: DeploySource;
  repo: GitRepo | null;
  dockerImage: string | null;
  upload: CurrentUpload | null;
  compose: string | null;
  installations: GithubInstallationDTO[];
  connections: GitConnectionDTO[];
  providers: GitProviderChoice[];
  isInstanceAdmin: boolean;
  webhook: GitWebhookStatus | null;
  repoAccess: { missing: AccessRequirement[]; settingsUrl: string } | null;
  cloneRefusal: string | null;
  connectionAccess: AccessRequirement[];
  canManageGit: boolean;
  // Builds kept for an instant rollback; null when the app builds no image of its own.
  rollbackKeep: number | null;
  // Hosting: the stack's ports are saved but not published, for want of an address.
  needsDedicatedIp?: NeedsDedicatedIp;
};

export type DeploymentSettings = ReturnType<typeof useDeploymentSettings>;

export function useDeploymentSettings(
  {
    appId,
    slug,
    build: initialBuild,
    autoDeploy: initialAutoDeploy,
    source: initialSource,
    repo: initialRepo,
    dockerImage: initialDockerImage,
    upload: initialUpload,
    compose: initialCompose,
    installations,
    connections,
    frameworkOverride: initialFrameworkOverride,
  }: DeploymentSettingsProps,
  // Resets every field to what the server holds (the form remounts).
  discard: () => void,
) {
  const t = useTranslations("appSettings.source");
  const tc = useTranslations("newApp.create");
  const tr = useTranslations("app.redeploy");
  const router = useRouter();
  const server = serverForm({
    build: initialBuild,
    frameworkOverride: initialFrameworkOverride,
    source: initialSource,
    repo: initialRepo,
    dockerImage: initialDockerImage,
    compose: initialCompose,
  });
  const [seen, setSeen] = React.useState(server);
  const [build, setBuild] = React.useState<BuildConfig>(server.build);
  const [savedBuild, setSavedBuild] = React.useState(server.build);
  const [frameworkOverride, setFrameworkOverride] = React.useState(
    server.frameworkOverride,
  );
  const autoDeployDraft = useSavedDraft(initialAutoDeploy, {
    anchor: "deploy-on-push",
    save: (value) =>
      gqlAction(
        `mutation($id: ID!, $value: Boolean!) { updateAppSettings(id: $id, input: { autoDeploy: $value }) { id } }`,
        { id: appId, value },
      ),
  });
  const [pending, startTransition] = React.useTransition();

  const [compose, setCompose] = React.useState(server.compose);
  const [composeDiags, setComposeDiags] = React.useState<LintDiagnostic[]>([]);

  const [source, setSource] = React.useState<DeploySource>(server.source);
  const [gitValue, setGitValue] = React.useState<GitSourceValue>(
    server.gitValue,
  );
  const [dockerImage, setDockerImage] = React.useState(server.dockerImage);
  const [gitOptions, setGitOptions] = React.useState<GitDeployOptionsValue>(
    server.gitOptions,
  );
  const [ghSelection, setGhSelection] = React.useState<GithubSelection | null>(
    server.ghSelection,
  );
  // The repository pickers keep their own state: a new key starts them again from the server's.
  const [pickerKey, setPickerKey] = React.useState(0);

  const usesGithubApp = source === "github";
  const usesGitUrl = source === "git";

  // A git or upload app that deploys its own compose file keeps its build card.
  const pastedCompose = usesPastedCompose({
    source,
    compose,
    repo: usesGithubApp
      ? ghSelection
      : usesGitUrl && gitValue.url.trim()
        ? { url: gitValue.url }
        : null,
    dockerImage: dockerImage.trim() || null,
  });
  const buildCardVisible = !pastedCompose && source !== "docker-image";

  const repoConfigVisible =
    usesGitUrl || (usesGithubApp && installations.length > 0);

  const rootCardVisible = buildCardVisible && repoConfigVisible;

  const gitConnection =
    connections.find((c) => c.id === gitValue.connectionId) ?? null;
  const autoDeployPossible =
    (usesGithubApp &&
      Boolean(ghSelection?.installationId || initialRepo?.installationId)) ||
    (usesGitUrl && Boolean(gitConnection?.hasApi));
  const autoDeployBranch =
    (usesGithubApp ? ghSelection?.branch : gitValue.branch) ||
    initialRepo?.branch ||
    "main";

  const currentSourceKey = React.useMemo(
    () =>
      computeSourceKey({
        source,
        gitValue,
        dockerImage,
        ghSelection,
        compose,
      }),
    [source, gitValue, dockerImage, ghSelection, compose],
  );
  const [savedSourceKey, setSavedSourceKey] = React.useState(currentSourceKey);
  const ghBaselinedRef = React.useRef(
    !(initialSource === "github" && initialRepo),
  );
  React.useEffect(() => {
    if (ghBaselinedRef.current) return;
    if (source !== "github" || !ghSelection) return;
    ghBaselinedRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSavedSourceKey(currentSourceKey);
  }, [source, ghSelection, currentSourceKey]);
  const sourceDirty =
    source === "github" && !ghSelection
      ? false
      : currentSourceKey !== savedSourceKey;

  // The trigger saves with the source but lives in the Releases card, so it is dirty on its own.
  const currentTriggerKey = JSON.stringify(normalizedGitOptions(gitOptions));
  const [savedTriggerKey, setSavedTriggerKey] =
    React.useState(currentTriggerKey);
  const triggerDirty =
    repoConfigVisible && currentTriggerKey !== savedTriggerKey;

  const [savedFrameworkOverride, setSavedFrameworkOverride] = React.useState(
    server.frameworkOverride,
  );
  const buildDirty =
    buildKey(build) !== buildKey(savedBuild) ||
    frameworkOverride !== savedFrameworkOverride;
  const rootDirty = build.rootDirectory !== savedBuild.rootDirectory;

  if (!same(seen, server)) {
    const current = {
      build,
      frameworkOverride,
      source,
      gitValue,
      dockerImage,
      ghSelection,
      compose,
      gitOptions,
    };
    const next = rebaseForm(
      current,
      {
        build: savedBuild,
        frameworkOverride: savedFrameworkOverride,
        gitOptions: seen.gitOptions,
      },
      server,
      sourceDirty,
    );
    setSeen(server);
    setBuild(next.build);
    setSavedBuild(server.build);
    setFrameworkOverride(next.frameworkOverride);
    setSavedFrameworkOverride(server.frameworkOverride);
    setGitOptions(next.gitOptions);
    setSavedTriggerKey(JSON.stringify(normalizedGitOptions(server.gitOptions)));
    setSavedSourceKey(computeSourceKey(server));
    if (computeSourceKey(next) !== currentSourceKey) {
      setSource(next.source);
      setGitValue(next.gitValue);
      setDockerImage(next.dockerImage);
      setGhSelection(next.ghSelection);
      setCompose(next.compose);
      setPickerKey((k) => k + 1);
    }
  }

  const deploySourceCardDirty = sourceDirty || (rootCardVisible && rootDirty);

  const sourceProblem: string | null =
    source === "upload"
      ? initialUpload
        ? null
        : t("uploadFirst")
      : usesGithubApp && !ghSelection
        ? tc("selectRepo")
        : usesGitUrl && !gitValue.url.trim()
          ? gitConnection?.hasApi
            ? tc("selectRepo")
            : t("enterRepoUrl")
          : source === "docker-image" && !dockerImage.trim()
            ? tc("enterImage")
            : source === "compose" && !compose.trim()
              ? t("composeEmpty")
              : source === "compose" && hasBlockingErrors(composeDiags)
                ? t("fixCompose")
                : null;

  async function writeSource(): Promise<boolean> {
    const committedSourceKey = currentSourceKey;
    const committedTriggerKey = currentTriggerKey;
    if (source === "upload") {
      // The archive saved itself when it was uploaded.
      setSavedSourceKey(committedSourceKey);
      setSavedTriggerKey(committedTriggerKey);
      return rootCardVisible && rootDirty ? writeRootDir() : true;
    }
    let repo: GitRepo | null = null;
    if (usesGithubApp && ghSelection) {
      repo = {
        provider: "github",
        url: `https://github.com/${ghSelection.fullName}`,
        repo: ghSelection.fullName,
        branch: ghSelection.branch || "main",
        installationId: ghSelection.installationId,
      };
    } else if (usesGitUrl) {
      repo = {
        provider: gitValue.provider as GitRepo["provider"],
        url: gitValue.url,
        repo: gitValue.repo,
        branch: gitValue.branch || "main",
        connectionId: gitValue.connectionId,
      };
    }
    if (repo) {
      repo = {
        ...repo,
        triggerType: gitOptions.triggerType,
        watchPaths: watchPathsToArray(gitOptions.watchPaths),
        submodules: gitOptions.submodules,
      };
    }
    const res = await gqlAction(
      `mutation($id: ID!, $input: UpdateSourceInput!) { updateAppSource(id: $id, input: $input) { id } }`,
      {
        id: appId,
        input: {
          source: deploySourceEnumName(source),
          dockerImage: source === "docker-image" ? dockerImage.trim() : null,
          repo,
          compose: source === "compose" ? compose : undefined,
        },
      },
    );
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    setSavedSourceKey(committedSourceKey);
    setSavedTriggerKey(committedTriggerKey);
    return rootCardVisible && rootDirty ? writeRootDir() : true;
  }

  async function writeRootDir(): Promise<boolean> {
    const { rootDirectory } = build;
    const res = await gqlAction(
      `mutation($id: ID!, $build: BuildConfigInput!) { updateAppBuild(id: $id, build: $build) { id } }`,
      { id: appId, build: { rootDir: rootDirectory } },
    );
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    setSavedBuild((saved) => ({ ...saved, rootDirectory }));
    return true;
  }

  useSaveBarSection({
    dirty: deploySourceCardDirty,
    problem: sourceDirty ? sourceProblem : null,
    anchor: "deploy-source",
    save: () => (sourceDirty ? writeSource() : writeRootDir()),
    discard,
  });

  // The trigger lives in the Releases card but is written with the source: it never writes an unsaved source edit.
  useSaveBarSection({
    dirty: triggerDirty,
    anchor: "deploy-trigger",
    save: async () => (sourceDirty ? true : writeSource()),
    discard,
  });

  useSaveBarSection({
    dirty: buildCardVisible && buildDirty,
    anchor: "build-settings",
    save: writeBuild,
    discard,
  });

  function saveAndDeploy() {
    if (!initialUpload) {
      toast.error(t("uploadBeforeDeploy"));
      return;
    }
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($appId: ID!) { redeploy(id: $appId) { id } }`,
        { appId },
        (d: { redeploy: { id: string } }) => d.redeploy,
      );
      if (res.ok && res.data) {
        toast.success(tr("deploying"));
        router.push(`/apps/${slug}/deployments/${res.data.id}`);
      } else if (!res.ok) {
        toast.error(res.error);
      }
    });
  }

  async function writeBuild(): Promise<boolean> {
    const committed = build;
    if (frameworkOverride !== savedFrameworkOverride) {
      const res = await gqlAction(
        `mutation($id: ID!, $framework: String) { updateAppSettings(id: $id, input: { framework: $framework }) { id } }`,
        { id: appId, framework: frameworkOverride },
      );
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      setSavedFrameworkOverride(frameworkOverride);
    }
    const res = await gqlAction(
      `mutation($id: ID!, $build: BuildConfigInput!) { updateAppBuild(id: $id, build: $build) { id } }`,
      {
        id: appId,
        build: {
          buildMethod: methodChoice(build),
          settings: build.methodSettings,
          installCommand: build.installCommand,
          buildCommand: build.buildCommand,
          outputDir: build.outputDirectory,
          startCommand: build.startCommand,
          runtimeVersion: build.runtimeVersion,
          port: build.port,
        },
      },
    );
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    setSavedBuild((saved) => ({
      ...committed,
      rootDirectory: saved.rootDirectory,
    }));
    return true;
  }

  return {
    build,
    setBuild,
    frameworkOverride,
    setFrameworkOverride,
    autoDeploy: autoDeployDraft.value,
    autoDeployChanged: autoDeployDraft.dirty,
    toggleAuto: autoDeployDraft.set,
    pending,
    compose,
    setCompose,
    composeDiags,
    setComposeDiags,
    source,
    setSource,
    pickerKey,
    gitValue,
    setGitValue,
    dockerImage,
    setDockerImage,
    gitOptions,
    setGitOptions,
    ghSelection,
    setGhSelection,
    usesGithubApp,
    usesGitUrl,
    buildCardVisible,
    repoConfigVisible,
    rootCardVisible,
    autoDeployPossible,
    autoDeployBranch,
    sourceDirty,
    sourceProblem: sourceDirty ? sourceProblem : null,
    triggerDirty,
    buildDirty,
    deploySourceCardDirty,
    saveAndDeploy,
  };
}
