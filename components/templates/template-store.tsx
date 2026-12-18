"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { useSearchParams } from "@/lib/nav";
import { EmptyState } from "@/components/shared/empty-state";
import { DocsLink } from "@/components/ui/docs-link";
import { Button } from "@/components/ui/button";
import { CategoryChips } from "@/components/templates/category-chips";
import {
  CategoryGrid,
  type CategoryEntry,
} from "@/components/templates/category-grid";
import { FeaturedGallery } from "@/components/templates/featured-gallery";
import { rankMatches } from "@/components/templates/search-rank";
import { TrademarkNote } from "@/components/templates/trademark-note";
import { TemplatesNewMenu } from "@/components/templates/new-menu";
import type { StoreTemplate } from "@/components/templates/store-template";
import { TemplateList } from "@/components/templates/template-list";
import { RailHeader } from "@/components/templates/template-rail";
import {
  SHELF_SIZE,
  TemplateShelf,
} from "@/components/templates/template-shelf";
import { TemplateSearchField } from "@/components/templates/template-search";
import { TemplateSuggest } from "@/components/templates/template-suggest";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import type { Storefront } from "@/lib/templates/types";
import { NoTemplatesMatchArt } from "@/components/art/team";

const MIN_COLLECTION_SIZE = 4;
const FACES = 3;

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
  const t = useTranslations("templates");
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
  const commit = (next = q) => {
    setQ(next);
    setSearch(next.trim());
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

  const bySlug = React.useMemo(
    () => new Map(templates.map((tpl) => [tpl.slug, tpl])),
    [templates],
  );
  const categories = React.useMemo(
    () => categoryEntries(templates, curatedOrder(storefront), bySlug),
    [templates, storefront, bySlug],
  );
  const features = storefront.stories.flatMap(({ slug, ...story }) => {
    const template = bySlug.get(slug);
    return template ? [{ template, ...story }] : [];
  });

  return (
    <div className="space-y-6 md:space-y-8">
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:pt-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">
            {t("title")}
          </h1>
          <p className="mt-1 text-sm text-balance text-muted-foreground">
            {t("lead", { count: templates.length })}{" "}
            <DocsLink topic="deploy.fromTemplate" />
          </p>
        </div>
        <div className="flex items-center gap-2 md:w-[28rem]">
          <TemplateSuggest
            templates={templates}
            query={q}
            hrefFor={(slug) => templateHref(slug, placement)}
            onSeeAll={() => commit()}
            popular={storefront.constellation.searches}
            onPick={commit}
            size="sm"
          >
            {(suggest) => (
              <form
                role="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  commit();
                }}
                className="min-w-0 flex-1"
              >
                <TemplateSearchField
                  value={q}
                  onChange={onQuery}
                  inputProps={suggest}
                />
              </form>
            )}
          </TemplateSuggest>
          <TemplatesNewMenu canDeploy={canDeploy} placement={placement} />
        </div>
      </header>

      {features.length > 0 && (
        <FeaturedGallery features={features} placement={placement} />
      )}

      <div ref={results} className="scroll-mt-20">
        <CategoryChips
          categories={categories}
          active={category}
          onSelect={pickCategory}
          className="max-md:-mx-4 max-md:px-4 sm:max-md:-mx-6 sm:max-md:px-6"
        />
      </div>

      <StoreResults
        templates={templates}
        bySlug={bySlug}
        storefront={storefront}
        categories={categories}
        category={deferredCategory}
        q={search}
        collection={collection}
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
  bySlug,
  storefront,
  categories,
  category,
  q,
  collection,
  placement,
  onClearSearch,
  onSelectCategory,
  onSeeCollection,
  onCloseCollection,
}: {
  templates: StoreTemplate[];
  bySlug: ReadonlyMap<string, StoreTemplate>;
  storefront: Storefront;
  categories: CategoryEntry[];
  category: string;
  q: string;
  collection: string;
  placement: OverviewPlacement | null;
  onClearSearch: () => void;
  onSelectCategory: (slug: string) => void;
  onSeeCollection: (title: string) => void;
  onCloseCollection: () => void;
}) {
  const tr = useTranslations("templates");
  const tc = useTranslations("common");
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

  if (q || category || open)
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
          <TemplateList
            key={`${category} ${q} ${open?.title ?? ""}`}
            templates={filtered}
            placement={placement}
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

  return (
    <div className="space-y-10">
      {shelfPicks(storefront.collections, bySlug).map(({ c, picks }) => (
        <TemplateShelf
          key={c.title}
          title={c.title}
          subtitle={c.subtitle || undefined}
          templates={picks}
          placement={placement}
          onSeeAll={() => onSeeCollection(c.title)}
        />
      ))}

      <section className="space-y-3">
        <RailHeader title={tr("browseByCategory")} />
        <CategoryGrid categories={categories} onSelect={onSelectCategory} />
      </section>

      <section className="space-y-3">
        <RailHeader
          title={tr("allTemplates")}
          subtitle={tr("allSubtitle", { count: templates.length })}
        />
        <TemplateList templates={sorted} placement={placement} />
      </section>
    </div>
  );
});

