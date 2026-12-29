import { authorizeComposeTraefik } from "./traefik-labels";
import { currentExtension } from "../../auth/request-context";
import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { isUniqueViolation } from "../../db/unique-violation";
import {
  apps as appsTable,
  appBuild as appBuildTable,
  appBuildMethodSettings as appBuildMethodSettingsTable,
  appMounts as appMountsTable,
} from "../../db/schema/control-plane/apps";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { needsOwnEnvironment, ownEnvironmentFor } from "./own-environment";
import {
  extensionAlone,
  requireCapability,
  requireMembership,
} from "../../membership";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { isReservedSharedName } from "../../deploy/compose-lint/reserved-names";
import { NETWORK_SLUG } from "../../deploy/network";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  namesOnNetwork,
  namesTakenOnNetwork,
  withNetworkLock,
} from "../name-clash";
import { renameClashingServices } from "../../migration/map/compose-rename";
import { renameHostTokens } from "../../migration/map/env";
import { KEY_RE, noteInput } from "../../env-file";
import { stackName } from "../../deploy/deploy-key";
import { appSlugTaken, hostNameClaims } from "../host-name-claims";
import {
  composeNamesOnNetwork,
  composeServicePort,
  detectDefaultApp,
} from "../../deploy/compose-stack/compose-read";
import {
  composeUpArgsIssue,
  parseComposeUpArgs,
} from "../../deploy/compose-args";
import { DEFAULT_ROLLBACK_KEEP } from "../../types/app";
import { encryptSecret } from "../../crypto";
import type { EnvEntryType } from "../../deploy/env-resolve";
import { recordActivity } from "../activity";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { autoLinkAppEnv } from "../database-autolink";
import { setSharedVarAppLink } from "../shared-vars/app-links";
import { imageExposedPort } from "../../registry/client";
import { isDatastoreImage } from "../../databases/images";
import { buildConfigFor } from "../../frameworks";
import type { App, DeploySource } from "../../types/app";
import type { BuildConfig, GitRepo } from "../../types/build";
import type { EnvTarget, EnvVar } from "../../types/env";
import { startDeployment } from "../../deploy/build/deploy-start";
import { autoReadEnvExample } from "../env-example";
import {
  claimPreferredAutoDomain,
  ensureAutoDomain,
  ensureExtraDomain,
} from "../domains/auto-domains";
import {
  isHostnameClaim,
  normalizePreferredHost,
} from "../domains/hostname-claim";
import { isRoutableService } from "../domains/route-config";
import {
  blueprintWantsTls,
  instanceHost,
  productionDomain,
  rehostBlueprintHosts,
} from "../../deploy/domains";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import { wildcardIpFor } from "../ip-pool/binding";
import { isValidLogoValue } from "../../apps/logo-shared";
import { shrinkLogo } from "../../apps/logo-shrink";
import { logoToneFromDataUri } from "../../apps/logo-tone";
import { getTemplateBlueprint } from "../../templates/blueprint";
import { DEFAULT_VARIANT_SLUG } from "@/lib/templates/types";
import {
  getTemplateVariant,
  templateLogoDataUri,
} from "@/lib/templates/catalog";
import {
  inputVariables,
  missingInputs,
  withoutInputs,
} from "@/lib/templates/inputs";
import { syncAppWebhook } from "../git-connections";
import { insertEnvVars, loadAppGraph } from "../app-graph-load";
import { appToRow, mountsToRows } from "../app-graph-rows/app";
import { assertContainerPort } from "./ports";
import { AppCreatedError } from "./created-error";
import { userFacingMessage } from "../../graphql/mask-error";
import { buildToRow, methodSettingsToRow } from "../app-graph-rows/build";
import { hasAppCapability } from "../node-access";
import { summarizeOne, type AppSummary } from "./summary";
import { resolveNewAppPlacement, resolvePlacement } from "./placement";
import { assertNotRefused, withoutRefused } from "../hosting/userns";
import { assertQuotaServer, placeQuotaWorkload } from "../quotas/placement";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";
import {
  assertComposeSavable,
  assertComposeGiven,
  assertGitRepo,
  assertImageRef,
  assertRootDirectory,
  scopeRepoCredentials,
} from "./source-guards";
import { userError } from "../../i18n/user-error";
import { generatedDomainZone } from "../instance-settings/generated-zone";

const APP_NAME_MAX = 60;

