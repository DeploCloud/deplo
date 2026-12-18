"use client";

import { useTranslations } from "next-intl";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RailHeader } from "@/components/templates/template-rail";
import { LogoGlow } from "@/components/templates/logo-tile";
import { TemplateLockup } from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/template-card";
import type { OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

// Three rows at every width: one column on a phone, two on a tablet, three on a desktop.
const hiddenWhenShut = (i: number) =>
  i >= 9 ? "hidden" : i >= 6 ? "max-lg:hidden" : i >= 3 ? "max-sm:hidden" : "";
const fitsWithout = (n: number) =>
  n <= 3 ? "hidden" : n <= 6 ? "sm:hidden" : n <= 9 ? "lg:hidden" : "";

/** A collection as three rows of templates on a panel lit by its first logo; See all opens it as results. */
export function TemplateShelf({
  title,
  subtitle,
  templates,
  placement,
  canDeploy,
  onSeeAll,
}: {
  title: string;
  subtitle?: string;
  templates: StoreTemplate[];
  placement: OverviewPlacement | null;
  canDeploy: boolean;
  onSeeAll: () => void;
}) {
  const t = useTranslations("templates");
  return (
    <section className="group/shelf relative isolate space-y-3 overflow-hidden rounded-3xl border border-border bg-card p-4 md:p-6">
      <LogoGlow
        src={templates[0]?.logo ?? null}
        className="-end-24 -top-32 size-80 opacity-25"
      />
      <RailHeader title={title} subtitle={subtitle}>
        <Button
          variant="ghost"
          size="sm"
          onClick={onSeeAll}
          className={cn(
            "-me-2 -mb-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/shelf:opacity-100 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100",
            fitsWithout(templates.length),
          )}
        >
          {t("seeAll")}
          <ChevronRight className="size-4" />
        </Button>
      </RailHeader>
      {/* The last row's dividers fall outside the clip. */}
      <div className="overflow-hidden">
        <div className="-mb-px grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl, i) => (
            <TemplateLockup
              key={tpl.slug}
              template={tpl}
              placement={placement}
              canDeploy={canDeploy}
              className={hiddenWhenShut(i)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
