import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { EmptyState } from "@/components/shared/empty-state";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { SlotPanel } from "@/components/extensions/slot-panel";
import {
  getLogs,
  getQueuePosition,
} from "@/lib/data/deployments/build-progress";
import {
  getDeployment,
  isFirstDeployment,
} from "@/lib/data/deployments/deployment-queries";
import { listDomains } from "@/lib/data/domains/crud";
import { environmentName } from "@/lib/data/environments";
import { domainScheme } from "@/lib/deploy/domains";
import {
  appBuildsItsOwnImage,
  githubPullRequestUrl,
  gitProfileUrl,
  repoCommitUrl,
} from "@/lib/utils";
import { FirstDeployCelebration } from "@/components/apps/first-deploy-celebration";
import { DeploymentCover } from "@/components/apps/deployment-cover";
import { getDeploymentScreenshot } from "@/lib/data/deployments/screenshot";
import { describeAppSource } from "@/components/apps/app-source";
import { FrameworkBadge } from "@/components/apps/framework-badge";
import { DeploymentSections } from "@/components/apps/deployment-sections";
import {
  BackToDeployments,
  DeploymentDetailsCard,
  DeploymentSummary,
} from "@/components/apps/deployment-details";
import {
  DeploymentDomainList,
  DeploymentDomainsMeta,
  type DeploymentDomain,
} from "@/components/apps/deployment-domains";
import { DeploymentShortcuts } from "@/components/apps/deployment-shortcuts";
import {
  effectiveFramework,
  supportsFrameworkDetection,
} from "@/lib/apps/framework-catalog";
import { BUILD_METHOD_NAMES } from "@/lib/apps/build-method";
import { waitOf } from "@/lib/apps/deployment-status";
import { DeploymentLogsLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("deployments.details");
  return { title: t("metaTitle") };
}

export default async function DeploymentDetailPage(
  props: PageProps<"/[team]/apps/[slug]/deployments/[id]">,
) {
  const { slug, id } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const deployment = await getDeployment(id);
  if (!deployment || deployment.appId !== project.id) notFound();

  const [
    canReadLogs,
    canRollbackApps,
    canConfigure,
    canMetrics,
    canConsole,
    canEnv,
  ] = await Promise.all([
    hasAppCapability(project.id, "view_logs"),
    hasAppCapability(project.id, "rollback_apps"),
    hasAppCapability(project.id, "configure_apps"),
    hasAppCapability(project.id, "view_metrics"),
    hasAppCapability(project.id, "open_app_console"),
    hasAppCapability(project.id, "manage_env"),
  ]);
  const [logs, queuePosition, firstEver, shot, environment] = await Promise.all(
    [
      canReadLogs ? getLogs(id) : [],
      getQueuePosition(id),
      isFirstDeployment(deployment),
      getDeploymentScreenshot(id),
      environmentName(project.environmentId),
    ],
  );
  const sourceWords = await getTranslations("newApp.appSource");
  const tl = await getTranslations("app.pages.logs");
  const tp = await getTranslations("permissions.caps");
  const source = describeAppSource(project, sourceWords);
  const framework =
    (supportsFrameworkDetection(project.build.buildMethod) &&
      effectiveFramework(project)) ||
    null;

  // Addresses only on the build that answers them now; an older one would point elsewhere.
  const domains: DeploymentDomain[] = !deployment.live
    ? []
    : deployment.previewId
      ? [
          {
            host: deployment.url.replace(/^https?:\/\//, ""),
            url: deployment.url,
            status: null,
          },
        ]
      : (await listDomains(project.id))
          .filter((d) => !d.redirectTo)
          .map((d) => {
            const host =
              d.name +
              (d.pathPrefix && d.pathPrefix !== "/" ? d.pathPrefix : "");
            return {
              host,
              // An address with no certificate opens over http, as on the Domains page.
              url: `${domainScheme(d)}://${host}`,
              // Same reading as the Domains page: a proxy answering for it is not a fault.
              status:
                d.proxied && d.status !== "valid" ? "cloudflare" : d.status,
            };
          });

  return (
    <div className="space-y-4">
      <BackToDeployments slug={slug} />

      <DeploymentDetailsCard
        slug={slug}
        deployment={deployment}
        environmentName={environment}
        cover={
          shot && (
            <DeploymentCover
              deploymentId={deployment.id}
              href={deployment.url}
              lightUrl={shot.lightUrl}
              darkUrl={shot.darkUrl}
              canRetake={shot.current && canConfigure}
            />
          )
        }
        source={source}
        prUrl={githubPullRequestUrl(project.repo, deployment.prNumber)}
        commitUrl={repoCommitUrl(project.repo, deployment.commitSha)}
        creatorUrl={gitProfileUrl(
          deployment.creatorProvider,
          deployment.creator,
          project.repo?.url,
        )}
        domains={domains}
        canRollbackApps={canRollbackApps}
      />

      <DeploymentSections
        deploymentId={id}
        status={deployment.status}
        startedAt={deployment.startedAt}
        buildDurationMs={deployment.buildDurationMs}
        queuePosition={queuePosition}
        wait={deployment.status === "queued" ? waitOf(deployment) : null}
        logs={logs}
        logsLocked={
          canReadLogs ? null : (
            <EmptyState
              graphic={<DeploymentLogsLockedArt />}
              title={tl("lockedTitle")}
              docs="roles.floorCeiling"
              description={tl("lockedDescription", {
                permission: tp("view_logs.label"),
              })}
            />
          )
        }
        summary={
          <DeploymentSummary
            framework={framework}
            method={
              appBuildsItsOwnImage(project)
                ? BUILD_METHOD_NAMES[project.build.buildMethod]
                : null
            }
            serverName={deployment.serverName}
            buildServerName={deployment.buildServerName}
          />
        }
        summaryMeta={
          framework && (
            <FrameworkBadge id={framework} className="text-muted-foreground" />
          )
        }
        domains={
          domains.length > 0 && (
            <DeploymentDomainList
              slug={slug}
              domains={domains}
              manageHref={deployment.previewId ? "/pull-requests" : "/domains"}
            />
          )
        }
        domainsMeta={<DeploymentDomainsMeta domains={domains} />}
      />

      <ExtensionSlots of={{ "deployment.details": [id] }}>
        <SlotPanel
          slot="deployment.details"
          id={id}
          on={{ appId: project.id, deploymentId: id, name: project.name }}
        />
      </ExtensionSlots>

      <DeploymentShortcuts
        slug={slug}
        show={{
          logs: canReadLogs,
          monitoring: canMetrics,
          console: project.consoleEnabled && canConsole,
          environment: canEnv,
        }}
      />

      {firstEver && <FirstDeployCelebration status={deployment.status} />}
    </div>
  );
}