export function cleanAppName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw userError("apps.name.required");
  if (trimmed.length > APP_NAME_MAX)
    throw userError("apps.name.tooLong", { max: APP_NAME_MAX });
  return trimmed;
}

const MAX_MOUNT_BYTES = 1024 * 1024;

function cleanMountPath(raw: string): string {
  const rel = raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+/, "")
    .replace(/^(\.\/)+/, "")
    .replace(/\/$/, "");
  if (!rel || rel === ".") throw userError("apps.configFile.pathMissing");
  if (rel.split("/").some((seg) => seg === ".."))
    throw userError("apps.configFile.outsideFiles", { path: raw });
  if (/[\u0000-\u001f:$]/.test(rel))
    throw userError("apps.configFile.badCharacter", { path: raw });
  if (rel === ".env") throw userError("apps.files.envFile");
  return rel;
}

export interface CreateAppInput {
  name: string;
  source: DeploySource;
  repo: GitRepo | null;
  dockerImage?: string | null;
  logo?: string | null;
  logoFromTemplate?: boolean;
  compose?: string | null;
  env?: {
    key: string;
    value: string;
    type?: EnvEntryType;
    targets?: EnvTarget[];
    note?: string | null;
  }[];
  serverId?: string;
  buildServerId?: string | null;
  build?: Partial<BuildConfig>;
  autoDeploy?: boolean;
  composeService?: string | null;
  composePort?: number | null;
  extraDomains?:
    | { service: string; port: number; host: string; path?: string | null }[]
    | null;
  autoDomain?: string | null;
  autoDomainPath?: string | null;
  noAutoDomain?: boolean;
  mounts?: { filePath: string; content: string }[] | null;
  renameClashes?: boolean;
  composeUpArgs?: string | null;
  sharedVarIds?: string[] | null;
  folderId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
  deploy?: boolean;
  // A copy of an app still running elsewhere leaves its push webhook to the original.
  noWebhook?: boolean;
}

export interface CreateAppFromTemplateInput {
  templateSlug: string;
  variantSlug?: string;
  name?: string;
  serverId?: string;
  projectId?: string;
  environmentId?: string;
  folderId?: string;
  deploy?: boolean;
  /** A value for each of the variant's inputs, keyed by its env. */
  inputs?: Record<string, string>;
}

export interface ComposeNameClash {
  name: string;
  owner: string;
  renamedTo: string;
}

export async function composeNameClashes(
  input: Pick<
    CreateAppInput,
    "compose" | "serverId" | "folderId" | "projectId" | "environmentId"
  >,
): Promise<ComposeNameClash[]> {
  const { teamId } = await requireMembership();
  const compose = input.compose?.trim();
  if (!compose) return [];
  const placement = await resolvePlacement(input, teamId);
  const deployable = (await listServersForTeam(teamId)).filter(
    canHostWorkloads,
  );
  const server =
    deployable.find((s) => s.id === input.serverId) ??
    (await placeQuotaWorkload(teamId, deployable)) ??
    (await withoutRefused(deployable))[0];
  if (!server) return [];
  const taken = await namesOnNetwork(
    { teamId, environmentId: placement.environmentId, serverId: server.id },
    "",
  );
  const mine = [
    ...new Set(composeNamesOnNetwork(compose).map((n) => n.toLowerCase())),
  ].filter((n) => taken.has(n));
  if (mine.length === 0) return [];
  const { renames } = renameClashingServices(
    compose,
    new Set(mine),
    null,
    new Set(taken.keys()),
  );
  return mine.map((name) => ({
    name,
    owner: taken.get(name)!,
    renamedTo: renames.get(name) ?? name,
  }));
}

async function imagePortFor(
  input: Pick<CreateAppInput, "source" | "dockerImage" | "build">,
): Promise<number | null> {
  const image = input.dockerImage?.trim();
  if (input.source !== "docker-image" || !image || input.build?.port)
    return null;
  return await imageExposedPort(image).catch(() => null);
}

// A new app that builds and names no method lets Deplo pick it on every deploy.
function newAppBuild(
  input: Pick<CreateAppInput, "source" | "build">,
  imagePort: number | null,
): BuildConfig {
  const build = buildConfigFor(
    imagePort ? { ...input.build, port: imagePort } : input.build,
  );
  const builds = ["github", "git", "upload"].includes(input.source);
  const named =
    input.build?.buildMethod != null || input.build?.methodAuto != null;
  return builds && !named ? { ...build, methodAuto: true } : build;
}

