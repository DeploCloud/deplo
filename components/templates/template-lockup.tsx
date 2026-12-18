import Link from "@/components/ui/link";
import { LogoTile } from "@/components/templates/logo-tile";
import type { StoreTemplate } from "@/components/templates/store-template";
import { templateHref, type OverviewPlacement } from "@/lib/overview-links";
import { cn } from "@/lib/utils";

/** A template as a store row: its icon, name and pitch; the whole row opens it. */
export function TemplateLockup({
  template,
  placement,
  className,
}: {
  template: StoreTemplate;
  placement: OverviewPlacement | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "group relative flex min-w-0 items-center gap-3.5 rounded-3xl p-3 transition-colors focus-within:bg-accent hover:bg-accent",
        className,
      )}
    >
      <LogoTile
        src={template.logo}
        accent={template.accent}
        size={58}
        logoSize={40}
        className="rounded-2xl transition-colors group-focus-within:bg-card group-hover:bg-card"
      />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-base font-medium">
          <Link
            href={templateHref(template.slug, placement)}
            className="outline-none after:absolute after:inset-0 after:rounded-3xl"
          >
            {template.name}
          </Link>
        </h3>
        <p className="mt-1 line-clamp-2 text-[13px] leading-4 text-muted-foreground">
          {template.shortDescription}
        </p>
      </div>
    </div>
  );
}

/** Lockups three across, edge to edge with the section's title. */
export const LOCKUP_GRID =
  "-mx-3 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3";
