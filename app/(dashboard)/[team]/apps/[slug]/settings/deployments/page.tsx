import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Rocket } from "lucide-react";
import { getAppBySlug } from "@/lib/data/apps/listing";
import {
  installationAccess,
  listGithubInstallations,
} from "@/lib/data/git/github";
import {
  appWebhookStatus,
  listGitConnections,
} from "@/lib/data/git/connections";
import { providerFor } from "@/lib/git/providers/registry";
import { gitProviderChoices } from "@/lib/git/provider-choices";
import {
  requiredAccess,
  type AccessRequirement,
} from "@/lib/git/provider-access";
import { repoCloneRefusal } from "@/lib/git/repo-access";
import {
  canExposePorts,
  hasCapability,
  isInstanceAdmin,
} from "@/lib/membership";
import { dedicatedIpHint } from "@/lib/data/quotas/quota";
import { composePublishesPorts } from "@/lib/deploy/compose-lint/host-ports";
import { hasAppCapability } from "@/lib/data/node-access";
import { redactComposeForDisplay } from "@/lib/deploy/compose-redact";
import { StoreManagedCard } from "@/components/apps/settings/store-managed-card";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { DeploymentSettingsForm } from "@/components/apps/settings/deployment-settings-form/deployment-settings-form";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { appBuildsItsOwnImage, usesComposeStack } from "@/lib/utils";
import type { GitProviderId } from "@/lib/types/git";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("appSettings");
  return { title: t("deployment") };
}

export default async function AppDeploymentSettingsPage(
  props: PageProps<"/[team]/apps/[slug]/settings/deployments">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  const t = await getTranslations("appSettings");
  const needsDedicatedIp =
    usesComposeStack(project) &&
    project.compose &&
    composePublishesPorts(project.compose)
      ? await dedicatedIpHint(
          project.teamId,
          await canExposePorts({ serverId: project.serverId, id: project.id }),
          { serverId: project.serverId, id: project.id },
        )
      : null;

  if (project.storeManaged)
    return (
      <section className="space-y-4">
        <SettingsSection icon={Rocket} title={t("deployment")} />
        <StoreManagedCard slug={slug} needsDedicatedIp={needsDedicatedIp} />
      </section>
    );

  const installations = await listGithubInstallations();
  const locale = await getLocale();
  const inLocale = (r: AccessRequirement) => ({
    ...r,
    unlocks: localizeErrorText(locale, r.unlocks),
  });
  const connections = (await listGitConnections()).map((c) => ({
    ...c,
    healthError: localizeErrorText(locale, c.healthError),
  }));

  const providerTriggers =
    project.source === "github" ||
    (Boolean(project.repo?.connectionId) &&
      providerFor(project.repo?.provider ?? "git").api != null);

  const webhook =
    providerTriggers && project.source !== "github" && project.autoDeploy
      ? await appWebhookStatus(project.repo)
      : null;

  const [repoAccess, cloneRefusal, canManageGit] = await Promise.all([
    project.repo?.installationId
      ? installationAccess(project.repo.installationId, {
          previews: project.previewEnabled,
        })
      : null,
    project.repo ? repoCloneRefusal(project.repo) : null,
    hasCapability("manage_git"),
  ]);

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={Rocket}
        title={t("deployment")}
        docs="releases.autoDeploy"
      />
      <CapabilityFieldset cap="configure_apps">
        <DeploymentSettingsForm
          appId={project.id}
          slug={project.slug}
          build={project.build}
          framework={project.framework}
          frameworkOverride={project.frameworkOverride}
          autoDeploy={project.autoDeploy}
          source={project.source}
          repo={project.repo}
          dockerImage={project.dockerImage}
          upload={
            project.upload
              ? {
                  filename: project.upload.filename,
                  size: project.upload.size,
                  uploadedAt: project.upload.uploadedAt,
                }
              : null
          }
          compose={
            (await hasAppCapability(project.id, "configure_apps"))
              ? project.compose
              : project.compose == null
                ? null
                : redactComposeForDisplay(project.compose)
          }
          installations={installations}
          connections={connections}
          providers={gitProviderChoices()}
          isInstanceAdmin={await isInstanceAdmin()}
          webhook={
            webhook && {
              ...webhook,
              error: localizeErrorText(locale, webhook.error),
            }
          }
          repoAccess={
            repoAccess && {
              ...repoAccess,
              missing: repoAccess.missing.map(inLocale),
            }
          }
          cloneRefusal={cloneRefusal && localizeErrorText(locale, cloneRefusal)}
          canManageGit={canManageGit}
          rollbackKeep={
            appBuildsItsOwnImage(project) ? project.rollbackKeep : null
          }
          connectionAccess={
            project.repo?.connectionId
              ? requiredAccess(project.repo.provider as GitProviderId).map(
                  inLocale,
                )
              : []
          }
          needsDedicatedIp={needsDedicatedIp}
        />
      </CapabilityFieldset>
    </section>
  );
}