export async function createApp(input: CreateAppInput): Promise<AppSummary> {
  const saved: { app?: App } = {};
  try {
    return await saveAndStartApp(input, saved);
  } catch (e) {
    if (!saved.app) throw e;
    // No deploy is on its way: a queued App would wait for one for good.
    await getDb()
      .update(appsTable)
      .set({ status: "idle", updatedAt: nowIso() })
      .where(
        and(
          eq(appsTable.id, saved.app.id),
          eq(appsTable.status, "queued"),
          isNull(appsTable.latestDeploymentId),
        ),
      );
    // An error from inside says nothing a person can use, and may carry what it was called with.
    const said =
      userFacingMessage(e) === null ? userError("generic") : (e as Error);
    if (said !== e) console.error(`[deplo] ${saved.app.id}, once created:`, e);
    throw new AppCreatedError(saved.app, said);
  }
}

async function saveAndStartApp(
  input: CreateAppInput,
  saved: { app?: App },
): Promise<AppSummary> {
  const { membership, userId } = await requireMembership();
  input = { ...input, name: cleanAppName(input.name) };
  assertImageRef(input.source, input.dockerImage);
  assertGitRepo(input.source, input.repo);
  assertComposeGiven(input.source, input.compose);
  assertContainerPort(input.build?.port);
  assertRootDirectory(input.build?.rootDirectory);

  if (input.sharedVarIds?.length) await requireCapability("manage_env");
  const pickServer = async () => {
    if (input.serverId || input.buildServerId)
      await assertServerChoiceAllowed(membership.teamId);
    const servers = await listServersForTeam(membership.teamId);
    if (input.serverId && !servers.some((s) => s.id === input.serverId))
      throw userError("apps.server.notInTeam");
    const deployable = servers.filter(canHostWorkloads);
    const picked = deployable.find((s) => s.id === input.serverId);
    if (input.serverId && !picked) throw userError("apps.server.noApps");
    if (picked) await assertQuotaServer(membership.teamId, picked);
    const server =
      picked ??
      (await placeQuotaWorkload(membership.teamId, deployable)) ??
      (await withoutRefused(deployable))[0];
    if (!server) throw userError("apps.server.noneAvailable");
    return { servers, server };
  };
  // Its ports go on the team's address on that very server, so it is picked before they are read.
  let chosen =
    input.compose && composePublishesPorts(input.compose)
      ? await pickServer()
      : null;
  const reach = await assertComposeSavable(
    input.compose,
    chosen
      ? { id: "", teamId: membership.teamId, serverId: chosen.server.id }
      : undefined,
  );
  const traefikLabelsBy = await authorizeComposeTraefik(input.compose);

  // What the hosting engine creates is named in the provider's own zone: generated, so nobody's claim.
  const zone = extensionAlone()?.badge.instancePermission
    ? await generatedDomainZone()
    : null;
  const claimsAHostname = [
    input.autoDomain,
    ...(input.extraDomains ?? []).map((e) => e.host),
  ].some(
    (host) =>
      isHostnameClaim(host) &&
      !(zone && normalizePreferredHost(host).endsWith(`.${zone}`)),
  );
  if (claimsAHostname) await requireCapability("manage_domains");
  // shortcut: a refusal further down leaves the empty Project behind; clean it up if it shows.
  if (
    !input.folderId &&
    !input.projectId &&
    !input.environmentId &&
    (await needsOwnEnvironment(membership.teamId))
  ) {
    // A placement refusal must come before the Project below is written.
    chosen ??= await pickServer();
    input = {
      ...input,
      ...(await ownEnvironmentFor(membership.teamId, input.name, userId)),
    };
  }
  // create_apps is gated on the DESTINATION: a per-folder grant can hold it where the team role does not.
  const placement = await resolveNewAppPlacement(input, membership.teamId);
  const actor = await actorName();
  const slugBase = input.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(NETWORK_SLUG, "app-$&");

  // A pending teardown, a database's stack or another app's volume under the slug keeps it taken,
  // or the new app adopts their data on the host.
  const claims = await hostNameClaims();
  const slugRoot = slugBase || `project-${newId("").slice(1, 6)}`;

  const taken = (s: string): boolean =>
    appSlugTaken(s, claims) || isReservedSharedName(stackName(s));
  let i = 1;
  let slug = slugRoot;
  while (taken(slug)) slug = `${slugRoot}-${i++}`;
  const nextSlug = (): string => {
    let s = `${slugRoot}-${i++}`;
    while (taken(s)) s = `${slugRoot}-${i++}`;
    return s;
  };

  const { servers, server } = chosen ?? (await pickServer());
  const appId = newId("prj");
  let buildServerId: string | null = null;
  if (input.buildServerId) {
    const picked = servers.find((b) => b.id === input.buildServerId);
    if (!picked) throw userError("apps.server.buildServerNotInTeam");
    if (picked.storageOnly) throw userError("apps.server.backupsOnlyBuild");
    if (picked.importOnly) throw userError("apps.server.migrationSource");
    await assertNotRefused(picked);
    buildServerId = picked.id;
  }

  const rawComposeArgs = input.composeUpArgs?.trim() || null;
  if (rawComposeArgs) {
    const issue = composeUpArgsIssue(rawComposeArgs);
    if (issue) throw userError(`apps.composeArgs.${issue.id}`, issue);
  }

  // A team holding an address on this server is reached there, so its generated names carry it.
  const serverIp = await wildcardIpFor(server, { teamId: membership.teamId });
  const hosts = rehostBlueprintHosts(
    {
      autoDomain: input.autoDomain,
      extraDomains: input.extraDomains,
      env: input.env,
    },
    instanceHost(),
    serverIp,
  );
  input.autoDomain = hosts.autoDomain;
  input.extraDomains = hosts.extraDomains;
  input.env = hosts.env;

  // ponytail: renamed before the lock, like the import; a concurrent clashing
  // create in the gap falls back to the refusal below, never to a collision.
  const renameNotes: ActivityText[] = [];
  if (input.renameClashes && input.compose) {
    const mine = new Set(
      composeNamesOnNetwork(input.compose).map((n) => n.toLowerCase()),
    );
    const taken = await namesTakenOnNetwork({
      teamId: membership.teamId,
      environmentId: placement.environmentId,
      serverId: server.id,
    });
    const renamed = renameClashingServices(
      input.compose,
      new Set([...taken].filter((n) => mine.has(n))),
      null,
      taken,
    );
    if (renamed.renames.size > 0) {
      const moved = (svc: string): string =>
        renamed.renames.get(svc.toLowerCase()) ?? svc;
      input.compose = renamed.compose;
      if (input.composeService)
        input.composeService = moved(input.composeService);
      input.extraDomains = input.extraDomains?.map((d) => ({
        ...d,
        service: moved(d.service),
      }));
      if (input.env) renameHostTokens(input.env, renamed.renames);
      input.mounts = input.mounts?.map((m) => {
        const e = { key: "", value: m.content };
        renameHostTokens([e], renamed.renames);
        return { ...m, content: e.value };
      });
      renameNotes.push(...renamed.changes);
    }
  }

  if (input.mounts)
    input.mounts = input.mounts.map((m) => {
      if (Buffer.byteLength(m.content ?? "", "utf8") > MAX_MOUNT_BYTES)
        throw userError("apps.configFile.tooLarge", { path: m.filePath });
      return { ...m, filePath: cleanMountPath(m.filePath) };
    });

  const isUpload = input.source === "upload";
  const imagePort = await imagePortFor(input);

  const logo =
    input.logo && isValidLogoValue(input.logo)
      ? await shrinkLogo(input.logo)
      : null;

  const project: App = {
    id: appId,
    name: input.name.trim(),
    slug,
    teamId: membership.teamId,
    folderId: placement.folderId,
    projectId: placement.projectId,
    environmentId: placement.environmentId,
    serverId: server.id,
    dataCopyError: "",
    migrationRunId: null,
    buildServerId,
    buildFallback: true,
    logo,
    logoTone: input.logoFromTemplate ? await logoToneFromDataUri(logo) : null,
    framework: null,
    frameworkOverride: null,
    source: input.source,
    repo: await scopeRepoCredentials(input.repo, membership.teamId),
    dockerImage: input.dockerImage ?? null,
    upload: null,
    compose: input.compose ?? null,
    mounts: input.mounts?.length ? input.mounts : null,
    build: newAppBuild(input, imagePort),
    productionUrl: null,
    status: isUpload ? "idle" : "queued",
    previewEnabled: false,
    cronEnabled: false,
    consoleEnabled: false,
    restartLoopGuard: true,
    screenshotsEnabled: true,
    restartWhenUnresponsive: true,
    restartsPausedAt: null,
    replicas: 1,
    stickySessions: false,
    autoDeploy: input.autoDeploy ?? true,
    deployHookEnabled: true,
    composeUpArgs: rawComposeArgs
      ? parseComposeUpArgs(rawComposeArgs).join(" ")
      : null,
    rollbackKeep: DEFAULT_ROLLBACK_KEEP,
    resources: null,
    healthCheck: null,
    latestDeploymentId: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  const now = nowIso();
  // A name given twice keeps its last value, as a pasted .env does.
  const givenEnv = new Map((input.env ?? []).map((e) => [e.key.trim(), e]));
  const appEnvVars: EnvVar[] = [...givenEnv.values()]
    .filter((e) => e.key.trim())
    .map((e) => {
      const key = e.key.trim();
      if (!KEY_RE.test(key))
        throw userError("apps.variableNameInvalid", { key });
      return {
        id: newId("env"),
        appId: project.id,
        key,
        valueEnc: encryptSecret(e.value),
        targets: e.targets?.length
          ? e.targets
          : (["production", "preview"] as EnvTarget[]),
        type: e.type ?? ("plain" as const),
        note: noteInput(e.note),
        databaseId: null,
        databaseUnlinked: false,
        createdByUserId: userId,
        createdByExtension: currentExtension(),
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        createdAt: now,
        updatedAt: now,
      } satisfies EnvVar;
    });

  // Refused before the App exists: after, a refused address would leave it saved without one.
  if (!input.noAutoDomain)
    await claimPreferredAutoDomain(
      membership.teamId,
      input.autoDomain,
      input.autoDomainPath,
    );

  await withNetworkLock(
    { teamId: membership.teamId, environmentId: placement.environmentId },
    async () => {
      if (input.compose != null)
        await assertNoNameClash({
          to: {
            teamId: membership.teamId,
            environmentId: placement.environmentId,
            serverId: server.id,
          },
          claims: composeNamesOnNetwork(input.compose),
          exceptId: "",
          subject: CLASH_SUBJECT.app,
        });
      for (let attempt = 0; ; attempt++) {
        try {
          await getDb().transaction(async (tx) => {
            // Re-asserted inside the tx so a concurrent setServerTeams restrict cannot land this app on a lost server.
            await assertServerAccessibleTx(tx, server.id, membership.teamId);

            await tx.insert(appsTable).values({
              ...appToRow(project),
              createdByUserId: userId,
              createdByExtension: currentExtension(),
              hostReachBy: reach.length > 0 ? userId : null,
              traefikLabelsBy,
            });
            await tx
              .insert(appBuildTable)
              .values(buildToRow(project.id, project.build));
            await tx
              .insert(appBuildMethodSettingsTable)
              .values(
                methodSettingsToRow(project.id, project.build.methodSettings),
              );
            const mountRows = mountsToRows(project.id, project.mounts);
            if (mountRows.length > 0)
              await tx.insert(appMountsTable).values(mountRows);
            if (appEnvVars.length > 0) await insertEnvVars(tx, appEnvVars);
          });
          break;
        } catch (e) {
          if (attempt < 5 && isUniqueViolation(e, "apps_slug_uq")) {
            project.slug = slug = nextSlug();
            continue;
          }
          throw e;
        }
      }
    },
  );
  saved.app = project;
  await recordActivity(
    "app",
    activityText("apps.created", { app: project.name }),
    actor,
    project.id,
  );
  for (const text of renameNotes)
    await recordActivity("app", text, actor, project.id);
  if (appEnvVars.length > 0) await autoLinkAppEnv(project.id);
  // Beside the rest: the first deploy does not wait for the git provider to answer.
  const webhook = input.noWebhook
    ? null
    : syncAppWebhook(project.repo).catch(() => {});

  const ip = serverIp;
  // Named by a template or another panel, so held to the rule every domain is.
  const composeService =
    input.composeService &&
    isRoutableService(input.compose, input.composeService)
      ? input.composeService
      : null;
  const namedPort = composeService
    ? composeServicePort(input.compose ?? null, composeService)
    : null;
  const detected =
    composeService && (input.composePort ?? namedPort)
      ? {
          service: composeService,
          port: (input.composePort ?? namedPort)!,
        }
      : input.compose
        ? detectDefaultApp(input.compose)
        : null;

  const certProvider = blueprintWantsTls(
    [input.autoDomain, ...(input.extraDomains ?? []).map((e) => e.host)],
    [
      input.compose,
      ...(input.env ?? []).map((e) => e.value),
      ...(input.mounts ?? []).map((m) => m.content),
    ],
  )
    ? "letsencrypt"
    : "none";

  // An address only where traffic has somewhere to land: a stack of workers gets none.
  const imageIsWeb =
    input.source !== "docker-image" ||
    (!isDatastoreImage(input.dockerImage) &&
      (input.build?.port != null || imagePort != null));
  const wantsAddress = input.compose ? detected != null : imageIsWeb;

  // An empty autoDomain is a caller asking for none, as an importer's noAutoDomain is.
  const noAutoDomain = input.noAutoDomain || input.autoDomain === "";
  if (!noAutoDomain && (input.autoDomain || wantsAddress))
    await ensureAutoDomain(project.id, {
      slug,
      ip,
      preferred: input.autoDomain ?? undefined,
      preferredPath: input.autoDomainPath ?? undefined,
      defaultPort: detected?.port ?? project.build.port,
      defaultApp: detected?.service ?? null,
      certProvider,
    });

  for (const ex of input.extraDomains ?? []) {
    await ensureExtraDomain(project.id, ex.host.trim(), {
      port: ex.port,
      service: ex.service,
      pathPrefix: ex.path ?? undefined,
      slug,
      ip,
      certProvider,
    });
  }

  for (const varId of input.sharedVarIds ?? []) {
    await setSharedVarAppLink(varId, project.id, true);
  }

  // The app's page lists what its .env.example asks for before any deploy runs.
  const born = await loadAppGraph(project.id);
  if (born?.repo)
    autoReadEnvExample(project.id, born.repo, born.build.rootDirectory);

  const wantsDeploy = input.deploy !== false;
  // create_apps is not deploy_apps: the first deploy is asked for separately, else the app is born idle.
  if (
    !isUpload &&
    wantsDeploy &&
    (await hasAppCapability(project.id, "deploy_apps"))
  ) {
    await startDeployment(project.id, {
      environment: "production",
      creator: actor,
      commitMessage: "Initial deployment",
    });
  } else if (!isUpload) {
    await getDb()
      .update(appsTable)
      .set({ status: "idle", updatedAt: nowIso() })
      .where(eq(appsTable.id, project.id));
  }

  await webhook;
  return summarizeOne((await loadAppGraph(project.id))!);
}

export async function createAppFromTemplate(
  input: CreateAppFromTemplateInput,
): Promise<AppSummary> {
  const template = await getTemplateVariant(
    input.templateSlug,
    input.variantSlug?.trim() || DEFAULT_VARIANT_SLUG,
  );
  if (!template) throw userError("apps.templateUnavailable");
  const { inputs } = template.variant;
  const values = input.inputs ?? {};
  const missing = missingInputs(inputs, values);
  if (missing.length)
    throw userError("apps.templateInputsMissing", {
      names: missing.map((i) => i.env).join(", "),
    });

  const autoDomain = productionDomain(
    template.slug,
    instanceHost(),
    await generatedDomainZone(),
  );
  const blueprint = getTemplateBlueprint(template, { domain: autoDomain });
  const logo = await templateLogoDataUri(template.variant.logo);

  return createApp({
    name: input.name?.trim() || template.name,
    source: "compose",
    repo: null,
    logo,
    logoFromTemplate: true,
    compose: blueprint.compose,
    env: [
      ...withoutInputs(blueprint.env, inputs),
      ...inputVariables(inputs, values).map(({ key, value, secret }) => ({
        key,
        value,
        type: secret ? ("secret" as const) : ("plain" as const),
      })),
    ],
    autoDeploy: false,
    composeService: blueprint.expose?.service ?? null,
    composePort: blueprint.expose?.port ?? null,
    extraDomains: blueprint.exposes.slice(1).map((expose) => ({
      service: expose.service,
      port: expose.port,
      host: expose.host ?? "",
      path: expose.path ?? null,
    })),
    autoDomain: blueprint.expose ? autoDomain : null,
    autoDomainPath: blueprint.expose?.path ?? null,
    mounts: blueprint.mounts,
    serverId: input.serverId,
    projectId: input.projectId ?? null,
    environmentId: input.environmentId ?? null,
    folderId: input.folderId ?? null,
    deploy: input.deploy ?? false,
    renameClashes: true,
  });
}
