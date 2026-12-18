"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { RailHeader } from "@/components/templates/template-rail";
import { TemplateLockup } from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/template-card";
import type { OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

// Three rows at every width: one column on a phone, two on a tablet, three on a desktop.
const hiddenWhenShut = (i: number) =>
  i >= 9 ? "hidden" : i >= 6 ? "max-lg:hidden" : i >= 3 ? "max-sm:hidden" : "";
const fitsWithout = (n: number) =>
  n <= 3 ? "hidden" : n <= 6 ? "sm:hidden" : n <= 9 ? "lg:hidden" : "";

/** A collection as three rows of templates; See all opens the rest in place. */
export function TemplateShelf({
  title,
  subtitle,
  templates,
  placement,
  canDeploy,
}: {
  title: string;
  subtitle?: string;
  templates: StoreTemplate[];
  placement: OverviewPlacement | null;
  canDeploy: boolean;
}) {
  const t = useTranslations("templates");
  const [open, setOpen] = React.useState(false);
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <section className="group/shelf space-y-3">
      <RailHeader title={title} subtitle={subtitle}>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn(
            "-me-2 -mb-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/shelf:opacity-100 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100",
            fitsWithout(templates.length),
          )}
        >
          {open ? t("showLess") : t("seeAll")}
          <Icon className="size-4" />
        </Button>
      </RailHeader>
      <AnimatedHeight scroll={false}>
        {/* The last row's dividers fall outside the clip. */}
        <div className="overflow-hidden">
          <div className="-mb-px grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((tpl, i) => (
              <TemplateLockup
                key={tpl.slug}
                template={tpl}
                placement={placement}
                canDeploy={canDeploy}
                className={open ? undefined : hiddenWhenShut(i)}
              />
            ))}
          </div>
        </div>
      </AnimatedHeight>
    </section>
  );
}
