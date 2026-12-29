import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getAppBySlug } from "@/lib/data/apps/listing";
import {
  DEPLOYMENTS_LISTED,
  listDeployments,
} from "@/lib/data/deployments/deployment-queries";
import { isInstanceAdmin } from "@/lib/membership";
import { listEnvExampleKeys } from "@/lib/data/env/example";
import { MissingValuesNotice } from "@/components/apps/missing-values-notice";
import { hasAppCapability } from "@/lib/data/node-access";
import { EmptyState } from "@/components/shared/empty-state";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { DeploymentsTable } from "@/components/apps/deployments-table/deployments-table";
import { DeploymentHistoryHeader } from "@/components/apps/deployment-history-header";
import { AppNoDeploymentsArt } from "@/components/art/apps";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("deployments") };
}

const IN_PROGRESS = new Set(["building", "queued"]);

export default async function AppDeploymentsPage(
  props: PageProps<"/[team]/apps/[slug]/deployments">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const t = await getTranslations("deployments.empty");
  const ta = await getTranslations("app.shortcuts");

  const [deployments, canDeploy, canDelete, canRollback, isAdmin, missing] =
    await Promise.all([
      listDeployments({ appId: project.id }),
      hasAppCapability(project.id, "deploy_apps"),
      hasAppCapability(project.id, "delete_apps"),
      hasAppCapability(project.id, "rollback_apps"),
      isInstanceAdmin(),
      listEnvExampleKeys(project.id),
    ]);
  const inProgress = deployments.filter((d) =>
    IN_PROGRESS.has(d.status),
  ).length;
  const canManage = canDeploy || isAdmin;

  const header = <DeploymentHistoryHeader inProgress={inProgress} />;

  const gear = (
    <SettingsShortcut
      href={`/apps/${slug}/settings/deployments`}
      label={ta("deployments")}
    />
  );

  return (
    <div className="space-y-4">
      <MissingValuesNotice slug={slug} count={missing.length} />
      {deployments.length === 0 ? (
        <>
          <div className="flex items-center justify-between gap-3">
            {header}
            {gear}
          </div>
          <EmptyState
            graphic={<AppNoDeploymentsArt />}
            title={t("title")}
            docs="deploy.trace"
            description={t("app")}
          />
        </>
      ) : (
        <ExtensionSlots
          of={{ "deployment.badge": deployments.map((d) => d.id) }}
        >
          <DeploymentsTable
            header={header}
            actions={gear}
            canManage={canManage}
            canDelete={canDelete}
            canRollbackApps={canRollback || isAdmin}
            scopeAppId={project.id}
            capped={deployments.length >= DEPLOYMENTS_LISTED}
            deployments={deployments.map((d) => ({
              id: d.id,
              appId: project.id,
              appSlug: slug,
              serviceName: d.serviceName,
              commitMessage: d.commitMessage,
              commitSha: d.commitSha,
              commitUrl: d.commitUrl,
              commitSignature: d.commitSignature,
              status: d.status,
              prNumber: d.prNumber,
              previewId: d.previewId,
              pullRequestUrl: d.pullRequestUrl,
              branch: d.branch,
              createdAt: d.createdAt,
              creator: d.creator,
              creatorUser: d.creatorUser,
              creatorProvider: d.creatorProvider,
              creatorUrl: d.creatorUrl,
              url: d.url,
              canRollback: d.canRollback,
              rollbackRebuilds: d.rollbackRebuilds,
              rollbackOf: d.rollbackOf,
              appReadOnly: d.appReadOnly,
            }))}
          />
        </ExtensionSlots>
      )}
    </div>
  );
}
