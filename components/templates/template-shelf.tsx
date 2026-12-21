"use client";

import { useTranslations } from "next-intl";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RailHeader } from "@/components/templates/template-rail";
import {
  LOCKUP_GRID,
  TemplateLockup,
} from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/store-template";
import type { OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

// Three rows at every width: one column on a phone, two on a tablet, three on a desktop.
export const SHELF_SIZE = 9;
const hiddenWhenShut = (i: number) =>
  i >= SHELF_SIZE
    ? "hidden"
    : i >= 6
      ? "max-lg:hidden"
      : i >= 3
        ? "max-sm:hidden"
        : "";
const fitsWithout = (n: number) =>
  n <= 3 ? "hidden" : n <= 6 ? "sm:hidden" : n <= 9 ? "lg:hidden" : "";

/** A collection as three rows of templates; See all opens it as results. */
export function TemplateShelf({
  title,
  subtitle,
  templates,
  placement,
  onSeeAll,
}: {
  title: string;
  subtitle?: string;
  templates: StoreTemplate[];
  placement: OverviewPlacement | null;
  onSeeAll: () => void;
}) {
  const t = useTranslations("templates");
  return (
    <section className="space-y-3">
      <RailHeader title={title} subtitle={subtitle}>
        <Button
          variant="ghost"
          size="sm"
          onClick={onSeeAll}
          className={cn(
            "-me-2 text-muted-foreground hover:text-foreground",
            fitsWithout(templates.length),
          )}
        >
          {t("seeAll")}
          <ChevronRight className="size-4" />
        </Button>
      </RailHeader>
      <div className={LOCKUP_GRID}>
        {templates.map((tpl, i) => (
          <TemplateLockup
            key={tpl.slug}
            template={tpl}
            placement={placement}
            className={hiddenWhenShut(i)}
          />
        ))}
      </div>
    </section>
  );
}
