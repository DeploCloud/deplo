import { TraefikLabelsForm } from "@/components/apps/settings/traefik-labels-form";
import { getAppTraefikLabels } from "@/lib/data/apps/traefik-labels";
import { canConfigureTraefik } from "@/lib/membership";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Hammer, SlidersHorizontal, Sparkles } from "lucide-react";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { deployHookUrlMasked } from "@/lib/data/deployments/deploy-hook";
import { listBuildServerChoices } from "@/lib/data/servers/roster";
import { RESTART_CAPABILITY } from "@/lib/infra/agent-client/hello-capabilities";
import { hasAppCapability } from "@/lib/data/node-access";
import { canExposePorts } from "@/lib/membership";
import { dedicatedIpHint } from "@/lib/data/quotas/quota";
import { listAppCronJobs } from "@/lib/data/crons/listing";
import {
  RowsCard,
  SettingsSection,
} from "@/components/apps/settings/settings-shared";
import { DangerSettings } from "@/components/apps/settings/danger-settings";
import { RebuildContainerRow } from "@/components/apps/settings/rebuild-container-row";
import { ConsoleSettingsForm } from "@/components/apps/settings/console-settings-form";
import { HealthCheckForm } from "@/components/apps/settings/health-check-form";
import { RestartWhenUnresponsiveForm } from "@/components/apps/settings/restart-when-unresponsive-form";
import { RestartLoopForm } from "@/components/apps/settings/restart-loop-form";
import { ReplicasForm } from "@/components/apps/settings/replicas-form";
import { StickySessionsForm } from "@/components/apps/settings/sticky-sessions-form";
import { serverLacks } from "@/lib/infra/agent-client/preflight";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { stackReplicas } from "@/lib/deploy/compose-stack/stand-in";
import { REPLICAS_CAPABILITY, replicasRefusal } from "@/lib/deploy/replicas";
import { ScreenshotsForm } from "@/components/apps/settings/screenshots-form";
import { PublishedPortsForm } from "@/components/apps/settings/published-ports-form";
import { CronSettingsForm } from "@/components/crons/cron-settings-form";
import { BuildCachePanel } from "@/components/apps/settings/build-cache-panel";
import { BuildServerPanel } from "@/components/apps/settings/build-server-panel";
import { heldByStoreUpdate } from "@/lib/data/app-store/guard";
import { getStoreAppMatch } from "@/lib/data/app-store/read";
import {
  CustomizeRow,
  KeepUpdatedRow,
} from "@/components/apps/settings/store-app-rows";
import { ComposeArgsPanel } from "@/components/apps/settings/compose-args-panel";
import { DeployHookPanel } from "@/components/apps/settings/deploy-hook-panel";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { providerFor } from "@/lib/git/providers/registry";
import { appBuildsItsOwnImage, usesComposeStack } from "@/lib/utils";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("advanced") };
}

