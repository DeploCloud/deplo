import { cn } from "@/lib/utils";
import { titleClass } from "@/components/shared/page-header";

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
