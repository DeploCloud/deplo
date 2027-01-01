import { builder } from "../../builder";
import { ResourceLimitsRef } from "../resource-limits";
import { HealthCheckRef } from "../health-check";
import {
  DeploySourceEnum,
  AppStatusEnum,
  GitProviderKindEnum,
  GitTriggerEnum,
} from "../enums";
import { DeploymentRef } from "./deployment-object";
import { getAppById, repoForReader } from "@/lib/data/apps/listing";
import { summarizeOne, type AppSummary } from "@/lib/data/apps/summary";
import { effectiveFramework } from "@/lib/apps/framework-catalog";
import { listDeployments } from "@/lib/data/deployments/deployment-queries";
import { redactComposeForDisplay } from "@/lib/deploy/compose-redact";
import { MOUNT_PROPAGATIONS } from "@/lib/types/container";
import type { PublishedPort, VolumeMount } from "@/lib/types/container";
import type { GitRepo } from "@/lib/types/build";
import { hasAppCapability } from "@/lib/data/node-access";
import { isStoreManaged } from "@/lib/data/app-store/guard";
import { userError } from "../../../i18n/user-error";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

export const MountPropagationEnum = builder.enumType("MountPropagation", {
  description:
    "How mounts appearing UNDER a host bind mount cross between the server and " +
    "the container. Null is docker's `rprivate` default: the container sees only " +
    "the submounts that existed when it started, so a network disk, a FUSE share " +
    "or a volume another container mounts there never appears. `rslave` keeps " +
    "following the server; `rshared` is two-way. Host binds only - docker rejects " +
    "the option on a managed volume.",
  values: MOUNT_PROPAGATIONS,
});

export const PortProtocolEnum = builder.enumType("PortProtocol", {
  values: ["tcp", "udp"] as const,
});

// An enum, not a String: an unknown value used to fall through to a managed volume, with no error.
export const VolumeKindEnum = builder.enumType("VolumeKind", {
  description:
    'What the mount is: "named" is a Volume Deplo creates and keeps, "app" a ' +
    'File in the app\'s own files directory, "host" a Bind to a folder that ' +
    "already exists on the server.",
  values: ["named", "app", "host"] as const,
});

const GitRepoRef = builder.objectRef<GitRepo>("GitRepo").implement({
  description:
    "The repository an app deploys from, as updateAppSource takes it back in GitRepoInput.",
  fields: (t) => ({
    provider: t.field({
      type: GitProviderKindEnum,
      resolve: (r) => r.provider,
    }),
    url: t.exposeString("url"),
    repo: t.exposeString("repo"),
    branch: t.exposeString("branch"),
    installationId: t.id({
      nullable: true,
      resolve: (r) => r.installationId ?? null,
    }),
    connectionId: t.id({
      nullable: true,
      resolve: (r) => r.connectionId ?? null,
    }),
    triggerType: t.field({
      type: GitTriggerEnum,
      nullable: true,
      resolve: (r) => r.triggerType ?? null,
    }),
    watchPaths: t.stringList({
      nullable: true,
      resolve: (r) => r.watchPaths ?? [],
    }),
    submodules: t.boolean({
      nullable: true,
      resolve: (r) => r.submodules ?? false,
    }),
  }),
});

const VolumeRef = builder.objectRef<VolumeMount>("Volume").implement({
  description:
    "A persistent volume mounted into an app - a docker named volume, an " +
    "app-files bind, or a host bind mount.",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    type: t.field({ type: VolumeKindEnum, resolve: (v) => v.type ?? "named" }),
    name: t.exposeString("name"),
    projectPath: t.exposeString("projectPath", { nullable: true }),
    hostPath: t.exposeString("hostPath", { nullable: true }),
    service: t.string({ nullable: true, resolve: (v) => v.service ?? null }),
    mountPath: t.exposeString("mountPath"),
    readOnly: t.exposeBoolean("readOnly"),
    origin: t.string({
      nullable: true,
      description:
        "Why Deplo made this Volume itself: `image` when the image declares the path, `compose` when the compose file mounts it with no name. Null for one a person added.",
      resolve: (v) => v.origin ?? null,
    }),
    propagation: t.field({
      type: MountPropagationEnum,
      nullable: true,
      resolve: (v) => v.propagation ?? null,
    }),
  }),
});

const PublishedPortRef = builder
  .objectRef<PublishedPort>("PublishedPort")
  .implement({
    description:
      "A host port an app publishes, for what the proxy cannot route - a game " +
      "server, an SMTP relay, a database the app exposes.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      published: t.exposeInt("published", {
        description: "The port on the host.",
      }),
      target: t.exposeInt("target", {
        description: "The port inside the container.",
      }),
      protocol: t.field({ type: PortProtocolEnum, resolve: (p) => p.protocol }),
    }),
  });

