import Link from "@/components/ui/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { LogoTile } from "@/components/templates/logo-tile";
import type { StoreTemplate } from "@/components/templates/template-card";
import {
  newAppHref,
  templateHref,
  type OverviewPlacement,
} from "@/lib/overview-links";
import { cn } from "@/lib/utils";

/** Deploy goes straight to the wizard, unless the family makes the visitor pick a variant first. */
export function deployHref(
  template: StoreTemplate,
  placement: OverviewPlacement | null,
): string {
  return template.variants > 1
    ? templateHref(template.slug, placement)
    : newAppHref(placement, { template: template.slug, variant: "default" });
}

// Shown on hover and focus, and always where there is no hover to give.
export const REVEAL =
  "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100";

/** A shelf row: the whole row opens the template, Deploy sits on top of it. */
export function TemplateLockup({
  template,
  placement,
  canDeploy,
  divider,
}: {
  template: StoreTemplate;
  placement: OverviewPlacement | null;
  canDeploy: boolean;
  divider: boolean;
}) {
  const t = useTranslations("templates");
  return (
    <div className="group relative flex min-w-0 snap-start items-center gap-3 rounded-xl px-2 transition-colors focus-within:bg-accent hover:bg-accent">
      <LogoTile
        src={template.logo}
        accent={template.accent}
        size={56}
        logoSize={38}
        className="rounded-[14px]"
      />
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 transition-colors group-focus-within:border-transparent group-hover:border-transparent",
          divider && "border-b border-border",
        )}
      >
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">
            <Link
              href={templateHref(template.slug, placement)}
              className="outline-none after:absolute after:inset-0 after:rounded-xl"
            >
              {template.name}
            </Link>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {template.shortDescription}
          </p>
        </div>
        {canDeploy && (
          <Button
            asChild
            variant="secondary"
            size="sm"
            className={cn("relative z-10 h-7 rounded-full px-3.5", REVEAL)}
          >
            <Link href={deployHref(template, placement)}>{t("deploy")}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
