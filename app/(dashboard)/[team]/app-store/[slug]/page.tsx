import Link from "@/components/ui/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { BookOpen, ChevronRight, CircleArrowUp, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { EmptyState } from "@/components/shared/empty-state";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoTile } from "@/components/templates/logo-tile";
import { toStoreTemplate } from "@/components/templates/store-template";
import {
  LOCKUP_GRID,
  TemplateLockup,
} from "@/components/templates/template-lockup";
import { RemoteMarkdown } from "@/components/shared/remote-markdown";
import { TemplateAlerts } from "@/components/templates/template-alerts";
import { TemplateGallery } from "@/components/templates/template-gallery";
import { RailHeader } from "@/components/templates/template-rail";
import { TrademarkNote } from "@/components/templates/trademark-note";
import { VariantPicker } from "@/components/templates/variant-picker";
import { hasCapabilityAnywhere } from "@/lib/membership";
import { formats } from "@/lib/i18n/format";
import { resolveOverviewPlacement } from "@/lib/data/placement";
import {
  newAppHref,
  placementFromSearchParams,
  templateHref,
  templatesHref,
  type OverviewPlacement,
} from "@/lib/overview-links";
import { pickRelated } from "@/lib/templates/related";
import { getCatalogTemplate, listCatalog } from "@/lib/templates/catalog";
import { latestStoreReleases } from "@/lib/templates/releases";
import { DocsLink } from "@/components/ui/docs-link";
import { defaultVariant } from "@/lib/templates/types";
import { titleClass } from "@/components/shared/page-header";
import { DeployButton, Fact, Row, TopBar } from "./template-parts";
import { TemplateGoneArt } from "@/components/art/team";

const RELATED = 6;

export async function generateMetadata(
  props: PageProps<"/[team]/app-store/[slug]">,
) {
  const { slug } = await props.params;
  const template = await getCatalogTemplate(slug, await getLocale()).catch(
    () => null,
  );
  const t = await getTranslations("templates");
  return { title: template ? template.name : t("template") };
}

