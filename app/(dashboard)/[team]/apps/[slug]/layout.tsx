import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { logoSrc } from "@/lib/apps/logo-src";
import { notFound } from "next/navigation";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { heldByStoreUpdate } from "@/lib/data/app-store/guard";
import { appCapabilities } from "@/lib/data/node-access";
import { rollbackTarget } from "@/lib/data/deployments/rollback";
import { screenshotCapturedAt } from "@/lib/data/deployments/screenshot";
import {
  appBuildsItsOwnImage,
  appTypeLabel,
  repoWebUrl,
  truncate,
} from "@/lib/utils";
import { AppCapabilitiesProvider } from "@/components/apps/app-capabilities";
import { AppLogo } from "@/components/shared/project-logo";
import { LogoEditLink } from "@/components/shared/logo-edit-link";
import { RedeployButton } from "@/components/apps/redeploy-button";
import { AppRollbackButton } from "@/components/apps/rollback-deployment";
import { AppLifecycleButtons } from "@/components/apps/app-lifecycle";
import { AppControls } from "@/components/apps/app-controls";
import { AppStatusDot } from "@/components/apps/app-status-dot";
import type {
  AppNavExtension,
  AppNavState,
} from "@/components/apps/app-nav-store";
import { AppNavSync } from "@/components/apps/app-nav-sync";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { appPagesAt } from "@/components/extensions/page-href";
import { SlotChips } from "@/components/extensions/slot-chips";
import { listSlots } from "@/lib/data/extensions/slots";
import { DetailFrame } from "@/components/layout/detail-frame";
import {
  AppLiveStatusProvider,
  type LiveApp,
} from "@/components/apps/app-live-status";
import { AppHeader } from "@/components/apps/app-header";
import { AppRenameProvider, AppTitle } from "@/components/apps/app-title";
import { getAppRuntime } from "@/lib/data/console";
import {
  appSuspension,
  suspendedAppPayUrl,
} from "@/lib/data/team-lifecycle/app-suspension";
import { AppStateNotice } from "@/components/apps/app-state-notice";
import { getPublicBrand } from "@/lib/data/branding/store";

const PROJECT_TITLE_MAX = 24;

// Streamed, never awaited: the page shows at once and the containers' state follows when the agent answers.
async function runtimeSeed(appId: string) {
  const value = await Promise.race([
    getAppRuntime(appId).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 2_000)),
  ]);
  return value ? { at: Date.now(), value } : null;
}

async function extensionEntries(
  area: "app" | "settings",
  slug: string,
  appId: string,
): Promise<AppNavExtension[]> {
  const slot = area === "app" ? "app.page" : "app.settings";
  const { [appId]: slots = [] } = await listSlots(
    slot,
    [appId],
    await getLocale(),
  );
  return slots.flatMap(({ title, iconUrl, page, slug: extension }) =>
    page
      ? [{ title, iconUrl, href: appPagesAt(slug, area, extension)(page) }]
      : [],
  );
}

export async function generateMetadata(
  props: LayoutProps<"/[team]/apps/[slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const t = await getTranslations("app.layout");
  const project = await getAppBySlug(slug).catch(() => null);
  if (!project) return { title: t("fallbackTitle") };
  const name = truncate(project.name, PROJECT_TITLE_MAX);
  const brand = (await getPublicBrand()).name;
  return {
    title: {
      template: `${name} - %s - ${brand}`,
      default: `${name} - ${t("overview")} - ${brand}`,
    },
  };
}

