import { getLocale, getTranslations } from "next-intl/server";

import Link from "@/components/ui/link";

import {
  hasCapabilityAnywhere,
  isInstanceAdmin,
  requireActiveTeamId,
} from "@/lib/membership";
import { capsServerChoice } from "@/lib/data/team-lifecycle/ceiling";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { NewAppWizard } from "@/components/apps/new-app-wizard/new-app-wizard";
import { FocusFrame } from "@/components/apps/new-app-wizard/focus-frame";
import { getTemplateBlueprint } from "@/lib/templates/blueprint";
import {
  listBuildServerChoices,
  listServerChoices,
} from "@/lib/data/servers/roster";
import { listGithubInstallations } from "@/lib/data/git/github";
import { listGitConnections } from "@/lib/data/git/connections";
import { listNewRepos } from "@/lib/data/git/new-repos";
import { WizardCard } from "@/components/apps/wizard/wizard-card";
import { NewRepoList } from "@/components/apps/new-repo-list";
import { gitProviderChoices } from "@/lib/git/provider-choices";
import { listSharedVars } from "@/lib/data/shared-vars/team-view";
import { resolveOverviewPlacement } from "@/lib/data/placement";
import { instanceHost, productionDomain } from "@/lib/deploy/domains";
import { generatedDomainZone } from "@/lib/data/instance-settings/generated-zone";
import {
  placementFromSearchParams,
  placementHref,
  templatesHref,
} from "@/lib/overview-links";
import {
  getTemplateVariant,
  templateLogoDataUri,
} from "@/lib/templates/catalog";
import { loadComposeFromUrl } from "@/lib/templates/from-url";
import { runWithLocale } from "@/lib/i18n/request-locale";
import { composeFacts } from "@/lib/deploy/compose-lint/facts";
import {
  cloneHostLabel,
  parseCloneSource,
  suggestedRepoName,
} from "@/lib/git/clone-source";
import { listCloneDestinations } from "@/lib/data/git/clone-repository";
import { instanceAdminNames } from "@/lib/data/members/instance-admins";
import type { WizardClone } from "@/components/apps/new-app-wizard/types";
import { docsUrl } from "@/lib/docs";
import { currentBrand } from "@/lib/branding/current";
import type { DeploySource } from "@/lib/types/app";
import { CantCreateAppsArt } from "@/components/art/access";
import {
  NewComposeGoneArt,
  NewRepoGoneArt,
  NewTemplateGoneArt,
} from "@/components/art/apps";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("newApp");
  return { title: t("title") };
}

