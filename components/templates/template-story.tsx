import { ArrowUpRight } from "lucide-react";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoTile } from "@/components/templates/logo-tile";
import { REVEAL, deployHref } from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/template-card";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export const DOTS =
  "bg-[radial-gradient(circle,var(--border)_1px,transparent_1.4px)] [background-size:7px_7px]";

/** A storefront cover: the headline on the left, the logo on a dotted panel on the right. */
export function TemplateStory({
  template,
  headline,
  placement,
  canDeploy,
}: {
  template: StoreTemplate;
  headline: string;
  placement: OverviewPlacement | null;
  canDeploy: boolean;
}) {
  return (
    <div className="group relative grid min-h-72 overflow-hidden rounded-2xl border border-border bg-card transition-colors focus-within:border-foreground/20 hover:border-foreground/20 sm:grid-cols-[1fr_13rem]">
      <div className="flex flex-col justify-between gap-6 p-6">
        <div>
          <h3 className="text-2xl leading-tight font-semibold tracking-tight">
            <Link
              href={templateHref(template.slug, placement)}
              className="outline-none after:absolute after:inset-0"
            >
              {headline}
            </Link>
          </h3>
          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {template.shortDescription}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <LogoTile
            src={template.logo}
            accent={template.accent}
            size={40}
            logoSize={28}
            className="rounded-[11px]"
            flat
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{template.name}</p>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <CategoryIcon
                icon={template.category.icon}
                className="size-3.5"
              />
              {template.category.name}
            </p>
          </div>
          {canDeploy && (
            <Button asChild size="sm" className={cn("relative z-10", REVEAL)}>
              <Link href={deployHref(template, placement)}>
                Deploy
                <ArrowUpRight className="size-4" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div
        aria-hidden
        className={cn(
          "hidden items-center justify-center border-l border-border bg-muted sm:flex",
          DOTS,
        )}
      >
        <LogoTile
          src={template.logo}
          accent={template.accent}
          size={128}
          logoSize={84}
          className="rounded-[32px] bg-card"
          flat
        />
      </div>
    </div>
  );
}
