import { normalizeBuildMethod } from "../../../frameworks";
import type { BuildConfig, BuildMethodSettings } from "../../../types/build";
import type {
  SourceApplication,
  SourceCompose,
  SourceDomain,
  SourceDomainRules,
  SourceMount,
} from "../../model";
import type { Note } from "../../note";
import type {
  DeploExport,
  DeploExportApp,
  DeploExportDomain,
} from "../export-shape";
import { appEnv } from "./env";
import { gitCredentialOf, repoFields } from "./git-source";
import { placementOf } from "./placement";
import { backupHistoryOf, backupsOf, cronNotes } from "./schedules";

function domainsOf(
  a: DeploExportApp,
  compose: boolean,
): {
  domains: SourceDomain[];
  notes: string[];
} {
  const notes: string[] = [];
  const domains = a.domains.map((d, i): SourceDomain => ({
    domainId: `${a.id}:${i}`,
    host: d.host,
    https: d.https,
    port: d.port,
    path: d.pathPrefix || "/",
    stripPath: d.stripPrefix,
    serviceName: d.service,
    domainType: compose ? "compose" : "application",
    certificateType:
      d.certProvider === "custom"
        ? "custom"
        : d.certProvider === "none" || d.certProvider === "cloudflare"
          ? "none"
          : "letsencrypt",
    enabled: !d.redirectTo,
    generated: d.generated,
    primary: d.primary,
    nativeRules: rulesOf(d),
  }));
  if (a.domains.some((d) => d.securityHeaders === undefined))
    notes.push(
      "{panel} is too old to hand over its domains' Middlewares, Allowed origins and Security headers, so they arrive with this Deplo's defaults. Check them under Domains.",
    );
  return { domains, notes };
}

function rulesOf(d: DeploExportDomain): SourceDomainRules {
  const entrypoint =
    d.entrypoint === "web" || d.entrypoint === "websecure"
      ? d.entrypoint
      : null;
  return {
    entrypoint,
    middlewares: d.middlewares,
    corsOrigins: d.corsOrigins,
    securityHeaders: d.securityHeaders,
    proxied: d.proxied,
    redirectTo: d.redirectTo,
    ...(d.certProvider === "custom"
      ? { certificate: d.certificate ?? { withheld: "old" } }
      : {}),
  };
}

function mountsOf(a: DeploExportApp, compose: boolean): SourceMount[] {
  const content = new Map(a.files.map((f) => [f.filePath, f.content]));
  if (compose)
    return a.files.map((f, i) => ({
      mountId: `${a.id}:file:${i}`,
      type: "file",
      filePath: f.filePath,
      content: f.content,
      mountPath: "",
    }));
  return a.volumes.map((v, i): SourceMount => {
    const mountId = `${a.id}:${i}`;
    if (v.type === "host")
      return {
        mountId,
        type: "bind",
        hostPath: v.hostPath,
        mountPath: v.mountPath,
        readOnly: v.readOnly,
      };
    if (v.type === "app")
      return {
        mountId,
        type: "file",
        filePath: v.projectPath,
        content: content.get(v.projectPath ?? "") ?? "",
        mountPath: v.mountPath,
        readOnly: v.readOnly,
      };
    return {
      mountId,
      type: "volume",
      volumeName: v.name,
      mountPath: v.mountPath,
      readOnly: v.readOnly,
    };
  });
}

