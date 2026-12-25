import { MoreHorizontal, RotateCcwClock, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/shared/status-badge";
import { titleClass } from "@/components/shared/page-header";
import { cn } from "@/lib/utils";

// The App page header; the layout fills the slots, the loading state bones them.
export function AppHeader({
  logo,
  name,
  status,
  subtitle,
  actions,
}: {
  logo: React.ReactNode;
  name: React.ReactNode;
  status: React.ReactNode;
  subtitle: React.ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <div>
      {/* With no redeploy (a suspended App), the menu alone joins the title row on a phone. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between [&:not(:has([data-primary-action]))]:flex-row [&:not(:has([data-primary-action]))]:items-center [&:not(:has([data-primary-action]))]:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          {logo}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className={cn(titleClass.page, "min-w-0")}>{name}</h1>
              {status}
            </div>
            {subtitle}
          </div>
        </div>
        {/* Below md one row: the redeploy stretches, everything else waits in the menu. */}
        <div className="flex flex-wrap items-center gap-2 max-md:flex-nowrap max-md:[&>:has([data-primary-action])]:flex-1 max-md:[&>:has([data-primary-action])>*]:w-full max-md:[&>[data-primary-action]]:flex-1">
          {actions}
        </div>
      </div>
    </div>
  );
}

export function AppHeaderSkeleton() {
  const t = useTranslations("app");
  return (
    <AppHeader
      logo={
        <span className="inline-flex shrink-0 rounded-md">
          <Skeleton className="size-11 rounded-md" />
        </span>
      }
      name={<Bone>{t("header.loading")}</Bone>}
      status={
        <Bone box className="rounded-full">
          <StatusDot status="active" />
        </Bone>
      }
      subtitle={
        <span className="flex text-sm text-muted-foreground">
          <Bone>web-app.example.com</Bone>
        </span>
      }
      actions={
        <>
          <Bone box className="max-md:hidden">
            <Button variant="outline" size="sm" disabled>
              <RotateCcwClock className="size-4" />
              {t("rollback.button")}
            </Button>
          </Bone>
          <Bone box>
            <Button size="sm" disabled data-primary-action="">
              <RotateCw className="size-4" />
              {t("redeploy.redeploy")}
            </Button>
          </Bone>
          <Bone box>
            <Button variant="outline" size="icon-sm" disabled>
              <MoreHorizontal className="size-4" />
            </Button>
          </Bone>
        </>
      }
    />
  );
}