export default async function AppLayout(
  props: LayoutProps<"/[team]/apps/[slug]">,
) {
  const { slug } = await props.params;
  const t = await getTranslations("app.layout");
  const tc = await getTranslations("overview.appCard");
  const project = await getAppBySlug(slug);
  if (!project || project.deletingAt) notFound();
  const buildsOwnImage = appBuildsItsOwnImage(project);
  const logo = logoSrc("app", project.id, project.logo);
  const [
    capabilities,
    rollback,
    latestScreenshotAt,
    suspension,
    extensions,
    settingsExtensions,
    storeUpdating,
  ] = await Promise.all([
    appCapabilities(project.id),
    buildsOwnImage ? rollbackTarget(project.id) : null,
    project.latestDeployment
      ? screenshotCapturedAt(project.latestDeployment.id)
      : null,
    appSuspension(project.id),
    extensionEntries("app", slug, project.id),
    extensionEntries("settings", slug, project.id),
    project.storeManaged &&
      heldByStoreUpdate(project.id).then((hold) => hold === "updating"),
  ]);
  const payUrl =
    suspension === "app" ? await suspendedAppPayUrl(project.id) : null;

  const runtime = project.status === "active" ? runtimeSeed(project.id) : null;
  const initialLive: LiveApp = {
    id: project.id,
    slug: project.slug,
    status: project.status,
    productionUrl: project.productionUrl ?? null,
    restartLoopStoppedAt: project.restartLoopStoppedAt ?? null,
    restartsPausedAt: project.restartsPausedAt ?? null,
    latestDeploymentId: project.latestDeployment?.id ?? null,
    latestDeploymentStatus: project.latestDeployment?.status ?? null,
    latestScreenshotAt,
  };

  const nav: AppNavState = {
    slug,
    logo,
    running: project.status === "active",
    capabilities,
    isGithubApp: project.source === "github",
    previewsEnabled: project.previewEnabled,
    cronsEnabled: project.cronEnabled,
    consoleEnabled: project.consoleEnabled,
    storeManaged: project.storeManaged,
    extensions,
    settingsExtensions,
  };

  return (
    <AppLiveStatusProvider
      key={initialLive.slug}
      initial={initialLive}
      storeUpdate={project.storeManaged ? { running: storeUpdating } : null}
      runtimeSeed={runtime}
    >
      <AppCapabilitiesProvider
        capabilities={capabilities}
        readOnly={suspension != null}
      >
        <ExtensionSlots of={{ "app.badge": [project.id] }}>
          <DetailFrame
            locked={Boolean(project.migrationRunId)}
            notice={suspension === "app" && <AppStateNotice payUrl={payUrl} />}
            mobile={{
              root: `/apps/${slug}`,
              name: project.name,
              parent: { href: "/", label: t("overview") },
              nav,
            }}
            header={
              <AppRenameProvider appId={project.id} name={project.name}>
                <AppHeader
                  logo={
                    <LogoEditLink
                      href={`/apps/${slug}/settings`}
                      label={t("generalSettings")}
                    >
                      <AppLogo logo={logo} tone={project.logoTone} size={44} />
                    </LogoEditLink>
                  }
                  name={<AppTitle />}
                  status={
                    <>
                      <AppStatusDot status={project.status} />
                      <SlotChips
                        slot="app.badge"
                        id={project.id}
                        on={{ appId: project.id }}
                        max={2}
                      />
                    </>
                  }
                  subtitle={
                    project.productionUrl ? (
                      <a
                        href={project.productionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex cursor-pointer items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                      >
                        {project.productionUrl.replace(/^https?:\/\//, "")}
                      </a>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {tc(
                          project.storeManaged
                            ? "application"
                            : appTypeLabel(project),
                        )}
                      </p>
                    )
                  }
                  actions={
                    <>
                      <div className="contents max-md:hidden">
                        {buildsOwnImage ? (
                          <AppRollbackButton
                            slug={project.slug}
                            target={rollback}
                          />
                        ) : (
                          <AppLifecycleButtons
                            appId={project.id}
                            status={project.status}
                          />
                        )}
                      </div>
                      <RedeployButton
                        appId={project.id}
                        slug={project.slug}
                        variant="default"
                      />
                      <AppControls
                        appId={project.id}
                        slug={project.slug}
                        name={project.name}
                        status={project.status}
                        productionUrl={project.productionUrl ?? null}
                        repoUrl={repoWebUrl(project.repo)}
                        showLifecycle={buildsOwnImage}
                        rollback={buildsOwnImage ? rollback : undefined}
                      />
                    </>
                  }
                />
              </AppRenameProvider>
            }
            sidecars={<AppNavSync nav={nav} />}
          >
            {props.children}
          </DetailFrame>
        </ExtensionSlots>
      </AppCapabilitiesProvider>
    </AppLiveStatusProvider>
  );
}
