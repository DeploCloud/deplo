import { cn } from "@/lib/utils";
import { FillScreen } from "@/components/shared/fill-screen";
import { DocsLink } from "@/components/ui/docs-link";
import type { DocsTopic } from "@/lib/docs";

export function EmptyState({
  graphic,
  title,
  description,
  docs,
  docsLabel,
  action,
  className,
}: {
  graphic: React.ReactNode;
  title: string;
  description?: string;
  docs?: DocsTopic;
  docsLabel?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <FillScreen
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-20 text-center",
        className,
      )}
    >
      <div className="mb-6 flex items-center justify-center [&>svg]:[zoom:1.5]">
        {graphic}
      </div>
      <h3 className="text-base font-semibold">{title}</h3>
      {(description || docs) && (
        <p className="mt-1 max-w-sm text-sm text-balance text-muted-foreground">
          {description}
          {docs && (
            <DocsLink
              topic={docs}
              label={docsLabel}
              className={cn("whitespace-nowrap", description && "ml-1.5")}
            />
          )}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </FillScreen>
  );
}
