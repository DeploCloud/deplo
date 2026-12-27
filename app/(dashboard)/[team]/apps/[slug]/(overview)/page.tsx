import { Suspense } from "react";
import { AppDomainNotices } from "@/components/domains/app-domain-notices";
import { SecurityUpdatesNotice } from "@/components/security-updates/security-updates-notice";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AppSlots } from "@/components/extensions/app-slots";
import { listAppSlots } from "@/lib/data/extension-slots";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { hasCapability } from "@/lib/membership";
import { DataCopyNotice } from "@/components/shared/data-copy-notice";
import { listDeployments } from "@/lib/data/deployments/deployment-queries";
import { getAppCoverScreenshot } from "@/lib/data/deployments/screenshot";
import { ProductionDeploymentCard } from "@/components/apps/production-deployment-card";
import { RepoLinkNotice } from "@/components/apps/repo-link-notice";
import { repoCredentialMissing } from "@/lib/utils";
import { RecentDeployments } from "@/components/apps/recent-deployments";
import { withRedeployMessages } from "@/lib/deploy/redeploy-message";
import { environmentName } from "@/lib/data/environments";
import { appSuspension } from "@/lib/data/team-lifecycle/app-suspension";

export default async function AppOverview(
  props: PageProps<"/[team]/apps/[slug]">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  const [
    deployments,
    canDeploy,
    shot,
    canConfigure,
    suspension,
    canRecopy,
    environment,
  ] = await Promise.all([
    listDeployments({ appId: project.id }),
    hasAppCapability(project.id, "deploy_apps"),
    project.latestDeployment ? getAppCoverScreenshot(project.id) : null,
    hasAppCapability(project.id, "configure_apps"),
    appSuspension(project.id),
    Promise.all([
      hasCapability("create_projects"),
      hasAppCapability(project.id, "restore_backups"),
    ]).then((held) => held.every(Boolean)),
    environmentName(project.environmentId),
  ]);
  const prod =
    withRedeployMessages(deployments).find(
      (d) => d.id === project.latestDeployment?.id,
    ) ?? project.latestDeployment;

  return (
    <div className="space-y-6">
      <DataCopyNotice
        kind="app"
        id={project.id}
        name={project.name}
        error={project.migrationRunId ? "" : project.dataCopyError}
        canAccept={canDeploy}
        canRecopy={canRecopy}
        move={Boolean(project.migrateFromServerId)}
      />

      {repoCredentialMissing(project) && project.repo && (
        <RepoLinkNotice
          slug={slug}
          repoName={project.repo.repo || project.repo.url}
        />
      )}

      <Suspense fallback={null}>
        <AppDomainNotices app={project} />
      </Suspense>

      <Suspense fallback={null}>
        <SecurityUpdatesNotice
          kind="app"
          id={project.id}
          slug={slug}
          name={project.name}
        />
      </Suspense>

      <ProductionDeploymentCard
        project={project}
        prod={prod}
        environmentName={environment}
        shot={shot}
        canConfigure={canConfigure}
        readOnly={suspension != null}
      />

      <Suspense fallback={null}>
        <ExtensionSlots app={project} />
      </Suspense>

      <RecentDeployments
        slug={slug}
        deployments={deployments}
        currentId={prod?.id}
      />
    </div>
  );
}

async function ExtensionSlots({ app }: { app: { id: string; name: string } }) {
  const slots = await listAppSlots(app.id, await getLocale());
  // Drawn even with none: a page open in a dialog outlives the row it came from.
  return <AppSlots app={{ id: app.id, name: app.name }} slots={slots} />;
}