export const AppRef = builder.objectRef<AppSummary>("App").implement({
  description: "A deployable application owned by a team.",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    name: t.exposeString("name"),
    slug: t.exposeString("slug"),
    teamId: t.exposeID("teamId"),
    folderId: t.exposeID("folderId", { nullable: true }),
    projectId: t.field({
      type: "ID",
      nullable: true,
      description: "The Project container this app belongs to, if any.",
      resolve: (p) => p.projectId ?? null,
    }),
    serverId: t.exposeID("serverId"),
    buildServerId: t.id({
      nullable: true,
      description:
        "The server that BUILDS this app's image, when that is not `serverId`. Null is Automatic: a build-only server if the fleet has one this team can reach and its architecture matches, otherwise build where the app runs. Setting it to `serverId` means 'always build on this app's own server'. Ignored by a compose stack and a docker-image source, neither of which Deplo builds.",
      resolve: (p) => p.buildServerId ?? null,
    }),
    buildFallback: t.boolean({
      description:
        "Build somewhere else when this app's build server cannot be reached, saying so in the deploy log: the servers marked as a build fallback (the Deplo host by default), then the app's own server. True by default. False fails the deploy instead, for whoever chose a small deploy server on purpose.",
      resolve: (p) => p.buildFallback,
    }),
    logo: t.exposeString("logo", { nullable: true }),
    logoTone: t.exposeString("logoTone", {
      nullable: true,
      description:
        'The plate this app\'s icon needs to stay visible: "dark" for a mark drawn only in black, "light" for one drawn only in white. Set only when the logo came from a template - an uploaded or detected one is drawn exactly as it is.',
    }),
    dataCopyError: t.string({
      description:
        "Why this app's data did not arrive, when a migration tried to copy it and could not. Empty for every app that was never migrated and every copy that worked. While it is set, deploying and starting this app are refused - its volumes are empty or half written - and `deployWithoutMigratedData` is how someone accepts that and unblocks it.",
      resolve: (r) => localizeErrorText(currentLocale(), r.dataCopyError),
    }),
    framework: t.string({
      nullable: true,
      description:
        "The JavaScript framework backing this app " +
        '("nextjs", "astro", "nestjs", …), or null when none was found or the ' +
        "app doesn't build with Railpack. Detected on every deploy, unless " +
        "updateAppSettings has corrected it - in which case that choice is what " +
        "this returns.",
      resolve: (p) => effectiveFramework(p),
    }),
    frameworkDetected: t.exposeString("framework", {
      nullable: true,
      description:
        "What the LAST DEPLOY actually read from the source, ignoring any " +
        "correction. Equals `framework` unless the user overrode it.",
    }),
    source: t.field({ type: DeploySourceEnum, resolve: (p) => p.source }),
    dockerImage: t.exposeString("dockerImage", { nullable: true }),
    repo: t.field({
      type: GitRepoRef,
      nullable: true,
      description:
        "Where a git app is cloned from; null for any other source. A credential in its URL is left out unless you can configure the app.",
      resolve: async (p) => (await repoForReader(p)) ?? null,
    }),
    compose: t.string({
      nullable: true,
      description:
        "The authored compose file; null for an app that follows the App Store (`store`), which owns it. Its inline values are masked unless you can configure the app.",
      resolve: async (p) =>
        p.compose == null || (await isStoreManaged(p.id))
          ? null
          : (await hasAppCapability(p.id, "configure_apps"))
            ? p.compose
            : redactComposeForDisplay(p.compose),
    }),
    volumes: t.field({
      type: [VolumeRef],
      description: "Persistent volumes mounted into this app.",
      resolve: (p) => p.volumes ?? [],
    }),
    ports: t.field({
      type: [PublishedPortRef],
      description:
        "Host ports this app publishes. Empty for a compose stack, which " +
        "publishes its own in its compose file.",
      resolve: (p) => p.ports ?? [],
    }),
    resources: t.field({
      type: ResourceLimitsRef,
      nullable: true,
      description:
        "Per-app resource caps applied at deploy time, or null when the app " +
        "has no limits set.",
      resolve: (p) => p.resources,
    }),
    healthCheck: t.field({
      type: HealthCheckRef,
      nullable: true,
      description:
        "The health check baked into this app's compose, or null when it has none.",
      resolve: (p) => p.healthCheck,
    }),
    productionUrl: t.exposeString("productionUrl", { nullable: true }),
    status: t.field({ type: AppStatusEnum, resolve: (p) => p.status }),
    autoDeploy: t.exposeBoolean("autoDeploy"),
    consoleEnabled: t.exposeBoolean("consoleEnabled", {
      description: "Whether members holding open_app_console may open a shell.",
    }),
    deployHookEnabled: t.exposeBoolean("deployHookEnabled", {
      description:
        "Whether this app's deploy hook answers. The hook URL itself is never " +
        "a field - read it back with revealAppDeployHook.",
    }),
    restartLoopGuard: t.exposeBoolean("restartLoopGuard", {
      description:
        "Whether Deplo stops this app's container once it has restarted 10 " +
        "times in half an hour. On by default; off lets it keep crashing.",
    }),
    restartWhenUnresponsive: t.exposeBoolean("restartWhenUnresponsive", {
      description:
        "Whether the server agent restarts this app when it stops answering. On by default.",
    }),
    restartsPausedAt: t.string({
      nullable: true,
      description:
        "When the server agent paused those restarts because the app kept failing; null while they are on.",
      resolve: (p) => p.restartsPausedAt,
    }),
    replicas: t.exposeInt("replicas", {
      description:
        "How many replicas of this single-image app run on its server (1 to 10).",
    }),
    stickySessions: t.exposeBoolean("stickySessions", {
      description:
        "Whether a cookie keeps each visitor on the same replica. Only applies with more than one.",
    }),
    screenshotsEnabled: t.exposeBoolean("screenshotsEnabled", {
      description:
        "Whether Deplo takes a light and a dark picture of the site after " +
        "each deploy. On by default; off deletes the saved pictures.",
    }),
    restartLoopStoppedAt: t.exposeString("restartLoopStoppedAt", {
      nullable: true,
      description:
        "When restart loop protection last stopped this app, or null. Cleared " +
        "by a start or a successful deploy.",
    }),
    composeUpArgs: t.exposeString("composeUpArgs", {
      nullable: true,
      description:
        "Extra flags this app appends to the `docker compose up` that brings " +
        "it up, or null for the untouched command. Additive only - the flags " +
        "that choose the project, stack file or env-file are refused.",
    }),
    rollbackKeep: t.exposeInt("rollbackKeep", {
      description:
        "How many previous deployments this app can be rolled back to (0-20, " +
        "default 1). Retention: its server keeps this many of the app's images " +
        "behind the running one, at most 1 while its disk is almost full. 0 means there is nothing to go back to.",
    }),
    domainCount: t.exposeInt("domainCount"),
    createdAt: t.exposeString("createdAt"),
    updatedAt: t.exposeString("updatedAt"),
    latestDeployment: t.field({
      type: DeploymentRef,
      nullable: true,
      resolve: (p) => p.latestDeployment,
    }),
    deployments: t.field({
      type: [DeploymentRef],
      description:
        "The app's most recent deployments, newest first (capped so a nested " +
        "query can't fan out over the whole history + per-deployment logs).",
      resolve: (p, _args, ctx) => deploymentsOf(ctx, p.id),
    }),
  }),
});

