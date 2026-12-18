"use client";

import { LayoutGrid, List } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { cn } from "@/lib/utils";

export type ListView = "grid" | "list";

export function ViewToggle({
  view,
  onView,
  gridLabel,
  listLabel,
  className,
}: {
  view: ListView;
  onView: (v: ListView) => void;
  gridLabel?: string;
  listLabel?: string;
  className?: string;
}) {
  const t = useTranslations("shared.view");
  const options = [
    ["grid", gridLabel ?? t("grid"), LayoutGrid],
    ["list", listLabel ?? t("list"), List],
  ] as const;

  return (
    <SlidingButtonGroup className={cn("gap-1", className)}>
      {options.map(([value, label, Icon]) => {
        const active = view === value;
        return (
          <SimpleTooltip key={value} content={label}>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onView(value)}
              aria-label={label}
              aria-pressed={active}
              className={
                active
                  ? "text-foreground hover:bg-transparent"
                  : "text-muted-foreground"
              }
            >
              <Icon className="size-4" />
            </Button>
          </SimpleTooltip>
        );
      })}
    </SlidingButtonGroup>
  );
}

// The same choice as a labelled full-width pair, for the mobile filters sheet.
export function ViewChoice({
  view,
  onView,
  gridLabel,
  listLabel,
}: {
  view: ListView;
  onView: (v: ListView) => void;
  gridLabel?: string;
  listLabel?: string;
}) {
  const t = useTranslations("shared.view");
  const options = [
    ["grid", gridLabel ?? t("grid"), LayoutGrid],
    ["list", listLabel ?? t("list"), List],
  ] as const;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t("layout")}</p>
      <div
        role="group"
        aria-label={t("layout")}
        className="grid grid-cols-2 gap-2"
      >
        {options.map(([value, label, Icon]) => (
          <Button
            key={value}
            type="button"
            variant={view === value ? "secondary" : "outline"}
            aria-pressed={view === value}
            onClick={() => onView(value)}
          >
            <Icon />
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
