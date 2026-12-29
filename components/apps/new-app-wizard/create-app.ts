"use client";

import type { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  watchPathsToArray,
  type GitDeployOptionsValue,
} from "@/components/apps/git-deploy-options";
import type { GithubSelection } from "@/components/apps/github-repo-picker";
import type { GitSourceValue } from "@/components/apps/git-source-picker";
import type { DraftEnvRow } from "@/components/apps/wizard/env-draft-dialog";
import type { NameClash } from "@/components/apps/wizard/name-clash-dialog";
import {
  hasBlockingErrors,
  type LintDiagnostic,
} from "@/lib/deploy/compose-lint/diagnostics";
import type { ComposeRouteCandidate } from "@/lib/deploy/compose-lint/routing";
import { methodChoice } from "@/lib/apps/build-method";
import { uploadArchive } from "@/lib/deploy/upload-client";
import { buildConfigFor } from "@/lib/frameworks";
import { gqlAction } from "@/lib/graphql-client";
import type { useRouter } from "@/lib/nav";
import type { DeploySource } from "@/lib/types/app";
import type { BuildConfig } from "@/lib/types/build";
import { deploySourceEnumName } from "@/lib/types/app";

import type {
  CreateAppVariables,
  WizardClone,
  WizardCloneDestination,
  WizardPlacement,
  WizardTemplate,
} from "./types";
import { parseRepo } from "./source-hints";

type Say = ReturnType<typeof useTranslations<"newApp">>;

