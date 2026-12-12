"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Check, LayoutGrid } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CategoryIcon } from "@/components/templates/category-icon";
import { cn } from "@/lib/utils";

export interface ChipCategory {
  slug: string;
  name: string;
  icon: string;
  count: number;
}

const GAP = 8;
const DESKTOP = 640;
const MORE_FALLBACK = 96;
// Six chips at most: All, four categories, and More for the rest.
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
  const rowRef = React.useRef<HTMLDivElement>(null);
  const moreRef = React.useRef<HTMLButtonElement>(null);
  const t = useTranslations("templates");
  const widths = React.useRef<number[] | null>(null);
  const [fits, setFits] = React.useState<number | null>(null);

  const measure = React.useCallback(() => {
    const row = rowRef.current;
    if (!row) return;

    if (widths.current === null) {
      const chips = row.querySelectorAll<HTMLElement>("[data-chip]");
      if (chips.length !== categories.length) return;
      widths.current = [...chips].map((c) => c.getBoundingClientRect().width);
    }
    const all = widths.current;

    if (window.innerWidth < DESKTOP) {
      setFits(null);
      return;
    }

    const allChip = row.querySelector<HTMLElement>("[data-all-chip]");
    const budget =
      row.clientWidth - (allChip?.getBoundingClientRect().width ?? 0) - GAP;

    const countThatFit = (available: number) => {
      let used = 0;
      let n = 0;
      for (const w of all) {
        const next = used + (n ? GAP : 0) + w;
        if (next > available) break;
        used = next;
        n += 1;
      }
      return n;
    };

    const loose = countThatFit(budget);
    if (loose >= all.length) {
      setFits(null);
      return;
    }
    const moreWidth =
      moreRef.current?.getBoundingClientRect().width ?? MORE_FALLBACK;
    setFits(Math.max(0, countThatFit(budget - GAP - moreWidth)));
  }, [categories.length]);

  React.useEffect(() => {
    const frame = requestAnimationFrame(measure);
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined")
      return () => cancelAnimationFrame(frame);
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [measure]);

  const cap = categories.length > MAX_SHOWN + 1 ? MAX_SHOWN : categories.length;
  const room = Math.min(fits ?? categories.length, cap);
  let shown = categories.slice(0, room);
  let hidden = categories.slice(room);

  const activeHidden = active && hidden.some((c) => c.slug === active);
  if (activeHidden) {
    const picked = hidden.find((c) => c.slug === active)!;
    shown = [...shown.slice(0, Math.max(0, shown.length - 1)), picked];
    hidden = categories.filter((c) => !shown.includes(c));
  }

  return (
    <div
      ref={rowRef}
      className={cn(
        "relative z-10 flex items-center gap-2",
        fits === null
          ? "-mx-1 -mt-1 scrollbar-none overflow-x-auto p-1"
          : "min-w-0",
        className,
      )}
    >
      <Chip
        data-all-chip
        active={!active}
        onClick={() => onSelect("")}
        label={t("all")}
        icon={<LayoutGrid className="size-3.5 shrink-0" />}
      />
      {shown.map((c) => (
        <Chip
          key={c.slug}
          data-chip
          active={active === c.slug}
          onClick={() => onSelect(active === c.slug ? "" : c.slug)}
          label={c.name}
          icon={<CategoryIcon icon={c.icon} className="size-3.5 shrink-0" />}
        />
      ))}

      {hidden.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              ref={moreRef}
              type="button"
              className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("more")}
              <ChevronDown className="size-3.5 shrink-0 opacity-70" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
            {hidden.map((c) => (
              <DropdownMenuItem
                key={c.slug}
                onSelect={() => onSelect(active === c.slug ? "" : c.slug)}
                className="gap-2"
              >
                <CategoryIcon icon={c.icon} className="size-4 shrink-0" />
                <span className="flex-1">{c.name}</span>
                <span className="text-xs text-muted-foreground">{c.count}</span>
                {active === c.slug && <Check className="size-4" />}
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
  ...props
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  icon: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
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
      )}
      {...props}
    >
      {icon}
      {label}
    </button>
  );
}
