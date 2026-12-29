import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withLogoSrc } from "@/lib/apps/logo-src";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { listEnv, listEnvManageableApps } from "@/lib/data/env";
import { listEnvExampleKeys } from "@/lib/data/env/example";
import { hasAppCapability } from "@/lib/data/node-access";
import { listSharedVarsForApp } from "@/lib/data/shared-vars/app-view";
import { listSharedVars } from "@/lib/data/shared-vars/team-view";
import { listProjects } from "@/lib/data/projects/read";
import { composeDeclaredEnvKeys } from "@/lib/deploy/compose-stack/compose-read";
import { listAllEnvironmentsForTeam } from "@/lib/data/environments";
import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { listPreviewEnvVars } from "@/lib/data/previews/env-vars";
import { EnvManager } from "@/components/env/env-manager";
import { PendingChangesNotice } from "@/components/apps/pending-changes-notice";
import { visiblePendingChanges } from "@/lib/apps/pending-changes";
import { PreviewOverrides } from "@/components/env/preview-overrides";
import { EmptyState } from "@/components/shared/empty-state";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { AppEnvLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("env.page");
  return { title: t("title") };
}

export default async function AppEnvPage(
  props: PageProps<"/[team]/apps/[slug]/environment">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const previews = project.previewEnabled;
  const teamWideEnv =
    (await hasCapability("manage_env")) && (await reachesWholeTeam());

  if (!(await hasAppCapability(project.id, "manage_env"))) {
    const t = await getTranslations("env.page");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<AppEnvLockedArt />}
        title={t("appLockedTitle")}
        docs="roles.floorCeiling"
        description={t("appLockedDescription", {
          permission: tp("manage_env.label"),
        })}
      />
    );
  }

  const [
    vars,
    sharedVars,
    allSharedVars,
    previewOverrides,
    projectSummaries,
    environments,
    teamApps,
    pending,
  ] = await Promise.all([
    listEnv(project.id),
    listSharedVarsForApp(project.id),
    (teamWideEnv ? listSharedVars() : Promise.resolve([])).then((rows) =>
      rows.map((v) => ({ ...v, apps: withLogoSrc("app", v.apps) })),
    ),
    previews ? listPreviewEnvVars(project.id) : [],
    teamWideEnv ? listProjects() : Promise.resolve([]),
    teamWideEnv ? listAllEnvironmentsForTeam() : Promise.resolve([]),
    (teamWideEnv ? listEnvManageableApps() : Promise.resolve([])).then((rows) =>
      withLogoSrc("app", rows),
    ),
    listEnvExampleKeys(project.id),
  ]);
  const projects = projectSummaries.map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    color: p.color ?? null,
    appCount: p.appCount,
    environmentCount: p.environmentCount,
  }));
  const linkedIds = new Set(
    sharedVars.filter((v) => v.linked).map((v) => v.id),
  );
  const sharedVarDetails = allSharedVars.filter((v) => linkedIds.has(v.id));

  return (
    <div className="space-y-6">
      <PendingChangesNotice
        appId={project.id}
        slug={project.slug}
        pendingChangesAt={visiblePendingChanges(project)}
        neverDeployed={project.latestDeploymentId == null}
      />
      <ExtensionSlots of={{ "app.variables": [project.id] }}>
        <EnvManager
          appId={project.id}
          vars={vars}
          pending={pending}
          sharedVars={sharedVars}
          sharedVarDetails={sharedVarDetails}
          composeKeys={composeDeclaredEnvKeys(project.compose)}
          storeManaged={project.storeManaged}
          canCreateShared={teamWideEnv}
          apps={teamApps}
          projects={projects}
          environments={environments}
        />
      </ExtensionSlots>
      {previews && (
        <PreviewOverrides appId={project.id} overrides={previewOverrides} />
      )}
    </div>
  );
}