export function buildCreateAppInput({
  name,
  serverId,
  serverChoice = true,
  buildServerId,
  source,
  isTemplate,
  template,
  useCompose,
  templateCompose,
  compose,
  composeDiags,
  composeUpArgs,
  composeArgsProblem,
  ghSelection,
  gitValue,
  dockerImage,
  gitOptions,
  buildsImage,
  build,
  envRows,
  sharedIds,
  usesGit,
  autoDeploy,
  shouldDeploy,
  primaryService,
  routeCandidates,
  extraRouted,
  placement,
  t,
}: {
  name: string;
  serverId: string;
  serverChoice?: boolean;
  buildServerId: string | null;
  source: DeploySource | null;
  isTemplate: boolean;
  template?: WizardTemplate;
  useCompose: boolean;
  templateCompose: boolean;
  compose: string;
  composeDiags: LintDiagnostic[];
  composeUpArgs: string;
  composeArgsProblem: string | null;
  ghSelection: GithubSelection | null;
  gitValue: GitSourceValue;
  dockerImage: string;
  gitOptions: GitDeployOptionsValue;
  buildsImage: boolean;
  build: BuildConfig;
  envRows: DraftEnvRow[];
  sharedIds: string[];
  usesGit: boolean;
  autoDeploy: boolean;
  shouldDeploy: boolean;
  primaryService: ComposeRouteCandidate | null;
  routeCandidates: ComposeRouteCandidate[];
  extraRouted: string[];
  placement?: WizardPlacement | null;
  t: Say;
}): CreateAppVariables | null {
  if (!name.trim()) {
    toast.error(t("create.enterName"));
    return null;
  }
  if (serverChoice && !serverId) {
    toast.error(t("create.selectServer"));
    return null;
  }
  if (useCompose && hasBlockingErrors(composeDiags)) {
    toast.error(t("create.fixCompose"));
    return null;
  }
  if (source === "compose" && !compose.trim()) {
    toast.error(t("create.writeCompose"));
    return null;
  }
  if (composeArgsProblem) {
    toast.error(composeArgsProblem);
    return null;
  }

  let repo = null as null | {
    provider: string;
    url: string;
    repo: string;
    branch: string;
    installationId?: string | null;
    connectionId?: string | null;
    triggerType?: "push" | "tag";
    watchPaths?: string[];
    submodules?: boolean;
  };
  let image: string | null = null;

  if (source === "github") {
    if (!ghSelection) {
      toast.error(t("create.selectRepo"));
      return null;
    }
    repo = {
      provider: "github",
      url: `https://github.com/${ghSelection.fullName}`,
      repo: ghSelection.fullName,
      branch: ghSelection.branch || "main",
      installationId: ghSelection.installationId,
    };
  } else if (source === "git") {
    const parsed = parseRepo(gitValue.url);
    if (!parsed) {
      toast.error(t("create.enterRepoUrl"));
      return null;
    }
    repo = {
      provider: gitValue.connectionId ? gitValue.provider : parsed.provider,
      url: parsed.url,
      repo: gitValue.connectionId ? gitValue.repo : parsed.repo,
      branch: gitValue.branch || "main",
      connectionId: gitValue.connectionId,
    };
  } else if (source === "docker-image") {
    if (!isTemplate && !dockerImage.trim()) {
      toast.error(t("create.enterImage"));
      return null;
    }
    image = isTemplate ? null : dockerImage.trim();
  }

  if (repo) {
    repo = {
      ...repo,
      triggerType: gitOptions.triggerType,
      watchPaths: watchPathsToArray(gitOptions.watchPaths),
      submodules: gitOptions.submodules,
    };
  }

  const payloadBuild = buildsImage
    ? build
    : buildConfigFor({
        buildMethod: "dockerfile",
        ...(image && { port: build.port }),
      });
  const filledEnv = envRows.filter((e) => e.key.trim());

  return {
    name: name.trim(),
    source: deploySourceEnumName(useCompose ? "compose" : source!),
    serverId: serverId || undefined,
    buildServerId,
    composeUpArgs: useCompose ? composeUpArgs.trim() || null : null,
    dockerImage: image,
    logo: isTemplate ? template!.logo : null,
    logoFromStore: isTemplate,
    compose: useCompose ? compose : null,
    // A compose changed by hand is no longer the release: that App is its team's to update.
    store:
      templateCompose && compose === template!.compose
        ? template!.store
        : undefined,
    env: filledEnv.length
      ? filledEnv.map((e) => ({
          key: e.key.trim(),
          value: e.value,
          type: e.secret ? "secret" : undefined,
          note: e.note,
        }))
      : undefined,
    sharedVarIds: sharedIds.length ? sharedIds : null,
    repo,
    build: {
      buildMethod: methodChoice(payloadBuild),
      settings: payloadBuild.methodSettings,
      installCommand: payloadBuild.installCommand,
      buildCommand: payloadBuild.buildCommand,
      outputDir: payloadBuild.outputDirectory,
      startCommand: payloadBuild.startCommand,
      rootDir: payloadBuild.rootDirectory,
      runtimeVersion: payloadBuild.runtimeVersion,
      port: payloadBuild.port,
    },
    autoDeploy: usesGit ? autoDeploy : false,
    deploy: shouldDeploy,
    composeService: templateCompose
      ? (template!.expose?.service ?? null)
      : (primaryService?.name ?? null),
    composePort: templateCompose
      ? (template!.expose?.port ?? null)
      : (primaryService?.port ?? null),
    extraDomains: templateCompose
      ? template!.exposes.slice(1).map((e) => ({
          service: e.service,
          port: e.port,
          host: e.host ?? null,
          path: e.path ?? null,
        }))
      : useCompose
        ? routeCandidates
            .filter((c) => extraRouted.includes(c.name))
            .map((c) => ({
              service: c.name,
              port: c.port,
              host: null,
              path: null,
            }))
        : null,
    autoDomain: templateCompose ? template!.autoDomain : null,
    autoDomainPath: templateCompose ? (template!.expose?.path ?? null) : null,
    mounts: templateCompose ? template!.mounts : null,
    folderId: placement?.folderId ?? null,
    projectId: placement?.projectId ?? null,
    environmentId: placement?.environmentId ?? null,
  };
}

export function checkComposeNameClashes({
  compose,
  serverId,
  input,
}: {
  compose: string;
  serverId: string;
  input: CreateAppVariables;
}) {
  return gqlAction(
    /* GraphQL */ `
      query ($input: ComposeNameClashesInput!) {
        composeNameClashes(input: $input) {
          name
          owner
          renamedTo
        }
      }
    `,
    {
      input: {
        compose,
        serverId,
        folderId: input.folderId,
        projectId: input.projectId,
        environmentId: input.environmentId,
      },
    },
    (d: { composeNameClashes: NameClash[] }) => d.composeNameClashes,
  );
}

/** The port an image declares, asked at create: a name without a tag is never looked up while typing. */
export async function withImagePort(
  input: CreateAppVariables,
): Promise<CreateAppVariables> {
  const image = encodeURIComponent(String(input.dockerImage));
  const port = await fetch(`/api/registry/images?action=exists&image=${image}`)
    .then((res) => res.json())
    .then((d: { port?: number | null }) => d.port)
    .catch(() => null);
  return port
    ? { ...input, build: { ...(input.build as object), port } }
    : input;
}

