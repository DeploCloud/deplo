import { notFound } from "next/navigation";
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
import {
  PreviewsTable,
  PullRequestsIntro,
} from "@/components/apps/previews/previews-table";
import {
  PreviewsNeedGithub,
  PreviewsOff,
} from "@/components/apps/previews/previews-unavailable";
import { previewSecurityCounts } from "@/lib/data/security-updates/read";
import { NoPreviewsArt, PrNoGithubAppArt } from "@/components/art/apps";
import { AppPreviewsLockedArt } from "@/components/art/access";

export const metadata = { title: "Pull requests" };

export default async function AppPullRequestsPage(
  props: PageProps<"/[team]/apps/[slug]/pull-requests">,
) {
  const { slug } = await props.params;
  const app = await getAppBySlug(slug);
  if (!app) notFound();
  if (!(await hasAppCapability(app.id, "manage_previews"))) {
    return (
      <EmptyState
        graphic={<AppPreviewsLockedArt />}
        title="No access to pull requests"
        docs="roles.floorCeiling"
        description="You don't have permission to see this app's pull request previews. Ask a team admin for the “Manage pull request previews” permission."
      />
    );
  }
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
              label="Pull request settings"
            />
            {deployButton}
          </>
        }
      />

      {view.unavailable === "not-github" && <PreviewsNeedGithub slug={slug} />}

      {view.unavailable === "no-installation" && (
        <EmptyState
          graphic={<PrNoGithubAppArt />}
          title="This app is not connected to a GitHub App"
          docs="git.github"
          description="Deplo needs a connected GitHub App to receive pull request events for this repository."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/settings/git">Git settings</Link>
            </Button>
          }
        />
      )}

      {view.unavailable === "app-needs-update" && (
        <GitAccessNotice
          heading="Deplo is missing access on GitHub"
          items={view.githubMissingAccess}
          note="You can still deploy a pull request by hand from this page in the meantime."
          fix={
            canManageGit && view.githubSettingsUrl
              ? { href: view.githubSettingsUrl, label: "Update on GitHub" }
              : null
          }
        />
      )}

      {view.unavailable === "disabled" && <PreviewsOff slug={slug} />}

      {(view.unavailable === null || view.unavailable === "app-needs-update") &&
        (view.previews.length === 0 ? (
          <EmptyState
            graphic={<NoPreviewsArt />}
            title="No pull request previews yet"
            docs="previews.overview"
            description="Open a pull request against this app's deploy branch and Deplo builds it a preview with its own URL, then posts the link on the pull request."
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
