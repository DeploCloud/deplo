import { useTranslations } from "next-intl";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoTile } from "@/components/templates/logo-tile";
import type { StoreTemplate } from "@/components/templates/store-template";

export interface CategoryEntry {
  slug: string;
  name: string;
  icon: string;
  count: number;
  /** Up to three of its best-known templates, shown as a stack of logos. */
  faces: StoreTemplate[];
}

export function CategoryGrid({
  categories,
  onSelect,
}: {
  categories: CategoryEntry[];
  onSelect: (slug: string) => void;
}) {
  const t = useTranslations("templates");
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {categories.map((c) => (
        <button
          key={c.slug}
          type="button"
          onClick={() => onSelect(c.slug)}
          className="flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-border bg-card p-3 text-start transition-colors hover:border-foreground/20 focus-visible:border-foreground/20"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted">
            <CategoryIcon icon={c.icon} className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{c.name}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
              {t("results", { count: c.count })}
            </span>
          </span>
          <span aria-hidden className="flex shrink-0 ps-2">
            {c.faces.map((f) => (
              <LogoTile
                key={f.slug}
                src={f.logo}
                accent={f.accent}
                size={30}
                logoSize={20}
                className="-ms-2 rounded-lg bg-card ring-2 ring-card"
              />
            ))}
          </span>
        </button>
      ))}
    </div>
  );
}
