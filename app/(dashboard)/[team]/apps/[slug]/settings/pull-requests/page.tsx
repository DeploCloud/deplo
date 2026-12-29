import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";
import { GitPullRequest } from "lucide-react";

import { getAppBySlug } from "@/lib/data/apps/listing";
import { hasAppCapability } from "@/lib/data/node-access";
import { listAppPreviews } from "@/lib/data/previews";
import { listServerChoices } from "@/lib/data/servers/roster";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { CapabilityFieldset } from "@/components/apps/app-capabilities";
import { PreviewSettingsForm } from "@/components/apps/settings/preview-settings-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("pullRequests") };
}

export default async function AppPullRequestsSettingsPage(
  props: PageProps<"/[team]/apps/[slug]/settings/pull-requests">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();

  const isGithubApp = project.source === "github";
  const canManage = await hasAppCapability(project.id, "manage_previews");
  const [view, servers] = await Promise.all([
    isGithubApp && canManage ? listAppPreviews(project.id) : null,
    listServerChoices(),
  ]);
  const t = await getTranslations("appSettings");
  const tn = await getTranslations("shell.nav.label");
  const tr = await getTranslations("newApp.repoLink");

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={GitPullRequest}
        title={tn("pullRequests")}
        docs="previews.overview"
        info={t("sections.pullRequestsInfo")}
      />

      {!isGithubApp ? (
        <Card className="opacity-60">
          <CardContent className="space-y-3 pt-6">
            <p className="text-sm font-medium">
              {t("pullRequests.needsGithub")}
            </p>
            <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
              {project.storeManaged
                ? t("pullRequests.fromStore")
                : t("pullRequests.deploysFrom", {
                    source:
                      project.source === "docker-image"
                        ? "image"
                        : project.source,
                  })}
            </p>
            {!project.storeManaged && (
              <div>
                <Button asChild variant="outline" size="sm">
                  <Link href={`/apps/${slug}/settings/deployments`}>
                    {tr("settings")}
                  </Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <CapabilityFieldset cap="manage_previews">
          {view && (
            <PreviewSettingsForm
              appId={project.id}
              branch={view.branch}
              enabled={view.enabled}
              baseDomain={view.baseDomain}
              https={view.https}
              maxActive={view.maxActive}
              ttlDays={view.ttlDays}
              forkPolicy={view.forkPolicy}
              serverId={view.serverId}
              autoDeploy={view.autoDeploy}
              port={view.port}
              buildDrafts={view.buildDrafts}
              comment={view.comment}
              requiredLabels={view.requiredLabels}
              appServerId={project.serverId}
              appPort={project.build.port}
              servers={servers}
              activeCount={
                view.previews.filter(
                  (p) =>
                    !p.closed &&
                    p.status !== "evicted" &&
                    p.status !== "blocked",
                ).length
              }
            />
          )}
        </CapabilityFieldset>
      )}
    </section>
  );
}
