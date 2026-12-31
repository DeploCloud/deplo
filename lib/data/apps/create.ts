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
import { requireCapability, requireMembership } from "../../membership";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import {
  composeNamesOnNetwork,
  composeServicePort,
  detectDefaultApp,
} from "../../deploy/compose-stack/compose-read";
import { DEFAULT_ROLLBACK_KEEP } from "../../types/app";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { autoLinkAppEnv } from "../databases/autolink";
import { setSharedVarAppLink } from "../shared-vars/app-links";
import { isDatastoreImage } from "../../databases/images";
import type { App } from "../../types/app";
import { startDeployment } from "../../deploy/build/deploy-start";
import { autoReadEnvExample } from "../env/example";
import {
  claimPreferredAutoDomain,
  ensureAutoDomain,
  ensureExtraDomain,
} from "../domains/auto-domains";
import { isRoutableService } from "../domains/route-config";
import {
  blueprintWantsTls,
  instanceHost,
  rehostBlueprintHosts,
} from "../../deploy/domains";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import { wildcardIpFor } from "../ip-pool/binding";
import { isValidLogoValue } from "../../apps/logo-shared";
import { shrinkLogo } from "../../apps/logo-shrink";
import { logoToneFromDataUri } from "../../apps/logo-tone";
import { syncAppWebhook } from "../git/connections";
import { insertEnvVars, loadAppGraph } from "../app-graph-load";
import { appToRow, mountsToRows } from "../app-graph-rows/app";
import { assertContainerPort } from "./ports";
import { AppCreatedError } from "./created-error";
import { userFacingMessage } from "../../graphql/mask-error";
import { buildToRow, methodSettingsToRow } from "../app-graph-rows/build";
import { hasAppCapability } from "../node-access";
import { summarizeOne, type AppSummary } from "./summary";
import { resolveNewAppPlacement } from "./placement";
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
import { renameClashes } from "./name-clashes";
import { getStoreRelease, runsStoreRelease } from "../../templates/releases";
import { appStoreInstalls } from "../../db/schema/control-plane/app-store";
import { userError } from "../../i18n/user-error";
import { type Server } from "../../types/server";
import {
  claimsAHostname,
  cleanAppName,
  cleanComposeUpArgs,
  cleanMounts,
  type CreateAppInput,
  freeSlugs,
  imagePortFor,
  newAppBuild,
  newEnvVars,
} from "./new-app";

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
  const store = await storeReleaseFor(input);
  if (store)
    input = {
      ...input,
      source: "compose",
      repo: null,
      dockerImage: null,
      compose: store.compose,
      renameClashes: true,
    };
  assertImageRef(input.source, input.dockerImage);
  assertGitRepo(input.source, input.repo);
  assertComposeGiven(input.source, input.compose);
  assertContainerPort(input.build?.port);
  assertRootDirectory(input.build?.rootDirectory);

  if (input.sharedVarIds?.length) await requireCapability("manage_env");
  const pickServer = () => pickAppServer(input, membership.teamId);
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

  if (await claimsAHostname(input)) await requireCapability("manage_domains");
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
  const freeSlug = await freeSlugs(input.name);
  const slug = freeSlug();

  const { servers, server } = chosen ?? (await pickServer());
  const appId = newId("prj");
  const buildServerId = await pickBuildServer(input.buildServerId, servers);
  const composeUpArgs = cleanComposeUpArgs(input.composeUpArgs);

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
  const renameNotes = input.renameClashes
    ? await renameClashes(input, {
        teamId: membership.teamId,
        environmentId: placement.environmentId,
        serverId: server.id,
      })
    : [];

  if (input.mounts) input.mounts = cleanMounts(input.mounts);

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
    composeUpArgs,
    rollbackKeep: DEFAULT_ROLLBACK_KEEP,
    resources: null,
    healthCheck: null,
    latestDeploymentId: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  const appEnvVars = newEnvVars(input.env, project.id, userId);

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
            if (store)
              await tx.insert(appStoreInstalls).values({
                appId: project.id,
                templateSlug: store.template,
                variantSlug: store.variant,
                release: store.release,
                version: store.version,
                createdAt: project.createdAt,
                updatedAt: project.createdAt,
              });
          });
          break;
        } catch (e) {
          if (attempt < 5 && isUniqueViolation(e, "apps_slug_uq")) {
            project.slug = freeSlug();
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

  await giveAddresses(project, input, serverIp, imagePort);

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

async function storeReleaseFor(input: CreateAppInput) {
  if (!input.store) return null;
  const { templateSlug, variantSlug, release } = input.store;
  if (!(await runsStoreRelease(templateSlug, variantSlug, release)))
    throw userError("apps.store.needsNewerDeplo", { app: input.name });
  return getStoreRelease(templateSlug, variantSlug, release);
}

async function pickAppServer(
  input: Pick<CreateAppInput, "serverId" | "buildServerId">,
  teamId: string,
) {
  if (input.serverId || input.buildServerId)
    await assertServerChoiceAllowed(teamId);
  const servers = await listServersForTeam(teamId);
  if (input.serverId && !servers.some((s) => s.id === input.serverId))
    throw userError("apps.server.notInTeam");
  const deployable = servers.filter(canHostWorkloads);
  const picked = deployable.find((s) => s.id === input.serverId);
  if (input.serverId && !picked) throw userError("apps.server.noApps");
  if (picked) await assertQuotaServer(teamId, picked);
  const server =
    picked ??
    (await placeQuotaWorkload(teamId, deployable)) ??
    (await withoutRefused(deployable))[0];
  if (!server) throw userError("apps.server.noneAvailable");
  return { servers, server };
}

async function pickBuildServer(
  id: string | null | undefined,
  servers: Server[],
): Promise<string | null> {
  if (!id) return null;
  const picked = servers.find((b) => b.id === id);
  if (!picked) throw userError("apps.server.buildServerNotInTeam");
  if (picked.storageOnly) throw userError("apps.server.backupsOnlyBuild");
  if (picked.importOnly) throw userError("apps.server.migrationSource");
  await assertNotRefused(picked);
  return picked.id;
}

async function giveAddresses(
  app: App,
  input: CreateAppInput,
  ip: string | null,
  imagePort: number | null,
): Promise<void> {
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
    await ensureAutoDomain(app.id, {
      slug: app.slug,
      ip,
      preferred: input.autoDomain ?? undefined,
      preferredPath: input.autoDomainPath ?? undefined,
      defaultPort: detected?.port ?? app.build.port,
      defaultApp: detected?.service ?? null,
      certProvider,
    });

  for (const ex of input.extraDomains ?? []) {
    await ensureExtraDomain(app.id, ex.host.trim(), {
      port: ex.port,
      service: ex.service,
      pathPrefix: ex.path ?? undefined,
      slug: app.slug,
      ip,
      certProvider,
    });
  }
}
