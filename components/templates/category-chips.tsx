"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CategoryIcon } from "@/components/templates/category-icon";
import { Chip } from "@/components/ui/chip";
import { useDragScroll } from "@/components/ui/drag-scroll";
import { fadeMask, useEdgeFade } from "@/components/ui/scroll-fade";
import { cn } from "@/lib/utils";

export interface ChipCategory {
  slug: string;
  name: string;
  icon: string;
  count: number;
}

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
  const drag = useDragScroll();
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

  return (
    <div
      ref={ref}
      onScroll={onScroll}
      {...drag}
      style={fadeMask(edges.left, edges.right)}
      className={cn(
        "relative z-10 -mx-1 -mt-1 scrollbar-none flex items-center gap-2 overflow-x-auto p-1 select-none",
        className,
      )}
    >
      <Chip
        size="lg"
        active={!active}
        onClick={() => onSelect("")}
        label={t("all")}
        icon={<CategoryIcon icon="all" className="size-5 shrink-0" />}
      />
      {categories.map((c) => (
        <Chip
          key={c.slug}
          size="lg"
          active={active === c.slug}
          onClick={() => onSelect(active === c.slug ? "" : c.slug)}
          label={c.name}
          icon={<CategoryIcon icon={c.icon} className="size-5 shrink-0" />}
        />
      ))}
    </div>
  );
}
