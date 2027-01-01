import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";

import { getAppBySlug } from "@/lib/data/apps/listing";
import { listAppPreviews } from "@/lib/data/previews";
import { hasCapability } from "@/lib/membership";
import { hasAppCapability } from "@/lib/data/node-access";
import { EmptyState } from "@/components/shared/empty-state";
import { SettingsShortcut } from "@/components/shared/settings-shortcut";
import { GitAccessNotice } from "@/components/shared/git-access-notice";
import { Button } from "@/components/ui/button";
import { DeployPullRequestDialog } from "@/components/apps/previews/deploy-pull-request-dialog";
import { PreviewsTable } from "@/components/apps/previews/previews-table";
import { PullRequestsIntro } from "@/components/apps/previews/pull-requests-intro";
import {
  PreviewsNeedGithub,
  PreviewsOff,
} from "@/components/apps/previews/previews-unavailable";
import { previewSecurityCounts } from "@/lib/data/security-updates/read";
import { NoPreviewsArt, PrNoGithubAppArt } from "@/components/art/apps";
import { AppPreviewsLockedArt } from "@/components/art/access";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("pullRequests") };
}

export default async function AppPullRequestsPage(
  props: PageProps<"/[team]/apps/[slug]/pull-requests">,
) {
  const { slug } = await props.params;
  const app = await getAppBySlug(slug);
  if (!app) notFound();
  const t = await getTranslations("app.pages.pullRequests");
  const ta = await getTranslations("app.shortcuts");
  const tp = await getTranslations("permissions.caps");
  if (!(await hasAppCapability(app.id, "manage_previews"))) {
    return (
      <EmptyState
        graphic={<AppPreviewsLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          permission: tp("manage_previews.label"),
        })}
      />
    );
  }
  const locale = await getLocale();
  const [view, canManageGit] = await Promise.all([
    listAppPreviews(app.id),
    hasCapability("manage_git"),
  ]);

  const deployButton =
    view.unavailable !== "not-github" &&
    view.unavailable !== "no-installation" ? (
      <DeployPullRequestDialog appId={app.id} repoBranch={view.branch} />
    ) : null;

  const previewSecurity = await previewSecurityCounts(
    view.previews.map((p) => p.id),
  );
  return (
    <div className="space-y-4">
      <PullRequestsIntro
        branch={view.branch}
        actions={
          <>
            <SettingsShortcut
              href={`/apps/${slug}/settings/pull-requests`}
              label={ta("pullRequests")}
            />
            {deployButton}
          </>
        }
      />

      {view.unavailable === "not-github" && <PreviewsNeedGithub slug={slug} />}

      {view.unavailable === "no-installation" && (
        <EmptyState
          graphic={<PrNoGithubAppArt />}
          title={t("noInstallationTitle")}
          docs="git.github"
          description={t("noInstallationDescription")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/settings/git">{t("gitSettings")}</Link>
            </Button>
          }
        />
      )}

      {view.unavailable === "app-needs-update" && (
        <GitAccessNotice
          heading={t("missingAccess")}
          items={view.githubMissingAccess.map((r) => ({
            ...r,
            unlocks: localizeErrorText(locale, r.unlocks),
          }))}
          note={t("missingAccessNote")}
          fix={
            canManageGit && view.githubSettingsUrl
              ? { href: view.githubSettingsUrl, label: t("updateOnGithub") }
              : null
          }
        />
      )}

      {view.unavailable === "disabled" && <PreviewsOff slug={slug} />}

      {(view.unavailable === null || view.unavailable === "app-needs-update") &&
        (view.previews.length === 0 ? (
          <EmptyState
            graphic={<NoPreviewsArt />}
            title={t("emptyTitle")}
            docs="previews.overview"
            description={t("emptyDescription")}
          />
        ) : (
          <PreviewsTable
            appSlug={slug}
            previews={view.previews.map((p) => ({
              ...p,
              securityUpdates: previewSecurity.get(p.id),
            }))}
            canDeploy
            maxActive={view.maxActive}
          />
        ))}
    </div>
  );
}