/** A collection's templates in its curated order, without the ones this catalog lacks. */
export function collectionPicks(
  collection: { slugs: readonly string[] },
  bySlug: ReadonlyMap<string, StoreTemplate>,
) {
  return spreadByCategory(
    collection.slugs.flatMap((slug) => bySlug.get(slug) ?? []),
  );
}

/** Shelves top to bottom; what a shelf above already shows moves to the end of the next. */
export function shelfPicks<C extends { slugs: readonly string[] }>(
  collections: readonly C[],
  bySlug: ReadonlyMap<string, StoreTemplate>,
) {
  const shown = new Set<string>();
  return collections.flatMap((c) => {
    const all = collectionPicks(c, bySlug);
    if (all.length < MIN_COLLECTION_SIZE) return [];
    const fresh = all.filter((t) => !shown.has(t.slug));
    const picks = [
      ...spreadByCategory(fresh),
      ...all.filter((t) => shown.has(t.slug)),
    ];
    for (const t of picks.slice(0, SHELF_SIZE)) shown.add(t.slug);
    return [{ c, picks }];
  });
}

/** The order kept, but a template steps back when the two before it share its category. */
export function spreadByCategory(templates: StoreTemplate[]): StoreTemplate[] {
  const left = [...templates];
  const out: StoreTemplate[] = [];
  while (left.length) {
    const near = new Set(out.slice(-2).map((t) => t.category.slug));
    const i = left.findIndex((t) => !near.has(t.category.slug));
    out.push(...left.splice(Math.max(i, 0), 1));
  }
  return out;
}

/** Every slug the storefront names, best known first: stories, collections, then the rest it lists. */
export function curatedOrder(storefront: Storefront): string[] {
  const { stories, collections, constellation: c } = storefront;
  return [
    ...new Set([
      ...stories.map((s) => s.slug),
      ...collections.flatMap((col) => col.slugs),
      ...c.top,
      ...c.bottom,
      ...c.backdrop,
    ]),
  ];
}

/** Categories by size, each with the logos of its best-known templates, curated ones first. */
export function categoryEntries(
  templates: StoreTemplate[],
  curated: string[],
  bySlug: ReadonlyMap<string, StoreTemplate>,
): CategoryEntry[] {
  const seen = new Map<string, CategoryEntry>();
  const order = [
    ...curated.flatMap((slug) => bySlug.get(slug) ?? []),
    ...[...templates].sort(byName),
  ];
  for (const t of templates) {
    const cur = seen.get(t.category.slug);
    if (cur) cur.count += 1;
    else seen.set(t.category.slug, { ...t.category, count: 1, faces: [] });
  }
  for (const t of order) {
    const entry = seen.get(t.category.slug);
    if (
      entry &&
      t.logo &&
      entry.faces.length < FACES &&
      !entry.faces.includes(t)
    )
      entry.faces.push(t);
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

function byName(a: StoreTemplate, b: StoreTemplate) {
  return a.name.localeCompare(b.name);
}
