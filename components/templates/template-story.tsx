import { ArrowUpRight, Package } from "lucide-react";
import Link from "@/components/ui/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/templates/category-icon";
import { LogoImage } from "@/components/shared/project-logo";
import { LogoTile } from "@/components/templates/logo-tile";
import { plateClass } from "@/components/templates/veil";
import { REVEAL, deployHref } from "@/components/templates/template-lockup";
import type { StoreTemplate } from "@/components/templates/template-card";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

export const DOTS =
  "bg-[radial-gradient(circle,var(--border)_1px,transparent_1.4px)] [background-size:7px_7px]";
const INVERTED_DOTS =
  "bg-[radial-gradient(circle,color-mix(in_oklab,var(--primary-foreground)_22%,var(--primary))_1px,transparent_1.4px)] [background-size:7px_7px]";

/** A storefront cover: the headline on the left, the logo on a dotted panel on the right. */
export function TemplateStory({
  template,
  headline,
  placement,
  canDeploy,
  inverted = false,
}: {
  template: StoreTemplate;
  headline: string;
  placement: OverviewPlacement | null;
  canDeploy: boolean;
  /** The theme's colours swapped, so the lead cover stands apart from the rest of the page. */
  inverted?: boolean;
}) {
  const t = useTranslations("templates");
  const muted = inverted
    ? "text-primary-foreground/70"
    : "text-muted-foreground";
  return (
    <div
      className={cn(
        "group relative isolate grid min-h-72 overflow-hidden rounded-2xl border transition-colors sm:grid-cols-[1fr_9rem]",
        inverted
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card focus-within:border-foreground/20 hover:border-foreground/20",
      )}
    >
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-3/5 [mask-image:linear-gradient(to_right,transparent,#000_70%)] sm:block",
          inverted ? INVERTED_DOTS : cn("bg-muted", DOTS),
        )}
      />
      <div className="flex flex-col justify-between gap-6 p-6">
        <div>
          <h3 className="line-clamp-3 max-w-[13ch] text-[2.375rem] leading-[1.25] font-semibold tracking-tight text-balance">
            <Link
              href={templateHref(template.slug, placement)}
              className="outline-none after:absolute after:inset-0"
            >
              {headline}
            </Link>
          </h3>
          <p className={cn("mt-3 line-clamp-2 text-sm leading-relaxed", muted)}>
            {template.shortDescription}
          </p>
        </div>
        <div
          className={cn("flex items-center gap-3", canDeploy && "max-sm:pr-28")}
        >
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
            <p className={cn("flex items-center gap-1 text-xs", muted)}>
              <CategoryIcon
                icon={template.category.icon}
                className="size-3.5"
              />
              {template.category.name}
            </p>
          </div>
        </div>
      </div>
      <div
        aria-hidden
        className={cn("hidden items-center justify-center sm:flex")}
      >
        <LogoImage
          src={template.logo}
          size={88}
          className={cn("tpl-logo rounded-2xl", plateClass(template.accent))}
          fallback={<Package className="size-10 text-muted-foreground" />}
        />
      </div>
      {canDeploy && (
        <Button
          asChild
          size="sm"
          variant={inverted ? "secondary" : "default"}
          className={cn("absolute right-6 bottom-6 z-10", REVEAL)}
        >
          <Link href={deployHref(template, placement)}>
            {t("deploy")}
            <ArrowUpRight className="size-4" />
          </Link>
        </Button>
      )}
    </div>
  );
}
