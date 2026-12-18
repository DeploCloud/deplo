"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { titleClass } from "@/components/shared/page-header";
import { fadeMask, useEdgeFade } from "@/components/ui/scroll-fade";

export function TemplateRail({
  title,
  subtitle,
  icon,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { ref, edges, onScroll } = useEdgeFade();

  const scroll = (direction: -1 | 1) => {
    const el = ref.current;
    if (el)
      el.scrollBy({
        left: direction * el.clientWidth * 0.8,
        behavior: "smooth",
      });
  };

  return (
    <section className="group/rail space-y-3">
      <RailHeader title={title} subtitle={subtitle} icon={icon}>
        {action}
        <div className="hidden items-center gap-1 sm:flex">
          <RailArrow
            direction={-1}
            enabled={edges.left > 0}
            onClick={() => scroll(-1)}
          />
          <RailArrow
            direction={1}
            enabled={edges.right > 0}
            onClick={() => scroll(1)}
          />
        </div>
      </RailHeader>

      <div
        ref={ref}
        onScroll={onScroll}
        style={fadeMask(0, edges.right)}
        className="-ms-3 scrollbar-none flex snap-x snap-mandatory overflow-x-auto py-1"
      >
        {/* Padding on each slide, not a gap: a gap would leave no room after the last one. */}
        {React.Children.map(children, (child) => (
          <div className="shrink-0 snap-start ps-3">{child}</div>
        ))}
      </div>
    </section>
  );
}

/** A store section's title and subtitle, with its controls on the right. */
export function RailHeader({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <h2 className={cn("flex items-center gap-2", titleClass.section)}>
          {icon}
          {title}
        </h2>
        {subtitle && (
          <p className="mt-1 text-sm text-balance text-muted-foreground">
            {subtitle}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </div>
  );
}

function RailArrow({
  direction,
  enabled,
  onClick,
}: {
  direction: -1 | 1;
  enabled: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("templates");
  const Icon = direction === -1 ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!enabled}
      aria-label={direction === -1 ? t("scrollLeft") : t("scrollRight")}
      className={cn(
        "flex size-8 items-center justify-center rounded-md border border-border text-muted-foreground transition",
        "hover:text-foreground focus-visible:opacity-100",
        enabled
          ? "opacity-0 group-hover/rail:opacity-100"
          : "cursor-default opacity-0",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}