export function sourceApplication(
  x: DeploExport,
  a: DeploExportApp,
): SourceApplication | SourceCompose {
  const compose = a.source === "compose";
  const env = appEnv(x, a);
  const { domains, notes: domainNotes } = domainsOf(a, compose);
  const history = backupHistoryOf(a);
  const notes: Note[] = [
    ...a.notes,
    ...domainNotes,
    ...history.notes,
    ...cronNotes(a),
  ];
  if (a.source === "upload" && !a.upload)
    notes.push(
      a.upload === undefined
        ? "{panel} is too old to hand over its uploaded archive. Upload it again here before deploying."
        : "It had no archive uploaded on {panel}. Upload one here before deploying.",
    );
  if (a.rollbackKeep === undefined)
    notes.push(
      "{panel} is too old to hand over its compose flags, rollback count and deploy hook switch, so they start at Deplo's defaults. Check them under Settings.",
    );
  if (a.preview === undefined && a.previewEnabled)
    notes.push(
      "{panel} is too old to hand over its preview settings, so only previews being on came across. Check them under Previews.",
    );
  const common = {
    name: a.name,
    appName: a.slug,
    envEntries: env.envEntries,
    secretEnvKeys: env.secretEnvKeys,
    productionOnlyEnvKeys: env.productionOnlyEnvKeys,
    sharedRefs: env.sharedRefs,
    domains,
    mounts: mountsOf(a, compose),
    autoDeploy: a.autoDeploy,
    serverId: a.serverId,
    environmentId: placementOf(x, a).environmentId,
    backups: backupsOf(a.backups),
    backupRuns: history.backupRuns,
    routingPort: a.build.port,
    cronEnabled: a.cronEnabled ?? null,
    platformNotes: notes,
    previewEnvEntries: env.previewEnvEntries,
    previewSecretEnvKeys: env.previewSecretEnvKeys,
    nativePreview: a.preview
      ? { enabled: a.previewEnabled, ...a.preview }
      : undefined,
    registriesCarried: x.registries !== undefined,
    nativeOps:
      a.rollbackKeep === undefined
        ? undefined
        : {
            composeUpArgs: a.composeUpArgs ?? null,
            rollbackKeep: a.rollbackKeep,
            deployHook: a.deployHook ?? { enabled: true, used: false },
          },
  };
  if (compose)
    return {
      ...common,
      composeId: a.id,
      composeFile: a.compose,
      sourceType: "raw",
    } satisfies SourceCompose;

  const m = a.build.methodSettings;
  const origin: Partial<SourceApplication> =
    a.source === "docker-image"
      ? { sourceType: "docker", dockerImage: a.dockerImage }
      : a.source === "upload"
        ? { sourceType: "drop", upload: a.upload ?? null }
        : repoFields(a.repo);
  const git: ReturnType<typeof gitCredentialOf> =
    a.source === "docker-image" || a.source === "upload"
      ? { notes: [] }
      : gitCredentialOf(x, a.repo);
  notes.push(...git.notes);
  const build = liveBuild(a.build);
  return {
    ...common,
    ...origin,
    ...(git.gitConnection !== undefined
      ? { gitConnection: git.gitConnection }
      : {}),
    applicationId: a.id,
    sourceType: origin.sourceType ?? "git",
    buildType: a.build.buildMethod,
    dockerfile: m.dockerfilePath ?? null,
    dockerContextPath: m.dockerContextPath ?? null,
    dockerBuildStage: m.dockerBuildStage ?? null,
    isStaticSpa: m.staticSinglePageApp ?? null,
    publishDirectory: build.outputDirectory ?? null,
    buildPath: a.build.rootDirectory || null,
    installCommand: a.build.installCommand,
    buildCommand: a.build.buildCommand,
    command: a.source === "docker-image" ? null : a.build.startCommand,
    isPreviewDeploymentsActive: a.previewEnabled,
    ports: a.ports.map((p) => ({
      portId: p.id,
      publishedPort: p.published,
      targetPort: p.target,
      protocol: p.protocol,
    })),
    security: a.basicAuth.map((b, i) => ({
      securityId: `${a.id}:auth:${i}`,
      username: b.username,
      password: b.password,
    })),
    healthCheck: a.healthCheck,
    icon: a.logo,
    nativeBuild: build,
    nativeResources: a.resources,
  } satisfies SourceApplication;
}

type RetiredSettings = {
  railpackVersion?: string;
  nixpacksPublishDirectory?: string;
};

// An older Deplo still sends the builders Railpack replaced; the folder a Nixpacks app served stays served.
function liveBuild(b: BuildConfig): Partial<BuildConfig> {
  const methodSettings: BuildMethodSettings & RetiredSettings = {
    ...b.methodSettings,
  };
  const publish = methodSettings.nixpacksPublishDirectory?.trim();
  delete methodSettings.railpackVersion;
  delete methodSettings.nixpacksPublishDirectory;
  const build: Partial<BuildConfig> = {
    ...b,
    buildMethod: normalizeBuildMethod(b.buildMethod) ?? "railpack",
    methodSettings,
  };
  if ((b.buildMethod as string) === "nixpacks" && publish && !b.outputDirectory)
    build.outputDirectory = publish;
  // A pending cache clear is this host's housekeeping, not a setting.
  delete build.buildCacheClearPending;
  return build;
}
