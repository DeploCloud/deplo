import { setAppTraefikLabels } from "@/lib/data/apps/traefik-labels";
import { builder } from "../../builder";
import { remapBuildInput } from "../build-input";
import { ResourceLimitsInputType } from "../resource-limits";
import { HealthCheckInputType } from "../health-check";
import { AppRef, reloadApp } from "./app-object";
import {
  BuildConfigInput,
  CreateAppInputType,
  PublishedPortInput,
  UpdateSourceInputType,
  VolumeInput,
  repoInputToGitRepo,
} from "./app-inputs";
import {
  updateAppBuild,
  clearAppBuildCache,
} from "@/lib/data/apps/build-settings";
import { createApp } from "@/lib/data/apps/create";
import { reorderApps } from "@/lib/data/apps/listing";
import { findAppLogo, updateAppLogo } from "@/lib/data/apps/logo";
import { setAppPorts } from "@/lib/data/apps/ports";
import {
  updateAppResources,
  type ResourceLimitsInput,
} from "@/lib/data/apps/resources";
import { renameApp, updateAppHealthCheck } from "@/lib/data/apps/settings";
import { moveAppToServer, updateAppSource } from "@/lib/data/apps/source";
import { setAppVolumes } from "@/lib/data/apps/volumes";
import {
  revealDeployHook,
  rotateDeployHook,
} from "@/lib/data/deployments/deploy-hook";

const TraefikLabelInput = builder.inputType("TraefikLabelInput", {
  fields: (t) => ({
    key: t.string({ required: true }),
    value: t.string({ required: true }),
  }),
});

