import { getTranslations } from "next-intl/server";
import { logoSrc, withLogoSrc } from "@/lib/apps/logo-src";
import { listAllAppEnv } from "@/lib/data/env";
import { listAppliedSharedVarsByApp } from "@/lib/data/shared-vars/app-view";
import { listSharedVars } from "@/lib/data/shared-vars/team-view";
import type { AppliedSharedVarDTO } from "@/lib/data/shared-vars/app-view";
import { listProjects } from "@/lib/data/projects/read";
import { listAllEnvironmentsForTeam } from "@/lib/data/environments";
import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { EmptyState } from "@/components/shared/empty-state";
import { VariablesTabs } from "@/components/env/variables-tabs";
import { AllAppsEnvManager } from "@/components/env/all-apps-env-manager";
import { SharedVarsManager } from "@/components/env/shared-vars-manager";
import { VariablesLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("env.page");
  return { title: t("title") };
}

export default async function VariablesPage(
  props: PageProps<"/[team]/variables">,
) {
  const { edit: editParam } = await props.searchParams;
  const openEditId = Array.isArray(editParam) ? editParam[0] : editParam;
  const wholeTeam = await reachesWholeTeam();

  if (!(await hasCapability("manage_env"))) {
    const t = await getTranslations("env.page");
    const tp = await getTranslations("permissions.caps");
    return (
      <EmptyState
        graphic={<VariablesLockedArt />}
        title={t("lockedTitle")}
        docs="roles.floorCeiling"
        description={t("lockedDescription", {
          permission: tp("manage_env.label"),
        })}
      />
    );
  }

  const [
    allAppGroups,
    sharedVars,
    appliedShared,
    projectSummaries,
    teamEnvironments,
  ] = await Promise.all([
    listAllAppEnv().then((groups) =>
      groups.map((g) => ({
        ...g,
        app: { ...g.app, logo: logoSrc("app", g.app.id, g.app.logo) },
      })),
    ),
    (wholeTeam ? listSharedVars() : Promise.resolve([])).then((vars) =>
      vars.map((v) => ({ ...v, apps: withLogoSrc("app", v.apps) })),
    ),
    wholeTeam ? listAppliedSharedVarsByApp() : Promise.resolve([]),
    listProjects(),
    listAllEnvironmentsForTeam(),
  ]);

  const sharedByApp: Record<string, AppliedSharedVarDTO[]> = {};
  for (const s of appliedShared) (sharedByApp[s.appId] ??= []).push(s);
  const projects = projectSummaries.map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    color: p.color ?? null,
    appCount: p.appCount,
    environmentCount: p.environmentCount,
  }));
  const apps = allAppGroups.map((g) => g.app);

  return (
    <VariablesTabs
      all={
        <AllAppsEnvManager
          groups={allAppGroups}
          sharedByApp={sharedByApp}
          sharedVars={sharedVars}
          canCreateShared={wholeTeam}
          apps={apps}
          projects={projects}
          environments={teamEnvironments}
        />
      }
      shared={
        wholeTeam && (
          <SharedVarsManager
            vars={sharedVars}
            openEditId={openEditId}
            apps={apps}
            projects={projects}
            environments={teamEnvironments}
          />
        )
      }
    />
  );
}
