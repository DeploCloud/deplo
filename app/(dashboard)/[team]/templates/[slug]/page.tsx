import Link from "@/components/ui/link";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { BookOpen, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollFade } from "@/components/ui/scroll-fade";
import { EmptyState } from "@/components/shared/empty-state";
import { GitHubIcon } from "@/components/shared/brand-icons";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoGlow, LogoTile } from "@/components/templates/logo-tile";
import {
  TemplateCard,
  toStoreTemplate,
} from "@/components/templates/template-card";
import { RemoteMarkdown } from "@/components/shared/remote-markdown";
import { TemplateAlerts } from "@/components/templates/template-alerts";
import { TemplateGallery } from "@/components/templates/template-gallery";
import { TemplateRail } from "@/components/templates/template-rail";
import { TrademarkNote } from "@/components/templates/trademark-note";
import { VariantPicker } from "@/components/templates/variant-picker";
import { auroraProps } from "@/components/templates/veil";
import { hasCapability } from "@/lib/membership";
import { formats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { resolveOverviewPlacement } from "@/lib/data/placement";
import {
  newAppHref,
  placementFromSearchParams,
  templateHref,
  templatesHref,
} from "@/lib/overview-links";
import { pickRelated } from "@/lib/templates/related";
import { getCatalogTemplate, listCatalog } from "@/lib/templates/catalog";
import { defaultVariant } from "@/lib/templates/types";
import { titleClass } from "@/components/shared/page-header";
import { DeployButton, Fact, Row, TopBar } from "./template-parts";
import { TemplateGoneArt } from "@/components/art/team";

const RELATED_MIN = 6;
const RELATED_MAX = 12;

export async function generateMetadata(
  props: PageProps<"/[team]/templates/[slug]">,
) {
  const { slug } = await props.params;
  const template = await getCatalogTemplate(slug).catch(() => null);
  const t = await getTranslations("templates");
  return { title: template ? template.name : t("template") };
}

export default async function TemplatePage(
  props: PageProps<"/[team]/templates/[slug]">,
) {
  const [{ slug }, searchParams] = await Promise.all([
    props.params,
    props.searchParams,
  ]);

  const [placement, canDeploy, template] = await Promise.all([
    resolveOverviewPlacement(placementFromSearchParams(searchParams)),
    hasCapability("create_apps"),
    getCatalogTemplate(slug).catch(() => null),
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

  const [catalog, f] = await Promise.all([
    listCatalog().catch(() => []),
    getFormatter().then(async (format) => formats(format, await getLocale())),
  ]);
  const related = pickRelated(
    catalog,
    template.slug,
    variant.category.slug,
    RELATED_MIN,
    RELATED_MAX,
  );

  const deployHref = newAppHref(placement, {
    template: template.slug,
    variant: variant.slug,
  });
  const aurora = auroraProps(variant.accent);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8">
      <TopBar placement={placement} />

      <header
        style={aurora.style}
        className={cn(
          "relative isolate overflow-hidden rounded-3xl border border-border",
          aurora.className,
        )}
      >
        <LogoGlow src={variant.logo} className="-start-24 -top-32 size-112" />
        <div className="flex flex-col gap-6 p-6 md:flex-row md:items-end md:justify-between md:p-10">
          <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center">
            <LogoTile
              src={variant.logo}
              accent={variant.accent}
              size={112}
              logoSize={76}
              className="rounded-[1.75rem]"
              glass
            />
            <div className="min-w-0">
              <h1 className="text-3xl font-semibold tracking-tight text-balance md:text-4xl">
                {template.name}
              </h1>
              <p className="mt-2 max-w-xl text-base text-balance text-foreground/75">
                {variant.shortDescription}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center">
            {manyVariants && (
              <VariantPicker
                selected={variant.slug}
                className="rounded-full border-foreground/15 bg-background/40 backdrop-blur-md"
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
        </div>
        <ScrollFade className="border-t border-foreground/10 px-6 py-4 md:px-10">
          <dl className="flex divide-x divide-foreground/10">
            <Fact label={tr("details.category")}>
              <CategoryIcon icon={variant.category.icon} className="size-4" />
              <span>{variant.category.name}</span>
            </Fact>
            <Fact label={tr("details.developedBy")}>
              <span>{variant.developedBy.label}</span>
            </Fact>
            <Fact label={tr("details.updated")}>
              <span>{f.timeAgo(variant.lastUpdate)}</span>
            </Fact>
            <Fact label={tr("details.added")}>
              <span>{f.date(variant.createdAt)}</span>
            </Fact>
          </dl>
        </ScrollFade>
      </header>

      {variant.alerts.length > 0 && <TemplateAlerts alerts={variant.alerts} />}

      {variant.images.length > 0 && (
        <TemplateGallery images={variant.images} name={template.name} />
      )}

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
            <Row label={tr("details.submittedBy")}>
              <ExternalLink
                href={variant.submittedBy.url}
                label={variant.submittedBy.label}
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
            {variant.links.docs?.map((url) => (
              <Row key={url} label={tr("details.documentation")}>
                <ExternalLink
                  href={url}
                  label={hostOf(url)}
                  icon={<BookOpen className="size-3.5" />}
                />
              </Row>
            ))}
          </dl>
        </section>
      </div>

      {related.length > 0 && (
        <TemplateRail title={tr("youMightLike")}>
          {related.map((t) => (
            <TemplateCard
              key={t.slug}
              template={toStoreTemplate(t)}
              href={templateHref(t.slug, placement)}
              className="w-64"
            />
          ))}
        </TemplateRail>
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

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}
