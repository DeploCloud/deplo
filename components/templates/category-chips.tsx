"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, LayoutGrid } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CategoryIcon } from "@/components/templates/category-icon";
import { fadeMask, useEdgeFade } from "@/components/templates/edge-fade";
import { cn } from "@/lib/utils";

export interface ChipCategory {
  slug: string;
  name: string;
  icon: string;
  count: number;
}

// From md up: All, four categories, and More for the rest. A phone scrolls through every one.
const MAX_SHOWN = 4;

export function CategoryChips({
  categories,
  active,
  onSelect,
  className,
}: {
  categories: ChipCategory[];
  active: string;
  onSelect: (slug: string) => void;
  className?: string;
}) {
  const { ref, edges, onScroll } = useEdgeFade();
  const t = useTranslations("templates");

  // The chosen one can be past the edge: the list further down the page picks one too.
  React.useEffect(() => {
    const row = ref.current;
    const chip = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !chip) return;
    row.scrollTo({
      left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2,
      behavior: "smooth",
    });
  }, [active, ref]);

  const room =
    categories.length > MAX_SHOWN + 1 ? MAX_SHOWN : categories.length;
  const picked = categories.findIndex((c) => c.slug === active);
  const first = picked >= room ? room - 1 : room;
  const inMore = (i: number) => i >= first && i !== picked;
  const more = categories.filter((_, i) => inMore(i));

  return (
    <div
      ref={ref}
      onScroll={onScroll}
      style={fadeMask(edges.left, edges.right)}
      className={cn(
        "relative z-10 -mx-1 -mt-1 scrollbar-none flex items-center gap-2 overflow-x-auto p-1",
        className,
      )}
    >
      <Chip
        active={!active}
        onClick={() => onSelect("")}
        label={t("all")}
        icon={<LayoutGrid className="size-3.5 shrink-0" />}
      />
      {categories.map((c, i) => (
        <Chip
          key={c.slug}
          active={active === c.slug}
          onClick={() => onSelect(active === c.slug ? "" : c.slug)}
          label={c.name}
          icon={<CategoryIcon icon={c.icon} className="size-3.5 shrink-0" />}
          className={inMore(i) ? "md:hidden" : undefined}
        />
      ))}

      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs text-muted-foreground transition-colors hover:text-foreground max-md:hidden"
            >
              {t("more")}
              <ChevronDown className="size-3.5 shrink-0 opacity-70" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
            {more.map((c) => (
              <DropdownMenuItem
                key={c.slug}
                onSelect={() => onSelect(c.slug)}
                className="gap-2"
              >
                <CategoryIcon icon={c.icon} className="size-4 shrink-0" />
                <span className="flex-1">{c.name}</span>
                <span className="text-xs text-muted-foreground">{c.count}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
  icon,
  className,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs transition-colors",
        active
          ? "border-primary/60 bg-primary-wash text-foreground"
          : "border-border bg-background text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      {icon}
      {label}
    </button>
  );
}