const SOURCES: DeploySource[] = [
  "github",
  "git",
  "docker-image",
  "upload",
  "compose",
];

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export default async function NewAppPage(props: PageProps<"/[team]/new">) {
  const params = await props.searchParams;
  const t = await getTranslations("newApp");
  const locale = await getLocale();
  const tc = await getTranslations("common");
  const placement = await resolveOverviewPlacement(
    placementFromSearchParams(params),
  );

  if (!(await hasCapabilityAnywhere("create_apps")))
    return (
      <FocusFrame exitHref={placementHref(placement)}>
        <EmptyState
          graphic={<CantCreateAppsArt />}
          title={t("page.cantCreateTitle")}
          docs="roles.floorCeiling"
          description={t("page.cantCreateDescription")}
          action={
            <Button asChild size="sm">
              <Link href="/">{tc("notFound.backToOverview")}</Link>
            </Button>
          }
        />
      </FocusFrame>
    );

  const templateId = one(params.template);
  const variantId = one(params.variant);
  const repoParam = one(params.repo);
  const branchParam = one(params.branch);
  const installationParam = one(params.installation);
  const connectionParam = one(params.connection);
  const sourceParam = one(params.source);
  const composeParam = one(params.compose);
  const cloneParam = one(params.clone);
  const presetSource = SOURCES.find((s) => s === sourceParam) ?? null;
  const detected = one(params.detected) === "1";

  if (detected && !repoParam) {
    const [repos, teamId] = await Promise.all([
      listNewRepos().catch(() => []),
      requireActiveTeamId(),
    ]);
    return (
      <FocusFrame exitHref={placementHref(placement)}>
        <WizardCard
          title={t("page.detectedTitle")}
          description={t("page.detectedDescription")}
        >
          <NewRepoList repos={repos} teamId={teamId} />
        </WizardCard>
      </FocusFrame>
    );
  }

  const template =
    templateId && variantId
      ? await getTemplateVariant(templateId, variantId, locale).catch(
          () => null,
        )
      : null;
  const exitHref = template
    ? templatesHref(placement)
    : placementHref(placement);
  if ((templateId || variantId) && !template)
    return (
      <FocusFrame exitHref={exitHref}>
        <EmptyState
          graphic={<NewTemplateGoneArt />}
          title={t("page.templateGoneTitle")}
          description={t("page.templateGoneDescription")}
          action={
            <Button asChild size="sm">
              <Link href={templatesHref(placement)}>
                {t("backToTemplates")}
              </Link>
            </Button>
          }
        />
      </FocusFrame>
    );

  // A Deploy button: the project is copied into the team's Git account and built from there.
  const cloneSource =
    !template && (cloneParam || composeParam)
      ? parseCloneSource({ repo: cloneParam, compose: composeParam })
      : null;
  if (cloneParam && !cloneSource)
    return (
      <FocusFrame exitHref={exitHref}>
        <EmptyState
          graphic={<NewRepoGoneArt />}
          title={t("page.repoGoneTitle")}
          description={t("page.repoGoneDescription")}
          docs="deploy.button"
          action={
            <Button asChild size="sm">
              <Link href="/new">{t("page.createFromScratch")}</Link>
            </Button>
          }
        />
      </FocusFrame>
    );

  const imported =
    !template && !cloneSource && composeParam
      ? await runWithLocale(locale, () => loadComposeFromUrl(composeParam))
      : null;
  if (imported && !imported.ok)
    return (
      <FocusFrame exitHref={exitHref}>
        <EmptyState
          graphic={<NewComposeGoneArt />}
          title={t("page.composeGoneTitle")}
          description={imported.error}
          docs="deploy.button"
          action={
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline">
                <Link href={exitHref}>{tc("notFound.backToOverview")}</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/new">{t("page.createFromScratch")}</Link>
              </Button>
            </div>
          }
        />
      </FocusFrame>
    );

  const spec =
    template ??
    (imported
      ? {
          slug: imported.name,
          compose: imported.compose,
          config: imported.config,
        }
      : null);
  const autoDomain = spec
    ? productionDomain(spec.slug, instanceHost(), await generatedDomainZone())
    : null;
  const blueprint = spec
    ? getTemplateBlueprint(spec, { domain: autoDomain ?? undefined })
    : null;
  const logo = template
    ? await templateLogoDataUri(template.variant.logo)
    : (imported?.logo ?? null);
  const veil = template?.variant.accent ?? undefined;

  const [
    servers,
    buildServers,
    installations,
    connections,
    sharedVars,
    instanceAdmin,
    cloneTargets,
    deploPicks,
  ] = await Promise.all([
    listServerChoices(),
    listBuildServerChoices(),
    listGithubInstallations(),
    listGitConnections().then((all) =>
      all.map((c) => ({
        ...c,
        healthError: localizeErrorText(locale, c.healthError),
      })),
    ),
    listSharedVars().catch(() => []),
    isInstanceAdmin(),
    cloneSource
      ? listCloneDestinations().catch(() => ({
          destinations: [],
          unreachable: [],
        }))
      : null,
    requireActiveTeamId().then(capsServerChoice),
  ]);
  const adminNames =
    servers.length === 0 && !instanceAdmin ? await instanceAdminNames() : [];
  const signIn = one(params.github);
  const clone: WizardClone | undefined =
    cloneSource && cloneTargets
      ? {
          host: cloneSource.host,
          hostLabel: cloneHostLabel(cloneSource.host),
          fullName: cloneSource.fullName,
          ref: cloneSource.ref,
          composeFile: cloneSource.composeFile,
          repoParam: cloneParam ?? null,
          composeParam: composeParam ?? null,
          suggestedName: suggestedRepoName(cloneSource),
          destinations: cloneTargets.destinations,
          unreachable: cloneTargets.unreachable,
          signIn: signIn === "denied" || signIn === "error" ? signIn : null,
        }
      : undefined;

  return (
    <FocusFrame exitHref={exitHref} narrow={Boolean(spec || clone)}>
      <NewAppWizard
        servers={servers}
        serverChoice={!deploPicks}
        buildServers={buildServers}
        sharedVars={sharedVars.map((v) => ({
          id: v.id,
          key: v.key,
          type: v.type,
          teamWide: v.teamWide,
        }))}
        installations={installations}
        connections={connections}
        providers={gitProviderChoices()}
        isInstanceAdmin={instanceAdmin}
        adminNames={adminNames}
        template={
          template
            ? {
                id: template.slug,
                name: template.name,
                variantName:
                  template.variants.length > 1
                    ? template.variant.name
                    : undefined,
                description: template.variant.shortDescription,
                alerts: template.variant.alerts,
                logo,
                veil,
                compose: blueprint?.compose ?? "",
                store: template.release
                  ? {
                      templateSlug: template.slug,
                      variantSlug: template.variant.slug,
                      release: template.release.number,
                    }
                  : undefined,
                facts: blueprint?.compose
                  ? composeFacts(blueprint.compose)
                  : undefined,
                env: blueprint?.env ?? [],
                expose: blueprint?.expose ?? null,
                exposes: blueprint?.exposes ?? [],
                autoDomain,
                mounts: blueprint?.mounts ?? [],
                inputs: template.variant.inputs,
              }
            : imported && blueprint
              ? {
                  id: imported.name,
                  name: imported.name,
                  description: t("page.importedFrom", {
                    origin: imported.origin,
                  }),
                  alerts: [
                    {
                      type: "warning",
                      message: t("page.importedWarning"),
                      link: currentBrand().docsLinks
                        ? docsUrl("deploy.button", locale)
                        : undefined,
                    },
                  ],
                  logo,
                  compose: blueprint.compose,
                  facts: composeFacts(blueprint.compose),
                  env: blueprint.env,
                  expose: blueprint.expose,
                  exposes: blueprint.exposes,
                  autoDomain: blueprint.expose ? autoDomain : null,
                  mounts: blueprint.mounts,
                  imported: true,
                }
              : undefined
        }
        clone={clone}
        presetRepo={repoParam}
        presetBranch={branchParam}
        presetInstallationId={installationParam}
        presetConnectionId={connectionParam}
        presetName={template?.slug ?? imported?.name}
        presetSource={presetSource}
        placement={placement}
        exitHref={exitHref}
        backHref={detected && repoParam ? "/new?detected=1" : undefined}
      />
    </FocusFrame>
  );
}
