"use client";

import * as React from "react";
import { TemplateLockup } from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/template-card";
import type { OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

const PAGE = 48;

/** Every template as rows, three across: the next rows arrive as the end of the list scrolls near. */
export function TemplateList({
  templates,
  placement,
  canDeploy,
  className,
}: {
  templates: StoreTemplate[];
  placement: OverviewPlacement | null;
  canDeploy: boolean;
  className?: string;
}) {
  const [shown, setShown] = React.useState(PAGE);
  const end = React.useRef<HTMLDivElement>(null);
  const more = shown < templates.length;

  React.useEffect(() => {
    const el = end.current;
    if (!el || !more) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setShown((n) => n + PAGE);
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [more, shown]);

  return (
    <div className={className}>
      <div className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
        {templates.slice(0, shown).map((t) => (
          <TemplateLockup
            key={t.slug}
            template={t}
            placement={placement}
            canDeploy={canDeploy}
          />
        ))}
      </div>
      <div ref={end} aria-hidden className={cn(more && "h-px")} />
    </div>
  );
}