type AppDeployments = Awaited<ReturnType<typeof listDeployments>>;
const loaders = new WeakMap<
  object,
  (appId: string) => Promise<AppDeployments>
>();

// Every App.deployments in one execution shares one read (REL-14).
function deploymentsOf(ctx: object, appId: string): Promise<AppDeployments> {
  let load = loaders.get(ctx);
  if (!load) loaders.set(ctx, (load = batchedDeployments()));
  return load(appId);
}

function batchedDeployments(): (appId: string) => Promise<AppDeployments> {
  let queue: Map<string, PromiseWithResolvers<AppDeployments>> | null = null;
  return (appId) => {
    if (!queue) {
      const batch = (queue = new Map());
      // One promise hop, never a macrotask: graphql-js asks for a list's items in one loop.
      void Promise.resolve().then(() => {
        queue = null;
        listDeployments({ appIds: [...batch.keys()], perApp: 100 }).then(
          (rows) => {
            const byApp = Map.groupBy(rows, (r) => r.appId);
            for (const [id, waiter] of batch)
              waiter.resolve(byApp.get(id) ?? []);
          },
          (e: unknown) => {
            for (const waiter of batch.values()) waiter.reject(e);
          },
        );
      });
    }
    let waiter = queue.get(appId);
    if (!waiter) queue.set(appId, (waiter = Promise.withResolvers()));
    return waiter.promise;
  };
}

export async function reloadApp(id: string): Promise<AppSummary> {
  const app = await getAppById(id);
  if (!app || app.deletingAt) throw userError("apps.notFound");
  return summarizeOne(app);
}