builder.mutationFields((t) => ({
  setAppTraefikLabels: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      labels: t.arg({ type: [TraefikLabelInput], required: true }),
    },
    resolve: async (_r, { id, labels }) => {
      await setAppTraefikLabels(id, labels);
      return reloadApp(id);
    },
  }),
  createApp: t.field({
    type: AppRef,
    authScopes: { capability: "create_apps" },
    args: { input: t.arg({ type: CreateAppInputType, required: true }) },
    resolve: (_r, { input }) =>
      createApp({
        name: input.name,
        source: input.source,
        repo: input.repo ? repoInputToGitRepo(input.repo) : null,
        dockerImage: input.dockerImage ?? null,
        logo: input.logo ?? null,
        logoFromTemplate:
          input.logoFromStore ?? input.logoFromTemplate ?? false,
        compose: input.compose ?? null,
        store: input.store ?? null,
        serverId: input.serverId ?? undefined,
        buildServerId: input.buildServerId ?? null,
        composeUpArgs: input.composeUpArgs ?? null,
        sharedVarIds: input.sharedVarIds ?? null,
        build: input.build
          ? (remapBuildInput(input.build) as never)
          : undefined,
        autoDeploy: input.autoDeploy ?? undefined,
        deploy: input.deploy ?? undefined,
        env: input.env?.map((e) => ({
          key: e.key,
          value: e.value,
          type: e.type === "secret" || e.type === "plain" ? e.type : undefined,
          note: e.note,
        })),
        composeService: input.composeService ?? null,
        composePort: input.composePort ?? null,
        extraDomains: input.extraDomains
          ? input.extraDomains.map((e) => ({
              service: e.service,
              port: e.port,
              host: e.host ?? "",
              path: e.path ?? null,
            }))
          : null,
        autoDomain: input.autoDomain ?? null,
        autoDomainPath: input.autoDomainPath ?? null,
        mounts: input.mounts
          ? input.mounts.map((m) => ({
              filePath: m.filePath,
              content: m.content,
            }))
          : null,
        folderId: input.folderId ?? null,
        projectId: input.projectId ?? null,
        environmentId: input.environmentId ?? null,
        renameClashes: input.renameClashes ?? undefined,
      }),
  }),
  renameApp: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      name: t.arg.string({ required: true }),
    },
    resolve: async (_r, { id, name }) => {
      await renameApp(id, name);
      return reloadApp(id);
    },
  }),
  reorderApps: t.field({
    type: "Boolean",
    authScopes: { $any: { instanceAdmin: true, capability: "manage_team" } },
    description: "Set the team-wide display order of apps in Overview.",
    args: { appIds: t.arg.idList({ required: true }) },
    resolve: async (_r, { appIds }) => {
      await reorderApps(appIds.map(String));
      return true;
    },
  }),
  updateAppBuild: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      build: t.arg({ type: BuildConfigInput, required: true }),
    },
    resolve: async (_r, { id, build }) => {
      await updateAppBuild(id, remapBuildInput(build) as never);
      return reloadApp(id);
    },
  }),
  clearAppBuildCache: t.field({
    type: AppRef,
    description:
      "Clear this app's build cache: the next deployment builds from scratch " +
      "instead of reusing cached layers, then caches again. Nothing is pruned " +
      "on the server - the build cache is shared by every app on it.",
    authScopes: { capability: "configure_apps" },
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await clearAppBuildCache(id);
      return reloadApp(id);
    },
  }),
  updateAppResources: t.field({
    type: AppRef,
    description:
      "Save the app's per-app resource caps (RAM/CPU/PIDs/disk/…). Applied on " +
      "the next deploy. A cleared field ⇒ that dimension is uncapped.",
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      limits: t.arg({ type: ResourceLimitsInputType, required: true }),
    },
    resolve: async (_r, { id, limits }) => {
      await updateAppResources(id, limits as ResourceLimitsInput);
      return reloadApp(id);
    },
  }),
  updateAppHealthCheck: t.field({
    type: AppRef,
    description:
      "Save the app's health check, or send no input to turn it off. Applied on the next deploy, because the block is baked into the rendered compose. Refused for a compose stack: that YAML is its author's, and a `healthcheck:` written there is the one that runs.",
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      input: t.arg({ type: HealthCheckInputType, required: false }),
    },
    resolve: async (_r, { id, input }) => {
      await updateAppHealthCheck(
        id,
        input
          ? {
              type: input.type,
              path: input.path ?? null,
              port: input.port ?? null,
              command: input.command ?? null,
              intervalS: input.intervalS,
              timeoutS: input.timeoutS,
              retries: input.retries,
              startPeriodS: input.startPeriodS,
            }
          : null,
      );
      return reloadApp(id);
    },
  }),
  updateAppSource: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      input: t.arg({ type: UpdateSourceInputType, required: true }),
    },
    resolve: async (_r, { id, input }) => {
      await updateAppSource(id, {
        source: input.source,
        repo: input.repo ? repoInputToGitRepo(input.repo) : null,
        dockerImage: input.dockerImage ?? null,
        serverId: input.serverId ?? undefined,
        compose: input.compose ?? undefined,
      });
      return reloadApp(id);
    },
  }),
  moveAppToServer: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Move an app to another server and redeploy it there, copying its data. Its source is unchanged.",
    args: {
      id: t.arg.id({ required: true }),
      serverId: t.arg.id({ required: true }),
    },
    resolve: async (_r, { id, serverId }) => {
      await moveAppToServer(id, serverId);
      return reloadApp(id);
    },
  }),
  setAppVolumes: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Replace an app's volumes (named, app-files, and host bind mounts). Compose-stack apps included - each volume names the service it mounts into.",
    args: {
      id: t.arg.id({ required: true }),
      volumes: t.arg({ type: [VolumeInput], required: true }),
    },
    resolve: async (_r, { id, volumes }) => {
      await setAppVolumes(
        id,
        volumes.map((v) => ({
          id: v.id ?? "",
          type:
            v.type === "host"
              ? ("host" as const)
              : v.type === "app"
                ? ("app" as const)
                : ("named" as const),
          name: v.name ?? "",
          projectPath: v.projectPath ?? undefined,
          hostPath: v.hostPath ?? undefined,
          service: v.service ?? undefined,
          mountPath: v.mountPath,
          readOnly: v.readOnly ?? false,
          propagation: v.propagation ?? undefined,
        })),
      );
      return reloadApp(id);
    },
  }),
  setAppPorts: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Replace the host ports an app publishes. Needs `canExposePorts`, and is refused for a compose stack, which publishes its own.",
    args: {
      id: t.arg.id({ required: true }),
      ports: t.arg({ type: [PublishedPortInput], required: true }),
    },
    resolve: async (_r, { id, ports }) => {
      await setAppPorts(
        id,
        ports.map((p) => ({
          id: p.id ?? "",
          published: p.published,
          target: p.target,
          protocol: p.protocol === "udp" ? ("udp" as const) : ("tcp" as const),
        })),
      );
      return reloadApp(id);
    },
  }),
  revealAppDeployHook: t.field({
    type: "String",
    authScopes: { capability: "configure_apps" },
    description:
      "The app's full deploy hook URL, minting it on first read. Calling it " +
      "still requires an API token as `Authorization: Bearer deplo_…`.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => revealDeployHook(id),
  }),
  rotateAppDeployHook: t.field({
    type: "String",
    extensions: { credential: true },
    authScopes: { capability: "configure_apps" },
    description:
      "Mint a new deploy hook URL for the app and return it. Every copy of the " +
      "previous URL stops working immediately.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => rotateDeployHook(id),
  }),
  updateAppLogo: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    args: {
      id: t.arg.id({ required: true }),
      logo: t.arg.string({ required: false }),
    },
    resolve: async (_r, { id, logo }) => {
      await updateAppLogo(id, logo ?? null);
      return reloadApp(id);
    },
  }),
  findAppLogo: t.string({
    authScopes: { capability: "configure_apps" },
    description:
      "Detect a favicon from the app's own files - its git repo, its uploaded archive, or (for a compose stack) its files on its server - and return it without saving it: updateAppLogo saves it. Errors if none is found.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => findAppLogo(id),
  }),
}));
