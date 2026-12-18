"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { useSearchParams } from "@/lib/nav";
import { EmptyState } from "@/components/shared/empty-state";
import { DocsLink } from "@/components/ui/docs-link";
import { Button } from "@/components/ui/button";
import { CategoryChips } from "@/components/templates/category-chips";
import { CategoryIcon } from "@/components/templates/category-icon";
import { rankMatches } from "@/components/templates/constellation";
import { TrademarkNote } from "@/components/templates/trademark-note";
import { TemplatesNewMenu } from "@/components/templates/new-menu";
import {
  TemplateCard,
  type StoreTemplate,
} from "@/components/templates/template-card";
import { TemplateConstellation } from "@/components/templates/template-constellation";
import { TemplateShelf } from "@/components/templates/template-shelf";
import { TemplateSearchField } from "@/components/templates/template-search";
import { TemplateSuggest } from "@/components/templates/template-suggest";
import { TemplateStory } from "@/components/templates/template-story";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import type { Storefront } from "@/lib/templates/types";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";
import { NoTemplatesMatchArt } from "@/components/art/team";

const MIN_COLLECTION_SIZE = 4;
const GRID_LIMIT = 12;
const RESULTS_PAGE = 48;
const MORE = 48;

interface Category {
  slug: string;
  name: string;
  icon: string;
  count: number;
}

export function TemplateStore({
  templates,
  storefront,
  canDeploy,
  placement = null,
}: {
  templates: StoreTemplate[];
  storefront: Storefront;
  canDeploy: boolean;
  placement?: OverviewPlacement | null;
}) {
  const searchParams = useSearchParams();
  const [q, setQ] = React.useState(() => searchParams.get("q") ?? "");
  // What the results show: typing only fills the suggestions, a submit commits it.
  const [search, setSearch] = React.useState(q);
  const [category, setCategory] = React.useState(
    () => searchParams.get("category") ?? "",
  );
  const [collection, setCollection] = React.useState(
    () => searchParams.get("collection") ?? "",
  );
  const results = React.useRef<HTMLDivElement>(null);
  const showResults = () =>
    results.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const commit = () => {
    setSearch(q.trim());
    setCollection("");
    showResults();
  };
  const pickCategory = (slug: string) => {
    setCategory(slug);
    setCollection("");
  };
  const onQuery = (next: string) => {
    setQ(next);
    if (!next.trim()) setSearch("");
  };

  // The address follows the filters without asking the server again.
  React.useEffect(() => {
    const id = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      for (const [key, value] of [
        ["q", search],
        ["category", category],
        ["collection", collection],
      ] as const)
        if (value) params.set(key, value);
        else params.delete(key);
      const next = params.toString();
      if (next !== window.location.search.slice(1))
        window.history.replaceState(
          null,
          "",
          next ? `?${next}` : window.location.pathname,
        );
    }, 250);
    return () => clearTimeout(id);
  }, [search, category, collection]);

  // A tap stays instant while the results catch up.
  const deferredCategory = React.useDeferredValue(category);

  const categories = React.useMemo<Category[]>(() => {
    const seen = new Map<string, Category>();
    for (const t of templates) {
      const cur = seen.get(t.category.slug);
      if (cur) cur.count += 1;
      else
        seen.set(t.category.slug, {
          slug: t.category.slug,
          name: t.category.name,
          icon: t.category.icon,
          count: 1,
        });
    }
    return [...seen.values()].sort((a, b) => b.count - a.count);
  }, [templates]);

  return (
    <div className="space-y-5 md:space-y-8">
      <StoreHero
        count={templates.length}
        query={q}
        onQuery={onQuery}
        canDeploy={canDeploy}
        templates={templates}
        constellation={storefront.constellation}
        placement={placement}
        onSubmit={commit}
      />

      <div ref={results} className="scroll-mt-20">
        <CategoryChips
          categories={categories}
          active={category}
          onSelect={pickCategory}
          className="max-md:-mx-4 max-md:px-4 sm:max-md:-mx-6 sm:max-md:px-6 md:justify-center-safe"
        />
      </div>

      <StoreResults
        templates={templates}
        storefront={storefront}
        categories={categories}
        category={deferredCategory}
        q={search}
        collection={collection}
        canDeploy={canDeploy}
        placement={placement}
        onClearSearch={() => onQuery("")}
        onSelectCategory={(slug) => {
          pickCategory(slug);
          showResults();
        }}
        onSeeCollection={(title) => {
          setCollection(title);
          showResults();
        }}
        onCloseCollection={() => setCollection("")}
      />

      <TrademarkNote />
    </div>
  );
}