export async function submitCreatedApp(
  input: CreateAppVariables,
  {
    router,
    source,
    uploadFile,
    t,
  }: {
    router: ReturnType<typeof useRouter>;
    source: DeploySource | null;
    uploadFile: File | null;
    t: Say;
  },
) {
  const res = await gqlAction(
    /* GraphQL */ `
      mutation ($input: CreateAppInput!) {
        createApp(input: $input) {
          id
          slug
          latestDeployment {
            id
          }
        }
      }
    `,
    { input },
    (d: {
      createApp: {
        id: string;
        slug: string;
        latestDeployment: { id: string } | null;
      };
    }) => d.createApp,
  );
  if (!res.ok) {
    toast.error(res.error);
    if (res.appSlug) router.push(`/apps/${res.appSlug}`);
    return;
  }
  const app = res.data;
  if (!app) return;

  router.refresh();

  if (source === "upload" && uploadFile) {
    try {
      await uploadArchive(app.id, uploadFile);
    } catch (e) {
      toast.error(
        t("create.uploadFailed", {
          error: e instanceof Error ? e.message : t("create.unknownError"),
        }),
      );
      router.push(`/apps/${app.slug}/settings`);
      return;
    }
    const dep = await gqlAction(
      `mutation($appId: ID!) { redeploy(id: $appId) { id } }`,
      { appId: app.id },
      (d: { redeploy: { id: string } }) => d.redeploy,
    );
    if (dep.ok && dep.data) {
      toast.success(t("create.deploymentStarted"));
      router.push(`/apps/${app.slug}/deployments/${dep.data.id}`);
    } else {
      if (!dep.ok) toast.error(dep.error);
      router.push(`/apps/${app.slug}/settings`);
    }
    return;
  }

  const firstDeploymentId = app.latestDeployment?.id;
  toast.success(
    firstDeploymentId
      ? t("create.deploymentStarted")
      : source === "upload"
        ? t("create.createdUploadLater")
        : t("create.createdNeedsDeployer"),
  );
  router.push(
    firstDeploymentId
      ? `/apps/${app.slug}/deployments/${firstDeploymentId}`
      : `/apps/${app.slug}`,
  );
}

export interface ClonedRepo {
  provider: string;
  fullName: string;
  url: string;
  branch: string;
  installationId: string | null;
  connectionId: string | null;
  composeFile: string | null;
  port: number | null;
  startCommand: string | null;
}

export function cloneProject(
  clone: WizardClone,
  dest: WizardCloneDestination,
  target: { repoName: string; private: boolean },
) {
  return gqlAction(
    /* GraphQL */ `
      mutation ($input: CloneRepositoryInput!) {
        cloneRepository(input: $input) {
          provider
          fullName
          url
          branch
          installationId
          connectionId
          composeFile
          port
          startCommand
        }
      }
    `,
    {
      input: {
        repo: clone.repoParam,
        compose: clone.composeParam,
        installationId: dest.installationId,
        connectionId: dest.connectionId,
        owner: dest.ownerId,
        name: target.repoName.trim(),
        private: target.private,
      },
    },
    (d: { cloneRepository: ClonedRepo }) => d.cloneRepository,
  );
}

/** A cloned project deploys from its new repository, like any other. */
export function buildClonedAppInput({
  repo,
  build,
  ...rest
}: { repo: ClonedRepo } & Pick<
  Parameters<typeof buildCreateAppInput>[0],
  | "name"
  | "serverId"
  | "serverChoice"
  | "buildServerId"
  | "gitOptions"
  | "build"
  | "envRows"
  | "sharedIds"
  | "autoDeploy"
  | "shouldDeploy"
  | "placement"
  | "t"
>) {
  const isGithub = repo.provider === "github";
  return buildCreateAppInput({
    ...rest,
    source: isGithub ? "github" : "git",
    isTemplate: false,
    useCompose: false,
    templateCompose: false,
    compose: "",
    composeDiags: [],
    composeUpArgs: "",
    composeArgsProblem: null,
    ghSelection: isGithub
      ? {
          installationId: repo.installationId!,
          fullName: repo.fullName,
          branch: repo.branch,
        }
      : null,
    gitValue: {
      provider: repo.provider as GitSourceValue["provider"],
      url: repo.url,
      repo: repo.fullName,
      branch: repo.branch,
      connectionId: repo.connectionId,
    },
    dockerImage: "",
    buildsImage: true,
    build: {
      ...build,
      startCommand: build.startCommand || repo.startCommand,
      // 3000 is the untouched default; a port someone typed stays.
      port: repo.port && build.port === 3000 ? repo.port : build.port,
    },
    usesGit: true,
    primaryService: null,
    routeCandidates: [],
    extraRouted: [],
  });
}