export default async function AppAdvancedSettingsPage(
  props: PageProps<"/[team]/apps/[slug]/settings/advanced">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const [
    canConsole,
    canCron,
    mayExposePorts,
    buildServerChoices,
    traefikAllowed,
    canConfigure,
    restartNeedsNewerAgent,
  ] = await Promise.all([
    hasAppCapability(project.id, "open_app_console"),
    hasAppCapability(project.id, "manage_crons"),
    canExposePorts({ serverId: project.serverId, id: project.id }),
    listBuildServerChoices(),
    canConfigureTraefik(),
    hasAppCapability(project.id, "configure_apps"),
    serverLacks(project.serverId, RESTART_CAPABILITY),
  ]);
  const mayConfigureTraefik = traefikAllowed && canConfigure;
  const needsDedicatedIp = await dedicatedIpHint(
    project.teamId,
    mayExposePorts,
    { serverId: project.serverId, id: project.id },
  );

  const isComposeStack = usesComposeStack(project);
  const refusal = replicasRefusal(project, 2);
  const buildsOwnImage = appBuildsItsOwnImage(project);
  const providerTriggers =
    project.source === "github" ||
    (Boolean(project.repo?.connectionId) &&
      providerFor(project.repo?.provider ?? "git").api != null);
  const [traefikLabels, cron, hookUrl] = await Promise.all([
    mayConfigureTraefik && !isComposeStack
      ? getAppTraefikLabels(project.id)
      : null,
    canCron ? listAppCronJobs(project.id) : null,
    providerTriggers ? null : deployHookUrlMasked(project.id),
  ]);
  const t = await getTranslations("appSettings");
  const tn = await getTranslations("shell.nav.label");

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={SlidersHorizontal}
        title={tn("advanced")}
        docs="build.advanced"
        info={t("sections.advancedInfo")}
      />

      <RowsCard
        icon={Sparkles}
        title={t("sections.features")}
        info={t("sections.featuresInfo")}
        docs="build.advanced"
      >
        <CapabilityFieldset cap="configure_apps">
          <ConsoleSettingsForm
            appId={project.id}
            slug={slug}
            enabled={project.consoleEnabled}
            canConsole={canConsole}
          />
        </CapabilityFieldset>

        <CapabilityFieldset cap="manage_crons">
          <CronSettingsForm
            targetKind="app"
            targetId={project.id}
            enabled={cron?.enabled ?? project.cronEnabled}
            jobCount={cron?.jobs.length ?? 0}
          />
        </CapabilityFieldset>

        {project.source !== "compose" && (
          <CapabilityFieldset cap="configure_apps">
            <HealthCheckForm
              appId={project.id}
              healthCheck={project.healthCheck}
            />
          </CapabilityFieldset>
        )}

        <CapabilityFieldset cap="configure_apps">
          <RestartWhenUnresponsiveForm
            appId={project.id}
            enabled={project.restartWhenUnresponsive}
            paused={project.restartsPausedAt != null}
            needsNewerAgent={restartNeedsNewerAgent}
            ownCheck={project.healthCheck != null}
          />
        </CapabilityFieldset>

        <CapabilityFieldset cap="configure_apps">
          <RestartLoopForm
            targetKind="app"
            targetId={project.id}
            enabled={project.restartLoopGuard}
          />
        </CapabilityFieldset>

        {!isComposeStack && (
          <CapabilityFieldset cap="configure_apps">
            <ReplicasForm
              appId={project.id}
              replicas={project.replicas}
              refusal={refusal && localizeErrorText(await getLocale(), refusal)}
              agentTooOld={await serverLacks(
                project.serverId,
                REPLICAS_CAPABILITY,
              )}
            />
          </CapabilityFieldset>
        )}

        {(isComposeStack ? stackReplicas(project.compose) : project.replicas) >
          1 && (
          <CapabilityFieldset cap="configure_apps">
            <StickySessionsForm
              appId={project.id}
              enabled={project.stickySessions}
            />
          </CapabilityFieldset>
        )}

        <CapabilityFieldset cap="configure_apps">
          <ScreenshotsForm
            appId={project.id}
            enabled={project.screenshotsEnabled}
          />
        </CapabilityFieldset>

        {project.source !== "compose" && (
          <CapabilityFieldset cap="configure_apps">
            <PublishedPortsForm
              appId={project.id}
              ports={project.ports ?? []}
              canExposePorts={mayExposePorts}
              needsDedicatedIp={needsDedicatedIp}
            />
          </CapabilityFieldset>
        )}

        {canConfigure &&
          (project.storeManaged ? (
            <CustomizeRow
              appId={project.id}
              slug={slug}
              held={(await heldByStoreUpdate(project.id)) !== null}
            />
          ) : (
            <Suspense fallback={null}>
              <KeepUpdatedOffer appId={project.id} slug={slug} />
            </Suspense>
          ))}
      </RowsCard>

      <RowsCard
        icon={Hammer}
        title={t("sections.buildTriggers")}
        info={t("sections.buildTriggersInfo")}
        docs="build.cache"
      >
        <CapabilityFieldset cap="configure_apps">
          {buildsOwnImage && (
            <BuildCachePanel
              appId={project.id}
              buildCache={project.build.buildCache}
              clearPending={project.build.buildCacheClearPending}
            />
          )}
          {buildsOwnImage && (
            <BuildServerPanel
              appId={project.id}
              serverId={project.serverId}
              serverName={
                buildServerChoices.find((c) => c.id === project.serverId)
                  ?.name ?? t("buildServer.itsOwnServer")
              }
              serverArch={
                buildServerChoices.find((c) => c.id === project.serverId)
                  ?.hostArch ?? ""
              }
              buildServerId={project.buildServerId ?? null}
              buildFallback={project.buildFallback}
              choices={buildServerChoices}
            />
          )}
          {!project.storeManaged && (
            <ComposeArgsPanel
              appId={project.id}
              slug={slug}
              value={project.composeUpArgs}
              usesEnvFile={isComposeStack}
            />
          )}
          {hookUrl && (
            <DeployHookPanel
              appId={project.id}
              enabled={project.deployHookEnabled}
              maskedUrl={hookUrl}
            />
          )}
        </CapabilityFieldset>
        <RebuildContainerRow
          appId={project.id}
          slug={slug}
          source={project.storeManaged ? "docker-image" : project.source}
        />
      </RowsCard>

      {traefikLabels && (
        <TraefikLabelsForm appId={project.id} labels={traefikLabels} />
      )}

      <DangerSettings appId={project.id} name={project.name} />
    </section>
  );
}

async function KeepUpdatedOffer({
  appId,
  slug,
}: {
  appId: string;
  slug: string;
}) {
  const match = await getStoreAppMatch(appId);
  return (
    match && (
      <KeepUpdatedRow appId={appId} slug={slug} version={match.version} />
    )
  );
}