const StoreResults = React.memo(function StoreResults({
  templates,
  storefront,
  categories,
  category,
  q,
  collection,
  canDeploy,
  placement,
  onClearSearch,
  onSelectCategory,
  onSeeCollection,
  onCloseCollection,
}: {
  templates: StoreTemplate[];
  storefront: Storefront;
  categories: Category[];
  category: string;
  q: string;
  collection: string;
  canDeploy: boolean;
  placement: OverviewPlacement | null;
  onClearSearch: () => void;
  onSelectCategory: (slug: string) => void;
  onSeeCollection: (title: string) => void;
  onCloseCollection: () => void;
}) {
  const tr = useTranslations("templates");
  const tc = useTranslations("common");
  const bySlug = React.useMemo(
    () => new Map(templates.map((t) => [t.slug, t])),
    [templates],
  );
  const sorted = React.useMemo(() => [...templates].sort(byName), [templates]);

  // A collection opens only from the browsing view, so a search or a category closes it.
  const open =
    !q && !category && collection
      ? storefront.collections.find((c) => c.title === collection)
      : undefined;

  const filtered = React.useMemo(() => {
    if (open) return collectionPicks(open, bySlug);
    const shelf = category
      ? sorted.filter((t) => t.category.slug === category)
      : sorted;
    return q ? rankMatches(shelf, q) : shelf;
  }, [sorted, category, q, open, bySlug]);

  const browsing = !q && !category && !open;
  const card = (t: StoreTemplate, className?: string) => (
    <TemplateCard
      key={t.slug}
      template={t}
      href={templateHref(t.slug, placement)}
      className={className}
    />
  );

  if (!browsing)
    return (
      <section className="space-y-3">
        <div className="flex min-h-8 items-center gap-2">
          <p className="min-w-0 truncate text-sm text-muted-foreground">
            {open
              ? tr("inCollection", {
                  count: filtered.length,
                  title: open.title,
                })
              : q
                ? tr("resultsFor", { count: filtered.length, query: q })
                : tr("results", { count: filtered.length })}
          </p>
          {q && (
            <Button variant="ghost" size="sm" onClick={onClearSearch}>
              <X />
              {tr("search.clear")}
            </Button>
          )}
          {open && (
            <Button variant="ghost" size="sm" onClick={onCloseCollection}>
              <X />
              {tc("close")}
            </Button>
          )}
        </div>
        {filtered.length ? (
          <PagedGrid
            key={`${category} ${q} ${open?.title ?? ""}`}
            items={filtered}
            first={RESULTS_PAGE}
            card={card}
          />
        ) : (
          <EmptyState
            graphic={<NoTemplatesMatchArt />}
            title={tr("noMatch.title")}
            description={tr("noMatch.description")}
          />
        )}
      </section>
    );

  const stories = storefront.stories.flatMap(({ slug, headline }) => {
    const template = bySlug.get(slug);
    return template ? [{ template, headline }] : [];
  });

  return (
    <div className="space-y-10">
      {stories.length > 0 && (
        <div
          className={cn("grid gap-3", stories.length > 1 && "lg:grid-cols-2")}
        >
          {stories.map(({ template, headline }, i) => (
            <TemplateStory
              key={template.slug}
              inverted={i === 0}
              template={template}
              headline={headline}
              placement={placement}
              canDeploy={canDeploy}
            />
          ))}
        </div>
      )}

      {storefront.collections.map((collection) => {
        const picks = collectionPicks(collection, bySlug);
        if (picks.length < MIN_COLLECTION_SIZE) return null;
        return (
          <TemplateShelf
            key={collection.title}
            title={collection.title}
            subtitle={collection.subtitle || undefined}
            templates={picks}
            placement={placement}
            canDeploy={canDeploy}
            onSeeAll={() => onSeeCollection(collection.title)}
          />
        );
      })}

      <section className="space-y-3">
        <h2 className={titleClass.section}>{tr("browseByCategory")}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {categories.map((c) => (
            <button
              key={c.slug}
              type="button"
              onClick={() => onSelectCategory(c.slug)}
              className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-foreground/20"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
                <CategoryIcon icon={c.icon} className="size-5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {c.name}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {c.count}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-end justify-between gap-4">
          <h2 className={titleClass.section}>
            {tr.rich("allTemplates", {
              count: templates.length,
              muted: (n) => (
                <span className="font-normal text-muted-foreground">{n}</span>
              ),
            })}
          </h2>
          <span className="text-sm text-muted-foreground">{tr("aToZ")}</span>
        </div>
        <PagedGrid items={sorted} first={GRID_LIMIT} card={card} />
      </section>
    </div>
  );
});

// Cards arrive a page at a time: a grid of the whole catalogue is what made the store slow.
function PagedGrid({
  items,
  first,
  card,
}: {
  items: StoreTemplate[];
  first: number;
  card: (t: StoreTemplate) => React.ReactNode;
}) {
  const t = useTranslations("templates");
  const [shown, setShown] = React.useState(first);
  const rest = items.length - shown;
  return (
    <>
      <Grid>{items.slice(0, shown).map((t) => card(t))}</Grid>
      {rest > 0 && (
        <div className="flex justify-center pt-1">
          <Button variant="outline" onClick={() => setShown(shown + MORE)}>
            {t("showMore", { count: Math.min(rest, MORE) })}
          </Button>
        </div>
      )}
    </>
  );
}

/** A collection's templates in its curated order, without the ones this catalog lacks. */
export function collectionPicks(
  collection: { slugs: readonly string[] },
  bySlug: ReadonlyMap<string, StoreTemplate>,
) {
  return collection.slugs.flatMap((slug) => bySlug.get(slug) ?? []);
}

function byName(a: StoreTemplate, b: StoreTemplate) {
  return a.name.localeCompare(b.name);
}

function Grid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {children}
    </div>
  );
}

function StoreHero({
  count,
  query,
  onQuery,
  canDeploy,
  templates,
  constellation,
  placement,
  onSubmit,
}: {
  count: number;
  query: string;
  onQuery: (next: string) => void;
  canDeploy: boolean;
  templates: StoreTemplate[];
  constellation: Storefront["constellation"];
  placement: OverviewPlacement | null;
  onSubmit: () => void;
}) {
  const t = useTranslations("templates");
  const hrefFor = (slug: string) => templateHref(slug, placement);
  return (
    <section className="space-y-4 md:space-y-2 md:pt-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 lg:flex lg:items-end">
        <div className="max-lg:contents lg:min-w-0 lg:flex-1">
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            {t("title")}
          </h1>
          <p className="text-sm text-balance text-muted-foreground max-lg:col-span-2 max-lg:row-start-2 lg:mt-2">
            {t("lead", { count })} <DocsLink topic="deploy.fromTemplate" />
          </p>
        </div>
        <TemplatesNewMenu canDeploy={canDeploy} placement={placement} />
      </div>
      <TemplateSuggest
        templates={templates}
        query={query}
        hrefFor={hrefFor}
        onSeeAll={onSubmit}
        size="sm"
      >
        {(suggest) => (
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmit();
            }}
            className="md:hidden"
          >
            <TemplateSearchField
              value={query}
              onChange={onQuery}
              inputProps={suggest}
            />
          </form>
        )}
      </TemplateSuggest>
      <TemplateConstellation
        templates={templates}
        constellation={constellation}
        query={query}
        onQuery={onQuery}
        onSubmit={onSubmit}
        hrefFor={hrefFor}
        total={count}
      />
    </section>
  );
}