export default async function TemplatePage(
  props: PageProps<"/[team]/app-store/[slug]">,
) {
  const [{ slug }, searchParams, locale] = await Promise.all([
    props.params,
    props.searchParams,
    getLocale(),
  ]);

  const [placement, canDeploy, template] = await Promise.all([
    resolveOverviewPlacement(placementFromSearchParams(searchParams)),
    hasCapabilityAnywhere("create_apps"),
    getCatalogTemplate(slug, locale).catch(() => null),
  ]);
  const tr = await getTranslations("templates");

  if (!template)
    return (
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <TopBar placement={placement} />
        <EmptyState
          graphic={<TemplateGoneArt />}
          title={tr("gone.title")}
          description={tr("gone.description")}
          action={
            <Button asChild size="sm">
              <Link href={templatesHref(placement)}>{tr("gone.back")}</Link>
            </Button>
          }
        />
      </div>
    );

  const fallbackVariant = defaultVariant(template);
  const wanted = Array.isArray(searchParams.variant)
    ? searchParams.variant[0]
    : searchParams.variant;
  const variant =
    template.variants.find((v) => v.slug === wanted) ?? fallbackVariant;
  const manyVariants = template.variants.length > 1;

  const [catalog, releases, f] = await Promise.all([
    listCatalog(locale).catch(() => []),
    latestStoreReleases(),
    getFormatter().then((format) => formats(format, locale)),
  ]);
  const release = releases.get(`${template.slug}/${variant.slug}`);
  const category = variant.category;
  const related = pickRelated(
    catalog,
    template.slug,
    category.slug,
    RELATED,
    RELATED,
  );
  // "More Other apps" says nothing, so the catch-all category keeps the generic title.
  const sameCategory =
    category.slug !== "other" &&
    related.every((t) => defaultVariant(t).category.slug === category.slug);
  const inCategory = catalog.filter(
    (t) =>
      t.slug !== template.slug &&
      defaultVariant(t).category.slug === category.slug,
  ).length;

  const deployHref = newAppHref(placement, {
    template: template.slug,
    variant: variant.slug,
  });
  const { github, website } = variant.links;
  const docs = variant.links.docs?.find(
    (url) => url !== github && url !== website,
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8">
      <TopBar placement={placement} />

      <header className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center">
          <LogoTile
            src={variant.logo}
            accent={variant.accent}
            size={112}
            logoSize={76}
            className="rounded-[1.75rem]"
          />
          <div className="min-w-0">
            <h1 className="text-3xl font-semibold tracking-tight text-balance md:text-4xl">
              {template.name}
            </h1>
            <p className="mt-2 max-w-xl text-base text-balance text-muted-foreground">
              {variant.shortDescription}
            </p>
            {release && (
              <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                <CircleArrowUp className="size-4 shrink-0" />
                <span>
                  {tr("details.managed")} <DocsLink topic="store.updates" />
                </span>
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
          {manyVariants && (
            <VariantPicker
              selected={variant.slug}
              className="rounded-full"
              variants={template.variants.map((v) => ({
                slug: v.slug,
                name: v.name,
                href: templateHref(template.slug, placement, v.slug),
              }))}
            />
          )}
          <DeployButton
            canDeploy={canDeploy}
            href={deployHref}
            className="rounded-full px-5"
          />
        </div>
      </header>

      {variant.alerts.length > 0 && <TemplateAlerts alerts={variant.alerts} />}

      {variant.images.length > 0 && (
        <TemplateGallery images={variant.images} name={template.name} />
      )}

      <ScrollFade>
        <dl className="flex divide-x divide-border">
          <Fact label={tr("details.category")}>
            <Link
              href={categoryHref(placement, category.slug)}
              className="flex min-w-0 items-center gap-1.5 hover:text-muted-foreground"
            >
              <CategoryIcon icon={category.icon} className="size-4" />
              <span className="truncate">{category.name}</span>
            </Link>
          </Fact>
          {release && (
            <Fact label={tr("details.version")}>
              <span>{release.version}</span>
            </Fact>
          )}
          <Fact label={tr("details.developedBy")}>
            <span>{variant.developedBy.label}</span>
          </Fact>
          {known(variant.lastUpdate) && (
            <Fact label={tr("details.updated")}>
              <span>{f.timeAgo(variant.lastUpdate)}</span>
            </Fact>
          )}
          {known(variant.createdAt) && (
            <Fact label={tr("details.added")}>
              <span>{f.date(variant.createdAt)}</span>
            </Fact>
          )}
        </dl>
      </ScrollFade>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="min-w-0 space-y-3">
          <h2 className={titleClass.section}>{tr("about")}</h2>
          <RemoteMarkdown source={variant.description} />
        </section>
        <section className="space-y-3">
          <h2 className={titleClass.section}>{tr("information")}</h2>
          <dl className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
            <Row label={tr("details.developedBy")}>
              <ExternalLink
                href={variant.developedBy.url}
                label={variant.developedBy.label}
              />
            </Row>
            {variant.links.github && (
              <Row label={tr("details.sourceCode")}>
                <ExternalLink
                  href={variant.links.github}
                  label="GitHub"
                  icon={<GitHubIcon className="size-3.5" />}
                />
              </Row>
            )}
            {variant.links.website && (
              <Row label={tr("details.website")}>
                <ExternalLink
                  href={variant.links.website}
                  label={hostOf(variant.links.website)}
                  icon={<Globe className="size-3.5" />}
                />
              </Row>
            )}
            {docs && (
              <Row label={tr("details.documentation")}>
                <ExternalLink
                  href={docs}
                  label={hostOf(
                    docs,
                    !!website && hostOf(website) === hostOf(docs),
                  )}
                  icon={<BookOpen className="size-3.5" />}
                />
              </Row>
            )}
          </dl>
        </section>
      </div>

      {related.length > 0 && (
        <section className="space-y-3">
          <RailHeader
            title={
              sameCategory
                ? tr("moreIn", { category: category.name })
                : tr("youMightLike")
            }
          >
            {inCategory > related.length && (
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="-me-2 text-muted-foreground hover:text-foreground"
              >
                <Link href={categoryHref(placement, category.slug)}>
                  {tr("seeAll")}
                  <ChevronRight />
                </Link>
              </Button>
            )}
          </RailHeader>
          <div className={LOCKUP_GRID}>
            {related.map((t) => (
              <TemplateLockup
                key={t.slug}
                template={toStoreTemplate(t)}
                placement={placement}
              />
            ))}
          </div>
        </section>
      )}

      <TrademarkNote />
    </div>
  );
}

function ExternalLink({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon?: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex max-w-full items-center gap-1.5 hover:text-muted-foreground"
    >
      {icon}
      <span className="truncate">{label}</span>
    </a>
  );
}

function categoryHref(placement: OverviewPlacement | null, slug: string) {
  const [path, query] = templatesHref(placement).split("?");
  const params = new URLSearchParams(query);
  params.set("category", slug);
  return `${path}?${params}`;
}

// The catalog writes an unknown date as the Unix epoch.
const known = (date: string) => Date.parse(date) > 0;

// `pageOnly` names docs on the website's own host by their page, so they never read as a second website.
function hostOf(url: string, pageOnly = false): string {
  try {
    const { host, pathname } = new URL(url);
    if (pageOnly) return pathname.replace(/\/$/, "") || "/";
    return host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
