import { cn } from "@/lib/utils";
import { DocsLink } from "@/components/ui/docs-link";
import type { DocsTopic } from "@/lib/docs";

export const titleClass = {
  page: "text-xl font-semibold tracking-tight",
  section: "text-base font-semibold tracking-tight lg:text-lg",
  group: "text-sm font-semibold",
} as const;

export function PageHeader({
  title,
  description,
  docs,
  actions,
  level = "page",
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  docs?: DocsTopic;
  actions?: React.ReactNode;
  level?: keyof typeof titleClass;
}) {
  const Heading = ({ page: "h1", section: "h2", group: "h3" } as const)[level];
  return (
    // On a phone the action sits beside the title and the description runs full width below.
    <div className="grid grid-cols-[minmax(min-content,1fr)_minmax(0,auto)] items-center gap-x-3 gap-y-1 sm:flex sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <div className="space-y-1 max-sm:contents">
        <Heading
          className={cn(
            titleClass[level],
            "max-sm:col-start-1 max-sm:row-start-1",
          )}
        >
          {title}
        </Heading>
        {(description || docs) && (
          <p className="text-sm text-balance text-muted-foreground max-sm:col-span-2 max-sm:row-start-2">
            {description}
            {docs && (
              <DocsLink
                topic={docs}
                className={description ? "ml-1.5" : undefined}
              />
            )}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center justify-end gap-2 max-sm:col-start-2 max-sm:row-start-1">
          {actions}
        </div>
      )}
    </div>
  );
}
